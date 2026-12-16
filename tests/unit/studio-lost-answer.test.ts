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
    busy: false, notes: [], saveText: '', design: newDesign('floor'), itemId: undefined, fromHelper: false, selected: 0, timer: 0, opened: false, draftUnread: false,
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
  vi.stubGlobal('window', Object.assign(Object.create(globalThis), { confirm: () => confirmed, setTimeout: () => 1 }));
  vi.stubGlobal('document', { createElement: () => ({ append() {}, addEventListener() {} }), body: { append() {} } });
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

  it('open: with no answer for the saved draft, a blank design is not saved over it, not even when the studio is closed', async () => {
    const f = make();
    const puts: unknown[] = [];
    fetchBy({ 'GET /api/studio/draft': down, 'PUT /api/studio/draft': answers(200, {}) }, puts);
    await run(f, 'open');
    expect(f.notes).toEqual(['Couldn’t reach the office, so your saved draft isn’t shown. Close the studio and open it again in a moment.']);
    await run(f, 'flushDraft'); // what close() does
    expect(puts).toEqual([]);
  });

  it('open: once the member changes the design it is saved as usual, and the next open reads the draft', async () => {
    const f = make();
    const puts: unknown[] = [];
    fetchBy({ 'GET /api/studio/draft': down, 'PUT /api/studio/draft': answers(200, {}) }, puts);
    await run(f, 'open');
    (f as unknown as { scheduleDraft(): void }).scheduleDraft(); // an edit
    await run(f, 'flushDraft');
    expect(puts).toHaveLength(1);
    const saved = newDesign('floor');
    fetchBy({ 'GET /api/studio/draft': answers(200, { design: saved }) });
    await run(f, 'open');
    expect(f.design).toEqual(saved);
    expect(f.notes).toEqual([]);
  });

  it('open: with no saved draft (404) the blank design is started as before', async () => {
    const f = make();
    fetchBy({ 'GET /api/studio/draft': answers(404) });
    await run(f, 'open');
    expect(f.draftUnread).toBe(false);
    expect(f.notes).toEqual([]);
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
});
