import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cloneLayout } from '../../shared/layout';
import { HISTORY_FAILED, historyNote } from '../../src/builder/panel';
import { loadLayout } from '../../src/world-client';
import { smallOffice } from './fixtures/layouts';

// The builder talks to the server through the real api() (src/world-client.ts); only fetch is stubbed. "Down" is a request that
// gets no answer at all: the Wi-Fi drops or the server restarts while the builder waits. These drive the methods on
// Builder.prototype with just the fields each one reads, as the other builder tests do.
vi.mock('../../shared/objects', async (orig) => ({ ...(await orig<typeof import('../../shared/objects')>()), validateObjectSheet: () => ({ ok: true }) }));
vi.mock('../../shared/catalog', async (orig) => ({ ...(await orig<typeof import('../../shared/catalog')>()), customObjects: () => [{ id: 'o1', name: 'Arcade' }] }));

// A stand-in for the page: any property can be read, set or called.
const el = (): object =>
  new Proxy(function () {}, {
    get: (t, k) => (k in t ? Reflect.get(t, k) : k === Symbol.toPrimitive ? () => '' : el()),
    set: (t, k, v) => Reflect.set(t, k, v),
    apply: () => el(),
    construct: () => el(),
  });

interface Fake {
  busy: boolean;
  said: string[];
  [key: string]: unknown;
}
type Method = (this: Fake, ...args: unknown[]) => Promise<void>;
let proto: Record<string, Method>;
let confirmed = true;
let timers: (() => void)[] = [];

const office = smallOffice();
const draft = { ...cloneLayout(office), floor: ',' + office.floor.slice(1) }; // not the same as the office, so a publish has something to do
const down = () => Promise.reject(new TypeError('Failed to fetch'));
const answers = (status: number, body: unknown = '') => () => Promise.resolve({ status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
const fetchBy = (routes: Record<string, () => Promise<unknown>>, puts?: unknown[]) =>
  vi.stubGlobal('fetch', vi.fn((path: string, init?: { method?: string; body?: string }) => {
    const hit = routes[`${init?.method ?? 'GET'} ${path}`];
    if (!hit) throw new Error(`unexpected request ${init?.method ?? 'GET'} ${path}`);
    if (puts && init?.method === 'PUT') puts.push(JSON.parse(init.body!));
    return hit();
  }));

const make = (extra: Record<string, unknown> = {}): Fake => {
  const f: Fake = Object.create(proto);
  Object.assign(f, {
    _active: false, busy: false, said: [], saveText: 'Saving…', saveTimer: 0, baseRev: 1, layout: draft, merge: null, clashes: [], resolve: {}, problems: [],
    rows: null, uploadErrors: [], brush: { kind: 'desk' }, calls: [] as string[],
    emit() {}, tell(t: string) { f.said.push(t); },
    host: { notice: (t: string) => f.said.push(t) },
    history: { push: () => (f.calls as string[]).push('history.push'), clear() {} },
    setLayout: () => (f.calls as string[]).push('setLayout'),
    scheduleSave: () => (f.calls as string[]).push('scheduleSave'),
    exit: () => (f.calls as string[]).push('exit'),
    checkBehind() {}, buildingOff() {},
    ...extra,
  });
  return f;
};
const run = (f: Fake, name: string, ...args: unknown[]) => proto[name]!.apply(f, args);

beforeEach(async () => {
  confirmed = true;
  timers = [];
  // Every autosave timer the builder sets is kept, so a test can see how many there are and let one go off.
  vi.stubGlobal('window', Object.assign(Object.create(globalThis), { confirm: () => confirmed, setTimeout: (fn: () => void) => timers.push(fn) }));
  vi.stubGlobal('document', el());
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} });
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1 }));
  const { Builder } = await import('../../src/builder/builder');
  proto = Builder.prototype as unknown as Record<string, Method>;
});

describe('Builder when a request gets no answer', () => {
  it('enter: build mode does not open, says so, and the next press works', async () => {
    const f = make();
    fetchBy({ 'GET /api/draft': down });
    await run(f, 'enter');
    expect(f.said).toEqual(['Couldn’t reach the office. Try again in a moment.']);
    expect(f.busy).toBe(false);
    expect(f._active).toBe(false);
    fetchBy({ 'GET /api/layout': answers(200, { rev: 1, layout: office, by: { name: 'Ana' }, at: 0 }) }); // the office has loaded
    await loadLayout();
    fetchBy({ 'GET /api/draft': answers(403, { error: 'building-off' }) }); // the connection is back, and the server answers
    await run(f, 'enter');
    expect(f.said.at(-1)).toBe('An admin has turned building off.');
    expect(f.busy).toBe(false);
  });

  it('publish: says the office may already be published, keeps the draft, and the next press works', async () => {
    const f = make();
    fetchBy({ 'POST /api/publish': down });
    await run(f, 'publish');
    expect(f.said).toEqual(['No answer came back, so your changes may already be live. Press Publish again to be sure.']);
    expect(f.busy).toBe(false);
    expect(f.layout).toBe(draft);
    expect(f.baseRev).toBe(1);
    expect(f.calls).toEqual([]); // still building, nothing replaced
    // the press first asks the office whether the first publish landed: it did not
    fetchBy({ 'GET /api/layout': answers(200, { rev: 1, layout: office, by: { name: 'Ana' }, at: 0 }), 'POST /api/publish': answers(200, { rev: 2 }) });
    await run(f, 'publish');
    expect(f.said.at(-1)).toBe('Published. Everyone can see your changes.');
    expect(f.baseRev).toBe(2);
    expect(f.calls).toEqual(['exit']);
  });

  it('publish: the button is free again even when the code after the request throws', async () => {
    const f = make({ checkBehind() { throw new Error('boom'); } });
    fetchBy({ 'POST /api/publish': answers(200, { rev: 2 }) });
    await expect(run(f, 'publish')).rejects.toThrow('boom');
    expect(f.busy).toBe(false);
  });

  it('publish: real answers say what they said before', async () => {
    const f = make();
    fetchBy({ 'POST /api/publish': answers(500) });
    await run(f, 'publish');
    expect(f.said).toEqual(['Couldn’t publish. Try again.']);
    expect(f.busy).toBe(false);
    fetchBy({ 'POST /api/publish': answers(429) });
    await run(f, 'publish');
    expect(f.said.at(-1)).toBe('Wait a moment before publishing again.');
  });

  it('restore: says the version could not be loaded, not that it is no longer kept, and the next press works', async () => {
    const f = make();
    fetchBy({ 'GET /api/layout?rev=1': down });
    await run(f, 'restore', 1);
    expect(f.said).toEqual(['Couldn’t load that version. Try again.']);
    expect(f.busy).toBe(false);
    expect(f.calls).toEqual([]);
    fetchBy({ 'GET /api/layout?rev=1': answers(200, { layout: office }) });
    await run(f, 'restore', 1);
    expect(f.said.at(-1)).toBe('Version #1 is in your draft. Publish to make it live.');
    expect(f.calls).toEqual(['history.push', 'setLayout']);
    fetchBy({ 'GET /api/layout?rev=1': answers(404) });
    await run(f, 'restore', 1);
    expect(f.said.at(-1)).toBe('That version is no longer kept.'); // an answer that says so is still believed
  });

  it('autosave: leaves "Saving…", and the next save works', async () => {
    const f = make();
    fetchBy({ 'PUT /api/draft': down });
    await run(f, 'flushSave');
    expect(f.saveText).toBe('Couldn’t save your draft');
    fetchBy({ 'PUT /api/draft': answers(200, {}) });
    await run(f, 'flushSave');
    expect(f.saveText).toBe('Draft saved');
  });

  it('upload: says it may already be added, the button works, and the next try goes through', async () => {
    const f = make();
    const file = { size: 10, arrayBuffer: async () => new ArrayBuffer(10) };
    const meta = { format: 1, name: 'Arcade', footprint: [1, 1], height: 64 };
    fetchBy({ 'POST /api/objects': down });
    await run(f, 'uploadObject', file, meta);
    expect(f.uploadErrors).toEqual(['No answer came back, so it may already be added. Look in the list before adding it again.']);
    expect(f.busy).toBe(false);
    fetchBy({ 'POST /api/objects': answers(201, { object: { id: 'x1', name: 'Arcade' } }) });
    await run(f, 'uploadObject', file, meta);
    expect(f.said.at(-1)).toBe('Added Arcade. Pick it and click the map to place it.');
    expect((f.brush as { kind: string }).kind).toBe('custom:x1');
  });

  it('upload: the button is free again when reading the file fails', async () => {
    const f = make();
    const file = { size: 10, arrayBuffer: () => Promise.reject(new Error('unreadable')) };
    await expect(run(f, 'uploadObject', file, { format: 1, name: 'Arcade', footprint: [1, 1], height: 64 })).rejects.toThrow('unreadable');
    expect(f.busy).toBe(false);
  });

  it('remove: no answer to the question changes nothing and says so', async () => {
    const f = make();
    fetchBy({ 'DELETE /api/objects/o1': down });
    await run(f, 'removeObject', 'o1');
    expect(f.said).toEqual(['Couldn’t remove that.']);
    expect(f.busy).toBe(false);
  });

  it('remove: no answer after the confirmation does not claim it was not removed, and the next press works', async () => {
    const f = make();
    fetchBy({ 'DELETE /api/objects/o1': answers(200, { placed: 2 }), 'DELETE /api/objects/o1?confirm=1': down });
    await run(f, 'removeObject', 'o1');
    expect(f.said).toEqual(['No answer came back, so Arcade may already be removed. Check the list before trying again.']);
    expect(f.busy).toBe(false);
    fetchBy({ 'DELETE /api/objects/o1': answers(200, { placed: 0 }), 'DELETE /api/objects/o1?confirm=1': answers(200, {}) });
    await run(f, 'removeObject', 'o1');
    expect(f.said.at(-1)).toBe('Removed Arcade.');
    fetchBy({ 'DELETE /api/objects/o1': answers(200, { placed: 0 }), 'DELETE /api/objects/o1?confirm=1': answers(500) });
    await run(f, 'removeObject', 'o1');
    expect(f.said.at(-1)).toBe('Couldn’t remove that.');
  });

  it('discard: with no answer the draft is kept and the person is told it may still be there', async () => {
    const f = make({ saveTimer: 7, dirty: true });
    fetchBy({ 'DELETE /api/draft': down });
    await run(f, 'discard');
    expect(f.said).toEqual(['No answer came back, so your draft may still be there. Try again in a moment.']);
    expect(f.calls).toEqual(['scheduleSave']); // the edits that were waiting to be saved still will be
    fetchBy({ 'DELETE /api/draft': answers(204) });
    await run(f, 'discard');
    expect(f.calls).toContain('exit');
  });

  it.each([401, 409, 500, 503])('discard: an answer %i does not start over, and the unsaved edits are kept', async (status) => {
    const f = make({ saveTimer: 7, dirty: true });
    fetchBy({ 'DELETE /api/draft': answers(status, { error: 'no-session' }) });
    await run(f, 'discard');
    expect(f.said).toEqual(['No answer came back, so your draft may still be there. Try again in a moment.']);
    expect(f.calls).toEqual(['scheduleSave']);
  });

  it('discard: 403 is the same as everywhere else: building is off', async () => {
    const f: Fake = make({ buildingOff() { (f.calls as string[]).push('buildingOff'); } });
    fetchBy({ 'DELETE /api/draft': answers(403, { error: 'building-off' }) });
    await run(f, 'discard');
    expect(f.calls).toEqual(['buildingOff']);
  });

  describe('a publish that got no answer is remembered until a publish settles it', () => {
    const lostOne = (extra: Record<string, unknown> = {}) => make({ lostPublish: draft, world: { block: [] }, ...extra });
    const notYet = { 'GET /api/layout': answers(200, { rev: 1, layout: office, by: { name: 'Ana' }, at: 0 }) }; // the first one did not land

    it.each([401, 403, 422, 429, 500, 503])('an answer %i published nothing and settles nothing: it is still remembered', async (status) => {
      const f = lostOne();
      fetchBy({ ...notYet, 'POST /api/publish': answers(status, { error: 'x', problems: [] }) });
      await run(f, 'publish');
      expect(f.lostPublish).toBe(draft);
    });

    it('a publish that went through forgets it', async () => {
      const f = lostOne();
      fetchBy({ ...notYet, 'POST /api/publish': answers(200, { rev: 2 }) });
      await run(f, 'publish');
      expect(f.lostPublish).toBeNull();
    });

    it('so does one that goes to the merge (409)', async () => {
      const f = lostOne();
      fetchBy({ ...notYet, 'POST /api/publish': answers(409, { error: 'clash', currentRev: 3 }), 'GET /api/layout?rev=1': answers(200, { layout: office }), 'GET /api/layout?rev=3': answers(200, { layout: office }) });
      await run(f, 'publish');
      expect(f.lostPublish).toBeNull();
    });

    it('a refused look at the office (401) stops the press: nothing is sent, nothing forgotten', async () => {
      const f = lostOne();
      fetchBy({ 'GET /api/layout': answers(401, { error: 'no-session' }) });
      await run(f, 'publish');
      expect(f.said).toEqual(['No answer came back, so your changes may already be live. Press Publish again to be sure.']);
      expect(f.lostPublish).toBe(draft);
      expect(f.busy).toBe(false);
    });
  });

  it('history list: a lost first load is a failure in the list\'s place, not an empty list and not a second message', async () => {
    const f = make();
    fetchBy({ 'GET /api/layout/history': down });
    await run(f, 'loadHistory');
    expect(f.rows).toBeNull();
    expect(f.rowsFailed).toBe(true);
    expect(f.said).toEqual([]); // the list's place says it; the message would say it twice
    expect(historyNote({ history: null, historyFailed: true })).toBe('Couldn’t load the list of versions. Open the tab again in a moment.');
    fetchBy({ 'GET /api/layout/history': answers(200, [{ rev: 2, by: { name: 'Ana' }, at: 5, objects: 3 }]) });
    await run(f, 'loadHistory');
    expect(f.rows).toEqual([{ rev: 2, by: 'Ana', at: 5, objects: 3 }]);
    expect(f.rowsFailed).toBe(false);
  });

  it('history list: opening the tab again shows "Loading…" until the answer comes', async () => {
    const f = make({ rowsFailed: true });
    let answer!: () => void;
    fetchBy({ 'GET /api/layout/history': () => new Promise((r) => (answer = () => r({ status: 200, text: async () => '[]' }))) });
    const loading = run(f, 'loadHistory');
    expect(f.rowsFailed).toBe(false);
    expect(historyNote({ history: f.rows as null, historyFailed: f.rowsFailed as boolean })).toBe('Loading…');
    answer();
    await loading;
    expect(f.rows).toEqual([]);
  });

  it('history list: an older list stays on screen and the message says what went wrong', async () => {
    const old = [{ rev: 2, by: 'Ana', at: 5, objects: 3 }];
    const f = make({ rows: old });
    fetchBy({ 'GET /api/layout/history': down });
    await run(f, 'loadHistory');
    expect(f.rows).toBe(old);
    expect(f.rowsFailed).toBe(false);
    expect(f.said).toEqual([HISTORY_FAILED]);
    expect(historyNote({ history: old as never, historyFailed: false })).toBeNull();
  });

  it.each([401, 500, 503])('history list: an answer %i is a failure too, never an empty list', async (status) => {
    const f = make();
    fetchBy({ 'GET /api/layout/history': answers(status) });
    await run(f, 'loadHistory');
    expect(f.rows).toBeNull();
    expect(f.rowsFailed).toBe(true);
    const old = [{ rev: 2, by: 'Ana', at: 5, objects: 3 }];
    const g = make({ rows: old });
    await run(g, 'loadHistory');
    expect(g.rows).toBe(old);
    expect(g.said).toEqual([HISTORY_FAILED]);
  });

  it.each([401, 404, 500, 503])('enter: an answer %i is not "no draft": build mode does not open on the plain office', async (status) => {
    const f = make();
    fetchBy({ 'GET /api/layout': answers(200, { rev: 1, layout: office, by: { name: 'Ana' }, at: 0 }) });
    await loadLayout();
    fetchBy({ 'GET /api/draft': answers(status, { error: 'no-session' }) });
    await run(f, 'enter');
    expect(f.said).toEqual(['Couldn’t reach the office. Try again in a moment.']);
    expect(f._active).toBe(false);
    expect(f.busy).toBe(false);
  });

  it('enter: in a match the person is told to leave it, not that the office cannot be reached', async () => {
    const f = make();
    fetchBy({ 'GET /api/layout': answers(200, { rev: 1, layout: office, by: { name: 'Ana' }, at: 0 }) });
    await loadLayout();
    fetchBy({ 'GET /api/draft': answers(409, { error: 'in-match' }) });
    await run(f, 'enter');
    expect(f.said).toEqual(['Leave the match before you build.']);
    expect(f._active).toBe(false);
  });

  describe('edits that are not on the server yet', () => {
    const closing = () => ({ exit: proto.exit, detach() {}, host: { notice() {}, panel: { hidden: false }, renderer: {}, canvas: { style: {} }, onClose() {} } });
    const editing = (extra: Record<string, unknown> = {}) => make({ scheduleSave: proto.scheduleSave, flushSave: proto.flushSave, _active: true, ...closing(), ...extra });
    const edit = (f: Fake) => (f as unknown as { scheduleSave(): void }).scheduleSave();
    const idle = () => new Promise((r) => setTimeout(r, 0));

    it('a save that failed is tried again when build mode is closed: one request, with the edited layout', async () => {
      const f = editing();
      fetchBy({ 'PUT /api/draft': down });
      edit(f);
      timers[0]!(); // the autosave goes off and gets no answer
      await idle();
      expect(f.saveText).toBe('Couldn’t save your draft');
      const puts: unknown[] = [];
      fetchBy({ 'PUT /api/draft': answers(200, {}) }, puts);
      (f as unknown as { exit(): void }).exit();
      await idle();
      expect(puts).toEqual([{ baseRev: 1, layout: draft }]);
    });

    it('nothing is sent when closing after a good save, or after a publish that went through', async () => {
      const f = editing();
      fetchBy({ 'PUT /api/draft': answers(200, {}) });
      edit(f);
      timers[0]!();
      await idle();
      expect(f.saveText).toBe('Draft saved');
      const puts: unknown[] = [];
      fetchBy({ 'PUT /api/draft': answers(200, {}) }, puts);
      (f as unknown as { exit(): void }).exit();
      await idle();
      const g = editing();
      edit(g);
      fetchBy({ 'POST /api/publish': answers(200, { rev: 2 }), 'PUT /api/draft': answers(200, {}) }, puts);
      await run(g, 'publish'); // a publish that goes through closes build mode itself
      await idle();
      expect(puts).toEqual([]);
    });

    it('an edit made while a save is on its way keeps the layout unsaved', async () => {
      const f = editing();
      let answer!: () => void;
      fetchBy({ 'PUT /api/draft': () => new Promise((r) => (answer = () => r({ status: 200, text: async () => '{}' }))) });
      edit(f);
      const saving = (f as unknown as { flushSave(): Promise<void> }).flushSave();
      f.layout = { ...draft, floor: ';' + draft.floor.slice(1) }; // the person edits meanwhile ...
      edit(f); // ... which sets a timer of its own
      answer();
      await saving;
      expect(f.saveText).toBe('Saving…');
      const puts: unknown[] = [];
      fetchBy({ 'PUT /api/draft': answers(200, {}) }, puts);
      (f as unknown as { exit(): void }).exit();
      await idle();
      expect(puts).toHaveLength(1);
    });

    it('a save told to wait (429) is tried again by itself', async () => {
      const f = editing();
      fetchBy({ 'PUT /api/draft': answers(429) });
      edit(f);
      timers[0]!();
      await idle();
      expect(timers).toHaveLength(2); // the retry
    });
  });

  describe('publish with no answer and an autosave waiting', () => {
    const live = (extra: Record<string, unknown> = {}) => make({ scheduleSave: proto.scheduleSave, flushSave: proto.flushSave, saveTimer: 9, dirty: true, saveText: 'Saving…', ...extra });

    it('the waiting autosave is set again, goes out with the edited layout, and "Saving…" goes', async () => {
      const f = live();
      const puts: unknown[] = [];
      fetchBy({ 'POST /api/publish': down, 'PUT /api/draft': answers(200, {}) }, puts);
      await run(f, 'publish');
      expect(timers).toHaveLength(1);
      expect(f.saveText).toBe('Saving…');
      timers[0]!();
      await new Promise((r) => setTimeout(r, 0));
      expect(puts).toEqual([{ baseRev: 1, layout: draft }]);
      expect(f.saveText).toBe('Draft saved');
    });

    it('leaving build mode afterwards sends the draft', async () => {
      const puts: unknown[] = [];
      const f = live({ _active: true, exit: proto.exit, detach() {}, host: { notice() {}, panel: { hidden: false }, renderer: {}, canvas: { style: {} }, onClose() {} } });
      fetchBy({ 'POST /api/publish': down, 'PUT /api/draft': answers(200, {}) }, puts);
      await run(f, 'publish');
      (f as unknown as { exit(): void }).exit();
      await new Promise((r) => setTimeout(r, 0));
      expect(puts).toEqual([{ baseRev: 1, layout: draft }]);
    });

    it('an edit made while the answer was lost has its own timer: one save, not two', async () => {
      const f = live();
      fetchBy({ 'POST /api/publish': () => { (f as unknown as { scheduleSave(): void }).scheduleSave(); return down(); }, 'PUT /api/draft': answers(200, {}) });
      await run(f, 'publish');
      expect(timers).toHaveLength(1);
    });

    it.each([401, 422, 429, 500, 503])('an answer %i published nothing: the waiting save is set again, goes out, and "Saving…" goes', async (status) => {
      const f = live({ world: { block: [] } });
      const puts: unknown[] = [];
      fetchBy({ 'POST /api/publish': answers(status, { error: 'x', problems: [] }), 'PUT /api/draft': answers(200, {}) }, puts);
      await run(f, 'publish');
      expect(timers).toHaveLength(1);
      timers[0]!();
      await new Promise((r) => setTimeout(r, 0));
      expect(puts).toEqual([{ baseRev: 1, layout: draft }]);
      expect(f.saveText).toBe('Draft saved');
    });

    it('nothing is set when no save was waiting, when building was turned off (403), or when the publish went through', async () => {
      const f = live({ saveTimer: 0, dirty: false });
      fetchBy({ 'POST /api/publish': down });
      await run(f, 'publish');
      const g = live();
      fetchBy({ 'POST /api/publish': answers(403, { error: 'building-off' }) });
      await run(g, 'publish');
      const h = live();
      fetchBy({ 'POST /api/publish': answers(200, { rev: 2 }) });
      await run(h, 'publish');
      expect(timers).toHaveLength(0);
      expect(g.saveTimer).toBe(0);
    });
  });

  it('merge: no merge is worked out when the answer for the base or the newest office is lost', async () => {
    const theirs = answers(200, { layout: office });
    for (const routes of [{ 'GET /api/layout?rev=1': down, 'GET /api/layout?rev=3': theirs }, { 'GET /api/layout?rev=1': theirs, 'GET /api/layout?rev=3': down }]) {
      const f = make();
      fetchBy(routes);
      await run(f, 'beginMerge', 3);
      expect(f.merge).toBeNull();
      expect(f.said).toEqual(['Couldn’t load the latest office to merge with.']);
    }
  });

  it('merge: a base that is really gone (404) still merges as before', async () => {
    const f = make();
    fetchBy({ 'GET /api/layout?rev=1': answers(404), 'GET /api/layout?rev=3': answers(200, { layout: office }) });
    await run(f, 'beginMerge', 3);
    expect(f.merge).toMatchObject({ base: null, rev: 3 });
  });
});
