import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SPAWN, areaAt, areaById, compileDefault, setWorld } from '../../shared/map';
import type { ClientMsg } from '../../shared/protocol';
import type { RunningServer, ServerOptions } from '../../server/app';
import { connectClient, errorsOf, handled, newMemberId, startTestServer, type TestClient } from './helpers';

// A new connection stands at the spawn point until its page says where the person is. Until the server has accepted that
// first place the person is not in any call and their chat lines are refused: a page that comes back inside a private room
// must never be heard or read on the open floor.

const REFUSAL = 'Still connecting. Send that again in a moment.';
const ROOM = { x: 30.5, y: 3.5 };
const ROOM_SEATS = [{ x: 31.5, y: 3.5 }, { x: 32.5, y: 2.5 }];
const LOBBY = { x: 20.5, y: 19.5 };
const LATE = { arrive: false };

let server: RunningServer | undefined;
let clients: TestClient[] = [];
/** The link rules' clock, moved by the tests, and how often it was read: once for every recompute of the links. */
let clock = 0;
let recomputes = 0;

async function boot(opts: Partial<ServerOptions> = {}) {
  server = await startTestServer({ tickMs: 10, linkNow: () => (recomputes++, clock), linkDwellMs: 1, ...opts });
}
async function join(name: string, at: { x: number; y: number } | null, extra: Partial<Extract<ClientMsg, { t: 'join' }>> = {}, ws = {}) {
  const c = await connectClient(server!.port, name, extra, ws);
  clients.push(c);
  if (at) c.at(at.x, at.y);
  return c;
}
/** Moves the link clock on and lets the links be worked out at least once from start to end on the new time. */
async function pass(ms: number) {
  clock += ms;
  const from = recomputes;
  await expect.poll(() => recomputes, { interval: 5 }).toBeGreaterThanOrEqual(from + 2);
}
const say = (c: TestClient, text: string, to: 'office' | 'nearby' = 'office') => c.send({ t: 'chat', text, to });
const heard = (c: TestClient) => c.all('chat').map((m) => m.text);
const everLinked = (c: TestClient) => c.all('links').flatMap((m) => m.links.map((l) => l.peer));

beforeEach(() => {
  clock = 10_000;
  recomputes = 0;
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(async () => {
  clients.forEach((c) => c.cut());
  clients = [];
  await server?.close();
  server = undefined;
  setWorld(compileDefault());
  vi.restoreAllMocks();
});

describe('a page that comes back inside a private room and sends a line before its place', () => {
  const cases = (['dropped', 'still open', 'office restarted'] as const).flatMap((how) =>
    [true, false].flatMap((key) => (['office', 'nearby'] as const).map((to) => ({ how, key, to, page: key ? 'with a page key' : 'without one' }))));

  it.each(cases)('old connection $how, $page, to $to: nobody reads it and the sender is told', async ({ how, key, to }) => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-arrival-'));
    await boot({ dataDir });
    expect(areaAt(ROOM.x, ROOM.y)?.private).toBe(true);
    const memberId = newMemberId();
    const page = newMemberId();
    const keyed = (pageTry: number) => (key ? { memberId, page, pageTry } : { memberId });
    const old = await join('Ada', ROOM, keyed(1));
    await handled(old);

    if (how === 'office restarted') {
      await server!.close();
      await boot({ dataDir });
    }
    const sam = await join('Sam', SPAWN); // where the server has a newcomer
    const far = await join('Far', LOBBY);
    if (how === 'dropped') {
      old.cut();
      await sam.next('leave', (m) => m.id === old.id);
    }
    const ada = await join('Ada', null, keyed(2), LATE);
    await pass(1000);
    await pass(1000);

    say(ada, 'early', to);
    await handled(ada);
    await handled(sam);
    await handled(far);
    expect(heard(sam)).toEqual([]);
    expect(heard(far)).toEqual([]);
    expect(heard(ada)).toEqual([]);
    expect(errorsOf(ada)).toEqual([REFUSAL]);

    // With the place known, the same line stays in the room.
    ada.at(ROOM.x, ROOM.y);
    say(ada, 'later', to);
    await handled(ada);
    await handled(sam);
    await handled(far);
    expect(ada.all('chat')).toMatchObject([{ text: 'later', scope: 'area', zone: 'area:meet-b' }]);
    expect(heard(sam)).toEqual([]);
    expect(heard(far)).toEqual([]);
  });
});

describe('only a place the server accepted counts', () => {
  /** Sends `first` and a line right behind it, then confirms the place the server has, and says another. */
  async function refusedFirst(first: object, check: (ada: TestClient) => void, setup: () => Promise<void> = async () => {}) {
    await boot();
    await setup();
    const sam = await join('Sam', SPAWN);
    const far = await join('Far', LOBBY);
    const ada = await join('Ada', null, { memberId: newMemberId() }, LATE);
    ada.send({ t: 'state', a: 0, mode: '2d', moving: false, ...first } as ClientMsg);
    say(ada, 'early');
    await handled(ada);
    for (const c of clients) {
      await handled(c);
      expect(heard(c)).toEqual([]);
    }
    check(ada);
    expect(errorsOf(ada)).toEqual([REFUSAL]);

    ada.at(SPAWN.x, SPAWN.y);
    say(ada, 'hello');
    await handled(ada);
    await handled(sam);
    await handled(far);
    expect(heard(sam)).toEqual(['hello']);
    expect(heard(far)).toEqual(['hello']);
  }

  it('a "Knock to enter" room that no longer lets them in', () =>
    refusedFirst(ROOM, (ada) => expect(ada.all('correct')).toMatchObject([{ reason: 'restricted', ...SPAWN }]), async () => {
      const olga = newMemberId();
      Object.assign(areaById('meet-b')!, { restricted: true, allowed: [olga] });
      await handled(await join('Olga', ROOM, { memberId: olga }));
    }));

  it('a place inside a wall', () =>
    refusedFirst({ x: 0.5, y: 0.5 }, (ada) => expect(ada.all('teleport')).toMatchObject([{ reason: 'layout', ...SPAWN }])));

  it.each([{}, { x: ROOM.x }, { x: String(ROOM.x), y: ROOM.y }, { x: null, y: null }])('a message that names no place: %j', (first) =>
    refusedFirst(first, () => {}));
});

describe('no call before the place is known', () => {
  it('links nobody with someone who has sent no place, even after a second beside them with the mic on', async () => {
    await boot({ linkDwellMs: 500 });
    const sam = await join('Sam', SPAWN);
    const ada = await join('Ada', null, {}, LATE);
    ada.send({ t: 'media', mic: true, cam: false, speaking: true });
    await handled(ada);
    await pass(0);
    await pass(600);
    await pass(400);
    ada.send({ t: 'rtc', to: sam.id, data: { sdp: 'early' } });
    await handled(ada);
    await handled(sam);
    expect(everLinked(sam)).toEqual([]);
    expect(everLinked(ada)).toEqual([]);
    expect(sam.all('rtc')).toEqual([]);

    // The wait starts when the place arrives, as for anyone who has just walked up.
    ada.at(SPAWN.x, SPAWN.y);
    await handled(ada);
    await pass(0);
    await pass(400);
    expect(everLinked(ada)).toEqual([]);
    await pass(200);
    await ada.untilLinks((l) => l.some((x) => x.peer === sam.id));
    await sam.untilLinks((l) => l.some((x) => x.peer === ada.id));
  });

  it('Do Not Disturb sent before a place in a busy room: no link at any moment', async () => {
    await boot();
    const bea = await join('Bea', ROOM_SEATS[0]);
    const cy = await join('Cy', ROOM_SEATS[1]);
    await bea.untilLinks((l) => l.length === 1);
    const ada = await join('Ada', null, {}, LATE);
    ada.send({ t: 'status', kind: 'dnd' });
    ada.at(ROOM.x, ROOM.y);
    await handled(ada);
    await pass(1000);
    await pass(1000);
    for (const c of [ada, bea, cy]) await handled(c);
    expect(everLinked(ada)).toEqual([]);
    expect(everLinked(bea)).not.toContain(ada.id);
    expect(everLinked(cy)).not.toContain(ada.id);
  });

  it('goes by connection: a second tab that has sent no place is not let in by the first', async () => {
    await boot();
    const memberId = newMemberId();
    const sam = await join('Sam', SPAWN);
    const first = await join('Ada', ROOM, { memberId });
    await handled(first);
    const second = await join('Ada', null, { memberId }, LATE);
    await pass(1000);
    await pass(1000);
    say(second, 'early');
    await handled(second);
    await handled(sam);
    await handled(first);
    expect(heard(sam)).toEqual([]);
    expect(heard(first)).toEqual([]);
    expect(errorsOf(second)).toEqual([REFUSAL]);
    expect(everLinked(second)).toEqual([]);
    expect(everLinked(sam)).toEqual([]);

    say(first, 'from the room');
    await handled(first);
    expect(heard(first)).toEqual(['from the room']);
  });

  it('a place the server gives a player for a match counts; waiting in the lobby does not', async () => {
    await boot({
      arenaTimings: { buyMs: 60_000, playMs: 60_000, roundEndMs: 200 },
      arenaSpawns: { blue: [{ x: 15.5, y: 19.5 }], orange: [{ x: 22.5, y: 19.5 }] },
    });
    const bea = await join('Bea', LOBBY);
    const ada = await join('Ada', null, {}, LATE);
    ada.send({ t: 'arena', op: 'start' });
    await handled(ada);
    bea.send({ t: 'arena', op: 'join' });
    await handled(bea);
    say(ada, 'early');
    await handled(ada);
    await handled(bea);
    expect(heard(bea)).toEqual([]);
    expect(errorsOf(ada)).toEqual([REFUSAL]);

    ada.send({ t: 'arena', op: 'begin' });
    expect(await ada.next('teleport')).toMatchObject({ reason: 'arena' });
    say(ada, 'good luck');
    await bea.next('chat', (m) => m.text === 'good luck');
  });
});

describe('the first links message', () => {
  it('always comes once the place is accepted, also when there is nobody to talk to, and never before', async () => {
    await boot();
    const ada = await join('Ada', null, {}, LATE);
    await pass(1000);
    await handled(ada);
    expect(ada.all('links')).toEqual([]);

    ada.at(ROOM.x, ROOM.y);
    expect(await ada.next('links')).toEqual({ t: 'links', links: [], conversation: null });
    await pass(1000);
    await handled(ada);
    expect(ada.all('links')).toHaveLength(1);
  });
});

describe('the page key', () => {
  it('reaches nobody and no log line, whatever a join carries in it', async () => {
    const logged: string[] = [];
    for (const kind of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, kind).mockImplementation((...args) => void logged.push(args.map((a) => (a instanceof Error ? a.stack : JSON.stringify(a))).join(' ')));
    }
    await boot();
    const bea = await join('Bea', LOBBY);
    const memberId = newMemberId();
    const page = newMemberId();
    const JUNK = 'junk-page-sentinel';
    const PAGE_TRY = 918_273_645;
    await join('Ada', LOBBY, { memberId, page, pageTry: PAGE_TRY });
    const back = await join('Ada', LOBBY, { memberId, page: page.toUpperCase(), pageTry: PAGE_TRY + 1 });
    for (const bad of [JUNK, JUNK.repeat(500), { [JUNK]: JUNK }, [JUNK]]) {
      await join('Junk', LOBBY, { page: bad as string, pageTry: JUNK as unknown as number });
    }
    say(back, 'hello');
    await handled(back);
    for (const c of clients) if (c !== clients[1]) await handled(c); // the first Ada may have been replaced
    const late = await connectClient(server!.port, 'Late', { memberId: newMemberId(), page, pageTry: PAGE_TRY });
    clients.push(late);
    late.cut();
    await bea.next('leave', (m) => m.id === late.id);

    const everything = [...clients.map((c) => JSON.stringify(c.log())), ...logged].join('\n').toLowerCase();
    for (const secret of [page, JUNK, String(PAGE_TRY), String(PAGE_TRY + 1), 'pagetry', '"page"']) {
      expect(everything.includes(secret), 'a page key or its count was passed on or logged').toBe(false);
    }
  });
});
