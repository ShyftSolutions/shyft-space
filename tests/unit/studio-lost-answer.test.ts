import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addPart, newDesign, problemsOf, setName, type Design } from '../../src/studio/model';

// The studio talks to the server through the real api() (src/world-client.ts); only fetch is stubbed. "Down" is a request that gets
// no answer at all: the Wi-Fi drops or the server restarts while the studio waits.
vi.mock('../../src/studio/panel', () => ({ StudioPanel: class {} }));
vi.mock('../../src/studio/preview3d', () => ({ Preview3D: class {} }));

interface Fake {
  busy: boolean;
  notes: string[];
  saveText: string;
  design: Design;
  calls: string[];
  puts: unknown[];
  [key: string]: unknown;
}
type Method = (this: Fake, ...args: unknown[]) => Promise<void>;
let proto: Record<string, Method>;
let confirmed = true;
let building = true;
let timers: (() => void)[] = [];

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
    busy: false, notes: [], saveText: '', design: newDesign('floor'), itemId: undefined, fromHelper: false, selected: 0, timer: 0, opened: false, opening: 0,
    savedHere: new Set<string>(), undoStack: [], redoStack: [], calls: [] as string[], puts: [] as unknown[],
    takenNames: () => [], render() { (f.calls as string[]).push('render'); }, panel: { focus() {} },
    deps: { notice: (t: string) => f.calls.push(`notice ${t}`), onItemChanged: (id: string | null) => f.calls.push(`changed ${id}`) },
    root: { hidden: true },
    ...extra,
  });
  return f;
};
const run = (f: Fake, name: string, ...args: unknown[]) => proto[name]!.apply(f, args);
const ready = (): Design => setName(addPart(newDesign('floor'), 'box').design, 'Lamp');
const savable = (extra: Record<string, unknown> = {}) => make({ design: ready(), ...extra });

beforeEach(async () => {
  confirmed = true;
  building = true;
  timers = [];
  vi.stubGlobal('window', Object.assign(Object.create(globalThis), { confirm: () => confirmed, setTimeout: (fn: () => void) => timers.push(fn) }));
  vi.stubGlobal('document', { createElement: () => ({ append() {}, addEventListener() {} }), body: { append() {}, classList: { contains: () => building } } });
  const { Studio } = await import('../../src/studio/studio');
  proto = Studio.prototype as unknown as Record<string, Method>;
});

describe('Studio when a request gets no answer', () => {
  it('the design used for saving has no problems', () => expect(problemsOf(ready())).toEqual([]));

  it('save: the button works again, says it may already be saved, and a real failure still says "Couldn’t save"', async () => {
    const f = savable();
    fetchBy({ 'POST /api/items': down });
    await run(f, 'save', false);
    expect(f.notes).toEqual(['No answer came back, so it may already be saved. Look for it in the list before saving again.']);
    expect(f.busy).toBe(false);
    expect(f.calls.some((c) => c.startsWith('notice') || c.startsWith('changed'))).toBe(false);
    fetchBy({ 'POST /api/items': answers(500) });
    await run(f, 'save', false);
    expect(f.notes).toEqual(['Couldn’t save. Try again.']);
    fetchBy({ 'POST /api/items': answers(201, { item: { id: 'i1', version: 1 }, pinned: 0 }), 'DELETE /api/studio/draft': answers(200, {}) });
    await run(f, 'save', false);
    expect(f.calls).toContain('notice Item saved');
    expect(f.saveText).toBe('Saved');
  });

  it('save: the button is free again even when the code after the request throws', async () => {
    const f: Fake = savable({ render() { if (!f.busy) throw new Error('boom'); } });
    fetchBy({ 'POST /api/items': answers(201, { item: { id: 'i1', version: 1 }, pinned: 0 }), 'DELETE /api/studio/draft': answers(200, {}) });
    await expect(run(f, 'save', false)).rejects.toThrow('boom');
    expect(f.busy).toBe(false);
  });

  it('open: with the saved design unreadable (no answer, 401, 500) the studio does not open, says so, and saves nothing; the next press opens on the saved design', async () => {
    const saved = newDesign('floor');
    const f = make({ root: { hidden: true } });
    const puts: unknown[] = [];
    for (const first of [down, answers(401, { error: 'no-session' }), answers(500)]) {
      fetchBy({ 'GET /api/studio/draft': first, 'PUT /api/studio/draft': answers(200, {}) }, puts);
      await run(f, 'open');
      expect(f.opened).toBe(false);
      expect((f.root as { hidden: boolean }).hidden).toBe(true);
      expect(f.calls).toEqual(['notice Couldn’t reach the office. Try again in a moment.']);
      expect(timers).toHaveLength(0);
      f.calls.length = 0;
      await run(f, 'close'); // nothing is open, so nothing is saved
    }
    expect(puts).toEqual([]);
    fetchBy({ 'GET /api/studio/draft': answers(200, { design: saved }) });
    await run(f, 'open');
    expect(f.opened).toBe(true);
    expect((f.root as { hidden: boolean }).hidden).toBe(false);
    expect(f.design).toEqual(saved);
    expect(f.calls).not.toContain('notice Couldn’t reach the office. Try again in a moment.');
  });

  it('open: in a match, or without the right to build, the notice says that instead', async () => {
    const f = make();
    fetchBy({ 'GET /api/studio/draft': answers(409, { error: 'in-match' }) });
    await run(f, 'open');
    fetchBy({ 'GET /api/studio/draft': answers(403, { error: 'building-off' }) });
    await run(f, 'open');
    fetchBy({ 'GET /api/studio/draft': answers(403, { error: 'not-builder' }) });
    await run(f, 'open');
    expect(f.calls).toEqual(['notice Leave the match before you build.', 'notice An admin has turned building off.', 'notice Only members can build.']);
    expect(f.opened).toBe(false);
  });

  it('open: with no saved draft (204) the blank design is started, with autosave on', async () => {
    const f = make();
    fetchBy({ 'GET /api/studio/draft': answers(204) });
    await run(f, 'open');
    expect(f.opened).toBe(true);
    expect(f.notes).toEqual([]);
    expect(timers).toHaveLength(1);
  });

  it('open: with a seed the server is asked for nothing', async () => {
    const f = make();
    vi.stubGlobal('fetch', vi.fn(() => { throw new Error('no request expected'); }));
    const seed = newDesign('floor');
    await run(f, 'open', { design: seed, itemId: 'i1' });
    expect(f.opened).toBe(true);
    expect(f.itemId).toBe('i1');
  });

  it('delete: no answer to the question says it was not deleted', async () => {
    const f = make({ itemId: 'i1' });
    fetchBy({ 'DELETE /api/items/i1': down });
    await run(f, 'deleteItem');
    expect(f.notes).toEqual(['Couldn’t reach the office, so that item was not deleted. Try again in a moment.']);
    expect(f.itemId).toBe('i1');
  });

  it('delete: no answer after the confirmation does not claim it was not deleted', async () => {
    const f = make({ itemId: 'i1' });
    fetchBy({ 'DELETE /api/items/i1': answers(200, { placed: 1 }), 'DELETE /api/items/i1?confirm=1': down });
    await run(f, 'deleteItem');
    expect(f.notes).toEqual(['No answer came back, so it may already be deleted. Look in the list before trying again.']);
    expect(f.itemId).toBe('i1');
    expect(f.calls).not.toContain('changed null');
  });

  it('delete: real answers behave as before', async () => {
    const f = make({ itemId: 'i1' });
    fetchBy({ 'DELETE /api/items/i1': answers(200, { placed: 0 }), 'DELETE /api/items/i1?confirm=1': answers(200, {}) });
    await run(f, 'deleteItem');
    expect(f.calls).toContain('notice Item deleted');
    expect(f.itemId).toBeUndefined();
  });

  describe('an open that is slow to be answered', () => {
    const slow = () => {
      let answer!: (design: unknown) => void;
      const p = () => new Promise((r) => (answer = (design) => r({ status: 200, text: async () => JSON.stringify({ design }) })));
      return { route: p, answer: (d: unknown) => answer(d) };
    };

    it('does not replace what the person did meanwhile: another open and an edit stay, and the old draft is never saved', async () => {
      const f = make();
      const puts: unknown[] = [];
      const g = slow();
      fetchBy({ 'GET /api/studio/draft': g.route, 'PUT /api/studio/draft': answers(200, {}) }, puts);
      const first = run(f, 'open');
      const mine = setName(newDesign('floor'), 'Mine');
      await run(f, 'open', { design: mine, itemId: 'i1' });
      (f as unknown as { change(d: Design): void }).change(addPart(f.design, 'box').design); // an edit
      const edited = f.design;
      f.calls.length = 0;
      g.answer(newDesign('floor')); // the old draft arrives
      await first;
      expect(f.design).toBe(edited);
      expect(f.itemId).toBe('i1');
      expect((f.undoStack as unknown[]).length).toBe(1);
      expect(f.calls).toEqual([]);
      await run(f, 'flushDraft');
      expect(puts).toHaveLength(1);
      expect((puts[0] as { design: Design }).design).toEqual(edited); // only the edited design was ever saved
    });

    it('does not appear when build mode was closed meanwhile, or the studio was closed', async () => {
      const g = slow();
      for (const closeIt of [() => { building = false; }, (f: Fake) => run(f, 'close')]) {
        building = true;
        const f = make();
        fetchBy({ 'GET /api/studio/draft': g.route });
        const opening = run(f, 'open');
        await closeIt(f);
        g.answer(newDesign('floor'));
        await opening;
        expect(f.opened).toBe(false);
        expect((f.root as { hidden: boolean }).hidden).toBe(true);
        expect(f.calls).toEqual([]);
        expect(timers).toHaveLength(0);
      }
    });
  });
});
