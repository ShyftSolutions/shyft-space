import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cloneLayout, type Layout } from '../../shared/layout';
import { mergeLayouts } from '../../shared/layout-merge';
import { smallOffice } from './fixtures/layouts';

// These drive the real Builder (src/builder/builder.ts) with the page, the panel and the server stubbed, so they fail when the Builder
// stops moving the version its draft is based on. The stub server answers like server/api.ts: a publish on an older version is merged.
type PanelApi = { restore(rev: number): void; undo(): void; redo(): void; publish(): void; setTheme(id: string): void; choose(key: string, side: 'mine' | 'theirs'): void };
interface Seen { baseRev?: number; layout?: Layout }

const h = vi.hoisted(() => ({
  panelApi: null as unknown,
  states: [] as { clashes: { key: string }[]; behindText: string; message: string; publishedRev: number }[],
  office: null as unknown as { rev: number; layout: unknown; by: { name: string }; at: number },
  published: null as unknown,
  revs: new Map<number, unknown>(),
  draft: null as unknown,
  puts: [] as Seen[],
  posts: [] as Seen[],
  timers: [] as (() => void)[],
  hold: null as null | { re: RegExp; p: Promise<void> },
}));

vi.mock('../../src/builder/panel', () => ({
  BuilderPanel: class {
    constructor(_root: unknown, api: unknown) { h.panelApi = api; }
    render(s: (typeof h.states)[number]) { h.states.push(s); }
  },
}));
vi.mock('../../src/hudPanels', () => ({ hudPanels: { registerSide() {}, canOpen: () => true, open: () => true, close() {} } }));
vi.mock('../../src/render2d', () => ({ buildMapCanvas: () => null }));
vi.mock('../../src/world-client', () => ({
  get published() { return h.published; },
  api: async (path: string, method = 'GET', body?: Seen) => {
    // A held-up request is answered as of now, but the Builder only hears the answer when the test lets it go.
    const hold = h.hold && h.hold.re.test(method + ' ' + path) ? h.hold.p : null;
    const answer = await serverAnswer(path, method, body);
    if (hold) await hold;
    return answer;
  },
}));

async function serverAnswer(path: string, method: string, body?: Seen): Promise<{ status: number; body: unknown }> {
    if (path === '/api/draft' && method === 'GET') return h.draft ? { status: 200, body: h.draft } : { status: 404, body: null };
    if (path === '/api/draft' && method === 'PUT') { h.puts.push(body!); return { status: 200, body: {} }; }
    const rev = /^\/api\/layout\?rev=(\d+)$/.exec(path);
    if (rev) {
      const layout = h.revs.get(Number(rev[1]));
      return layout ? { status: 200, body: { layout } } : { status: 404, body: null };
    }
    if (path === '/api/publish') {
      h.posts.push(body!);
      const cur = h.published as { rev: number; layout: Layout };
      let final = body!.layout!;
      if (body!.baseRev !== cur.rev) {
        const { merged, clashes } = mergeLayouts((h.revs.get(body!.baseRev!) as Layout) ?? null, cur.layout, final);
        if (clashes.length) return { status: 409, body: { error: 'clash', currentRev: cur.rev } };
        final = merged;
      }
      someonePublishes(final, 'Me');
      return { status: 200, body: { rev: (h.published as { rev: number }).rev } };
    }
    return { status: 404, body: null };
}

function someonePublishes(layout: unknown, name: string) {
  const rev = ((h.published as { rev: number } | null)?.rev ?? 0) + 1;
  h.published = { rev, layout, by: { name }, at: 0 };
  h.revs.set(rev, layout);
}

const named = (l: Layout, patch: { room?: string; pod?: string }) => {
  const c = cloneLayout(l);
  if (patch.room) c.rooms[0]!.name = patch.room;
  if (patch.pod) c.pods[0]!.name = patch.pod;
  return c;
};
const panel = () => h.panelApi as PanelApi;
const last = () => h.states[h.states.length - 1]!;
const settle = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { h.timers.splice(0).forEach((f) => f()); await settle(); };
// Holds back the answer to the next requests matching `re`; the returned function lets them through.
const holdUp = (re: RegExp) => {
  let go!: () => void;
  h.hold = { re, p: new Promise<void>((r) => (go = r)) };
  return async () => { h.hold = null; go(); await settle(); await settle(); };
};
const office = () => h.published as { rev: number; layout: Layout };

let builder: { enter(): Promise<void> };
const v3 = named(smallOffice(), { room: 'Three' });
const v4 = named(v3, { pod: 'Four' }); // someone else changed the pod
const mine = named(v3, { room: 'Mine' }); // my draft, made on version 3

beforeEach(async () => {
  vi.stubGlobal('window', { setTimeout: (f: () => void) => h.timers.push(f), addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('document', { body: { classList: { add() {}, remove() {} } } });
  Object.assign(h, { states: [], puts: [], posts: [], timers: [], hold: null, published: null, revs: new Map(), draft: { baseRev: 3, layout: mine } });
  h.revs.set(3, v3);
  someonePublishes(v3, 'Ana'); // rev 1 .. just to count up
  h.published = { rev: 4, layout: v4, by: { name: 'Bo' }, at: 0 };
  h.revs.set(4, v4);
  const { Builder } = await import('../../src/builder/builder');
  const host = {
    canvas: { addEventListener() {}, removeEventListener() {}, style: {} },
    renderer: { setWorld() {} },
    panel: { hidden: true },
    notice() {},
    openStudio() {},
    here: () => ({ x: 1, y: 1 }),
    onClose() {},
  };
  builder = new Builder(host as never);
  await builder.enter(); // the draft from version 3, the office at 4
  expect(last().behindText).toContain('Bo updated the office');
});

describe('Builder restore, undo and redo and the version the draft is based on', () => {
  it('publishing a restored version makes the office that version', async () => {
    panel().restore(3);
    await settle();
    expect(last().behindText).toBe(''); // the draft is on the newest version now
    panel().publish();
    await settle();
    expect(h.posts.map((p) => p.baseRev)).toEqual([4]);
    expect(office().rev).toBe(5);
    expect(office().layout).toEqual(v3);
  });

  it('still asks about clashes when someone publishes between the restore and the publish', async () => {
    panel().restore(3);
    await settle();
    someonePublishes(named(v4, { pod: 'Five' }), 'Cy'); // changes the pod the restore changed back
    panel().publish();
    await settle();
    expect(office().rev).toBe(5); // nothing was published
    expect(last().clashes.length).toBeGreaterThan(0);
    expect(last().message).toContain('Someone else published');
  });

  it('undo after the restore goes back to the old version, and publishing merges with the newer one', async () => {
    panel().restore(3);
    await settle();
    panel().undo();
    expect(last().behindText).toContain('Bo updated the office'); // based on 3 again, the office is at 4
    panel().publish();
    await settle();
    expect(h.posts.map((p) => p.baseRev)).toEqual([3]);
    expect(office().layout).toEqual(named(v4, { room: 'Mine' })); // their pod change is kept, mine is added
  });

  it('redo brings back the restored layout on the newer version', async () => {
    panel().restore(3);
    await settle();
    panel().undo();
    panel().redo();
    expect(last().behindText).toBe('');
    panel().publish();
    await settle();
    expect(h.posts.map((p) => p.baseRev)).toEqual([4]);
    expect(office().layout).toEqual(v3);
  });

  it('autosaves the new version together with the new layout', async () => {
    panel().restore(3);
    await settle();
    await flush();
    expect(h.puts.at(-1)).toMatchObject({ baseRev: 4, layout: v3 });
    panel().undo();
    await flush();
    expect(h.puts.at(-1)).toMatchObject({ baseRev: 3, layout: mine });
    panel().redo();
    await flush();
    expect(h.puts.at(-1)).toMatchObject({ baseRev: 4, layout: v3 });
  });

  it('drops a merge that was waiting when undo changes the version', async () => {
    panel().restore(3);
    await settle();
    someonePublishes(named(v4, { pod: 'Five' }), 'Cy');
    panel().publish();
    await settle();
    expect(last().clashes.length).toBeGreaterThan(0);
    panel().undo();
    expect(last().clashes).toEqual([]);
    expect(last().behindText).toContain('Cy updated the office');
  });

  it('undo that keeps the version leaves a pending merge alone', async () => {
    someonePublishes(named(v4, { room: 'Theirs' }), 'Cy'); // my draft renames the same room
    panel().publish();
    await settle();
    const clashes = last().clashes.length;
    expect(clashes).toBeGreaterThan(0);
    panel().setTheme('night'); // an edit on the same version, then undo it
    panel().undo();
    expect(last().clashes).toHaveLength(clashes);
  });

  it('undoing a merge goes back to the version the draft had before it', async () => {
    someonePublishes(named(v4, { room: 'Theirs' }), 'Cy');
    panel().publish();
    await settle();
    const key = last().clashes[0]!.key;
    panel().choose(key, 'mine');
    panel().publish(); // merges with version 5, then publishes it
    await settle();
    expect(h.posts.map((p) => p.baseRev)).toEqual([3, 5]);
    h.timers.length = 0;
    panel().undo(); // the draft as it was before the merge, on version 3
    h.timers.splice(0).forEach((f) => f());
    await settle();
    expect(h.puts.at(-1)).toMatchObject({ baseRev: 3, layout: mine });
  });

  it('control: a publish with nothing changed meanwhile moves the draft to the new version', async () => {
    panel().setTheme('night');
    const go = holdUp(/POST .api.publish/);
    panel().publish();
    await settle();
    await go();
    await flush();
    expect(office().rev).toBe(5);
    expect(h.posts.map((p) => p.baseRev)).toEqual([3]);
    expect(h.puts.at(-1)).toMatchObject({ baseRev: 5 });
    expect(last().behindText).toBe('');
  });
});

describe('Builder answers that arrive after the person has moved on', () => {
  it('restore: someone publishing while the old version is fetched is still told about and asked about', async () => {
    const go = holdUp(/GET .api.layout.rev=3/);
    panel().restore(3);
    await settle();
    const cy = named(v4, { pod: 'Five' });
    someonePublishes(cy, 'Cy');
    await go();
    expect(last().behindText).toContain('Cy updated the office');
    panel().publish();
    await settle();
    expect(office().rev).toBe(5); // nothing was published over Cy's version
    expect(office().layout).toEqual(cy);
    expect(last().clashes.length).toBeGreaterThan(0);
  });

  it('undo while the merge is being fetched brings no merge back from before the undo, and nothing of others is lost', async () => {
    const four = { ...cloneLayout(v4), theme: 'night' }; // Bo changed the pod and the theme
    h.published = { rev: 4, layout: four, by: { name: 'Bo' }, at: 0 };
    h.revs.set(4, four);
    panel().restore(3);
    await settle();
    const cy = named(four, { pod: 'Five' });
    someonePublishes(cy, 'Cy');
    const go = holdUp(/GET .api.layout.rev=/);
    panel().publish(); // the server says clash; the two versions are being fetched
    await settle();
    panel().undo(); // back on version 3
    await go();
    expect(last().clashes).toEqual([]);
    expect(last().behindText).toContain('Cy updated the office');
    panel().publish();
    await settle();
    for (const c of last().clashes) panel().choose(c.key, 'theirs');
    if (office().rev === 5) { panel().publish(); await settle(); }
    expect(office().rev).toBe(6);
    expect(office().layout.theme).toBe('night'); // Bo's theme
    expect(office().layout.pods[0]!.name).toBe('Five'); // Cy's pod
  });

  it('undo while a publish is on its way saves the draft on the old version, so the next publish keeps what others changed', async () => {
    panel().setTheme('night');
    const go = holdUp(/POST .api.publish/);
    panel().publish();
    await settle();
    panel().undo();
    await go();
    await flush();
    expect(h.puts.at(-1)).toMatchObject({ baseRev: 3, layout: mine });
    h.draft = h.puts.at(-1) ?? null;
    await builder.enter(); // open Build again
    panel().publish();
    await settle();
    for (const c of last().clashes) panel().choose(c.key, 'mine');
    if (last().clashes.length) { panel().publish(); await settle(); }
    expect(office().layout.pods[0]!.name).toBe('Four'); // Bo's pod change is kept
  });

  it('an edit while a publish is on its way saves the draft on the old version', async () => {
    panel().setTheme('night');
    const go = holdUp(/POST .api.publish/);
    panel().publish();
    await settle();
    panel().setTheme('forest');
    await go();
    await flush();
    expect(h.puts.at(-1)).toMatchObject({ baseRev: 3 });
    expect(h.puts.at(-1)!.layout!.theme).toBe('forest');
  });
});
