import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunningServer } from '../../server/app';
import { defaultLayout } from '../../shared/default-layout';
import { cloneLayout, type Layout } from '../../shared/layout';
import { compileDefault, setWorld } from '../../shared/map';
import { session } from '../../src/session';
import { loadLayout } from '../../src/world-client';
import { api, connectClient, newMemberId, sessionOf, startTestServer, type TestClient } from './helpers';

// The answer to a publish is lost (the Wi-Fi drops, the server restarts). The builder's own Publish runs against the real server,
// so the second press is judged by the server's real merge rules: it must end with the person's changes in the office and nothing
// anyone else published lost, whether the first publish landed (A) or not (B).
vi.mock('../../src/builder/panel', () => ({ BuilderPanel: class { render() {} } }));
vi.mock('../../src/hudPanels', () => ({ hudPanels: { registerSide() {}, canOpen: () => true, open: () => true, close() {} } }));
vi.mock('../../src/render2d', () => ({ buildMapCanvas: () => null }));
type Publish = (this: Record<string, unknown>) => Promise<void>;
let server: RunningServer;
let clients: TestClient[] = [];
let lose: 'no' | 'before' | 'after' = 'no';
let officeDown = false; // the page cannot read the current office either
let refuse: string | null = null; // the server answers this path with `refuseStatus`: 401 as just after a restart, 429 as for a publish too soon after another
let refuseStatus = 401;
const realFetch = globalThis.fetch;

const join = async (name: string) => {
  const c = await connectClient(server.port, name, { memberId: newMemberId() });
  clients.push(c);
  return c;
};
const edit = (l: Layout, f: (c: Layout) => void): Layout => {
  const c = cloneLayout(l);
  f(c);
  return c;
};
const setFloor = (c: Layout, x: number, y: number, code: string) => {
  const i = y * c.w + x;
  c.floor = c.floor.slice(0, i) + code + c.floor.slice(i + 1);
};
const movePlant = (c: Layout) => {
  const o = c.objects.find((q) => q.id === 'plant-14-1')!;
  o.x = 15;
};
const officeNow = async (c: TestClient) => (await api(server.port, c, 'GET', '/api/layout')).body as { rev: number; layout: Layout };

// A builder with just what Publish reads. `calls` records what it did to the page.
const makeBuilder = async (layout: Layout) => {
  const { Builder } = await import('../../src/builder/builder');
  const said: string[] = [];
  const calls: string[] = [];
  const b: Record<string, unknown> = Object.create(Builder.prototype);
  Object.assign(b, {
    busy: false, baseRev: 1, layout, merge: null, clashes: [], resolve: {}, problems: [], saveTimer: 0, dirty: false, lostPublish: null, saveText: '', message: '', lastOwnRev: 0,
    world: { block: [] }, history: { push() {} }, emit() {}, checkBehind() {}, setLayout: (l: Layout) => (b.layout = l),
    tell: (t: string) => said.push(t), host: { notice: (t: string) => said.push(t) }, exit: () => { calls.push('exit'); b.lostPublish = null; }, // the real exit forgets a lost publish
  });
  const press = () => (Builder.prototype as unknown as { publish: Publish }).publish.call(b);
  return { b, said, calls, press };
};

beforeEach(async () => {
  server = await startTestServer({ publishCooldownMs: 0, draftCooldownMs: 0 });
  lose = 'no';
  officeDown = false;
  refuse = null;
  refuseStatus = 401;
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('document', new Proxy({}, { get: () => () => ({}) }));
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} });
  // The page's relative paths go to the test server. A lost answer for a publish: before it is sent, or after the server did it.
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path.startsWith('http')) return realFetch(path, init); // the test's own calls (Ben's) are never lost
    if (officeDown && path === '/api/layout') throw new TypeError('Failed to fetch');
    if (refuse === path) return { status: refuseStatus, text: async () => '{"error":"refused"}' } as Response;
    const isPublish = path === '/api/publish';
    if (isPublish && lose === 'before') throw new TypeError('Failed to fetch');
    const res = await realFetch(`http://localhost:${server.port}${path}`, init);
    if (isPublish && lose === 'after') {
      await res.text();
      throw new TypeError('Failed to fetch');
    }
    return res;
  });
});
afterEach(async () => {
  vi.unstubAllGlobals();
  clients.forEach((c) => c.close());
  clients = [];
  await server.close();
  setWorld(compileDefault());
});

const LOST = 'No answer came back, so your changes may already be live. Press Publish again to be sure.';

describe('Publish pressed a second time after its answer was lost', () => {
  it.each([
    ['the office list is still the old one', false],
    ['the office list has caught up with the first publish', true],
  ])('A: the first publish landed (%s): the second makes no clash with the person\'s own changes', async (_name, caughtUp) => {
    const ana = await join('Ana');
    session.token = sessionOf(ana);
    await loadLayout();
    const mine = edit(defaultLayout(), (c) => setFloor(c, 20, 20, ','));
    const { said, calls, press } = await makeBuilder(mine);

    lose = 'after';
    await press();
    expect(said).toEqual([LOST]);
    expect((await officeNow(ana)).rev).toBe(2); // it did land
    if (caughtUp) await loadLayout();

    lose = 'no';
    await press();
    // No clash and no merge screen: the office already is the draft, so the press ends like a publish, with no second revision.
    expect(said.at(-1)).toBe('Published. Everyone can see your changes.');
    expect(calls).toEqual(['exit']);
    const now = await officeNow(ana);
    expect(now.rev).toBe(2);
    expect(now.layout.floor[20 * now.layout.w + 20]).toBe(',');
  });

  it('A: and what someone else published in between is kept', async () => {
    const ana = await join('Ana');
    const ben = await join('Ben');
    session.token = sessionOf(ana);
    await loadLayout();
    const { said, press } = await makeBuilder(edit(defaultLayout(), (c) => setFloor(c, 20, 20, ',')));

    lose = 'after';
    await press();
    lose = 'no';
    const second = (await officeNow(ben)).layout;
    expect((await api(server.port, ben, 'POST', '/api/publish', { baseRev: 2, layout: edit(second, movePlant) })).status).toBe(200);

    await press();
    expect(said.at(-1)).toBe('Published. Everyone can see your changes.');
    const now = await officeNow(ben);
    expect(now.rev).toBe(4);
    expect(now.layout.floor[20 * now.layout.w + 20]).toBe(','); // Ana's change
    expect(now.layout.objects.find((o) => o.id === 'plant-14-1')).toMatchObject({ x: 15 }); // Ben's change
  });

  it('B: the first publish never arrived: the second puts the changes in the office', async () => {
    const ana = await join('Ana');
    session.token = sessionOf(ana);
    await loadLayout();
    const { said, press } = await makeBuilder(edit(defaultLayout(), (c) => setFloor(c, 20, 20, ',')));

    lose = 'before';
    await press();
    expect(said).toEqual([LOST]);
    expect((await officeNow(ana)).rev).toBe(1); // it did not land

    lose = 'no';
    await press();
    const now = await officeNow(ana);
    expect(now.rev).toBe(2);
    expect(now.layout.floor[20 * now.layout.w + 20]).toBe(',');
  });

  it('B: and what someone else published in between is kept', async () => {
    const ana = await join('Ana');
    const ben = await join('Ben');
    session.token = sessionOf(ana);
    await loadLayout();
    const { press } = await makeBuilder(edit(defaultLayout(), (c) => setFloor(c, 20, 20, ',')));

    lose = 'before';
    await press();
    lose = 'no';
    expect((await api(server.port, ben, 'POST', '/api/publish', { baseRev: 1, layout: edit(defaultLayout(), movePlant) })).status).toBe(200);

    await press();
    const now = await officeNow(ben);
    expect(now.rev).toBe(3);
    expect(now.layout.floor[20 * now.layout.w + 20]).toBe(',');
    expect(now.layout.objects.find((o) => o.id === 'plant-14-1')).toMatchObject({ x: 15 });
  });

  it.each([
    ['the office list is still the old one', false],
    ['the office list has caught up with the first publish', true],
  ])('A: the first landed, the person undoes the change and presses Publish: the undone office is live (%s)', async (_name, caughtUp) => {
    const ana = await join('Ana');
    session.token = sessionOf(ana);
    await loadLayout();
    const { b, said, press } = await makeBuilder(edit(defaultLayout(), (c) => setFloor(c, 20, 20, ',')));

    lose = 'after';
    await press();
    if (caughtUp) await loadLayout();
    b.layout = defaultLayout(); // undo

    lose = 'no';
    await press();
    expect(said.at(-1)).toBe('Published. Everyone can see your changes.'); // not "Nothing to publish", not a false "Published"
    const now = await officeNow(ana);
    expect(now.rev).toBe(3);
    expect(now.layout.floor[20 * now.layout.w + 20]).not.toBe(',');
  });

  it('A: the first landed, the same thing is changed again: no clash with the person\'s own change, the newest change is live', async () => {
    const ana = await join('Ana');
    session.token = sessionOf(ana);
    await loadLayout();
    const first = edit(defaultLayout(), (c) => setFloor(c, 20, 20, ','));
    const { b, said, press } = await makeBuilder(first);

    lose = 'after';
    await press();
    b.layout = edit(first, (c) => setFloor(c, 20, 20, ';')); // the same tile, changed again

    lose = 'no';
    await press();
    expect(said.at(-1)).toBe('Published. Everyone can see your changes.'); // not "Someone else published while you were editing"
    const now = await officeNow(ana);
    expect(now.rev).toBe(3);
    expect(now.layout.floor[20 * now.layout.w + 20]).toBe(';');
  });

  it('when the office cannot be read either, the press says the same and changes nothing, then works', async () => {
    const ana = await join('Ana');
    session.token = sessionOf(ana);
    await loadLayout();
    const { b, said, press } = await makeBuilder(edit(defaultLayout(), (c) => setFloor(c, 20, 20, ',')));

    lose = 'after';
    await press();
    officeDown = true;
    await press();
    expect(said).toEqual([LOST, LOST]);
    expect(b.busy).toBe(false);
    expect(b.baseRev).toBe(1);
    expect((await officeNow(ana)).rev).toBe(2); // no second publish went out

    officeDown = false;
    lose = 'no';
    await press();
    expect(said.at(-1)).toBe('Published. Everyone can see your changes.');
  });

  it('a publish that got a real answer is forgotten: the next press does not look for it', async () => {
    const ana = await join('Ana');
    session.token = sessionOf(ana);
    await loadLayout();
    const { b, press } = await makeBuilder(edit(defaultLayout(), (c) => setFloor(c, 20, 20, ',')));

    lose = 'after';
    await press();
    expect(b.lostPublish).not.toBeNull();
    lose = 'no';
    await press();
    expect(b.lostPublish).toBeNull();
  });

  it('A: after a restart the page is refused (401): nothing is forgotten, and the next press with a good session puts the undone office live', async () => {
    const ana = await join('Ana');
    session.token = sessionOf(ana);
    await loadLayout();
    const { b, said, press } = await makeBuilder(edit(defaultLayout(), (c) => setFloor(c, 20, 20, ',')));

    lose = 'after';
    await press();
    b.layout = defaultLayout(); // undo
    lose = 'no';
    refuse = '/api/layout'; // the server is up again but does not know this session yet
    await press();
    expect(said.at(-1)).toBe(LOST);
    expect(b.baseRev).toBe(1);
    expect(b.busy).toBe(false);
    expect((await officeNow(ana)).rev).toBe(2); // nothing was published

    refuse = null;
    await press();
    expect(said.at(-1)).toBe('Published. Everyone can see your changes.');
    const now = await officeNow(ana);
    expect(now.rev).toBe(3);
    expect(now.layout.floor[20 * now.layout.w + 20]).not.toBe(',');
  });

  it('a publish refused with 401 forgets nothing; the next press still looks for the first one', async () => {
    const ana = await join('Ana');
    session.token = sessionOf(ana);
    await loadLayout();
    const { b, said, press } = await makeBuilder(edit(defaultLayout(), (c) => setFloor(c, 20, 20, ',')));

    lose = 'before'; // never arrived
    await press();
    expect(b.lostPublish).not.toBeNull();
    lose = 'no';
    refuse = '/api/publish';
    await press();
    expect(said.at(-1)).toBe('Couldn’t publish. Try again.');
    expect(b.lostPublish).not.toBeNull();

    refuse = null;
    await press();
    expect(b.lostPublish).toBeNull(); // a publish that went through
    expect((await officeNow(ana)).rev).toBe(2);
  });

  it('A: a refused publish (429) and one more undo: the lost publish is still looked for, and the undone office goes live', async () => {
    const ana = await join('Ana');
    session.token = sessionOf(ana);
    await loadLayout();
    const both = edit(defaultLayout(), (c) => { setFloor(c, 20, 20, ','); setFloor(c, 21, 20, ','); });
    const { b, said, press } = await makeBuilder(both);

    lose = 'after';
    await press(); // landed: rev 2 has both tiles
    b.layout = edit(defaultLayout(), (c) => setFloor(c, 20, 20, ',')); // undo one change
    lose = 'no';
    refuse = '/api/publish';
    refuseStatus = 429;
    await press();
    expect(said.at(-1)).toBe('Wait a moment before publishing again.');
    expect(b.baseRev).toBe(2); // the press found the first one had landed
    expect(b.lostPublish).not.toBeNull(); // but that is only settled by a publish that gets through

    b.layout = defaultLayout(); // one more undo brings the old version back as the base
    b.baseRev = 1;
    refuse = null;
    await press();
    expect(said.at(-1)).toBe('Published. Everyone can see your changes.');
    const now = await officeNow(ana);
    expect(now.rev).toBe(3);
    expect(now.layout.floor[20 * now.layout.w + 20]).not.toBe(',');
    expect(now.layout.floor[20 * now.layout.w + 21]).not.toBe(',');
  });
});
