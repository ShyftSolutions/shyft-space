import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunningServer } from '../../server/app';
import { setStudioItems } from '../../shared/catalog';
import { defaultLayout } from '../../shared/default-layout';
import type { ItemDefinition, Kind } from '../../shared/items';
import { cloneLayout, type Layout, type PlacedObject } from '../../shared/layout';
import { compileDefault, setWorld } from '../../shared/map';
import { itemDef, part } from '../unit/fixtures/items';
import { api, connectClient, newMemberId, startTestServer, type TestClient } from './helpers';

let server: RunningServer | undefined;
let dataDir: string;
let clients: TestClient[] = [];

const start = async () => {
  server = await startTestServer({ dataDir, publishCooldownMs: 0, draftCooldownMs: 0, itemSavesPerMinute: 100 });
};
const stop = async () => {
  clients.forEach((c) => c.close());
  clients = [];
  await server?.close();
  server = undefined;
};
/** Stops the server and starts it again on the same data folder, knowing only what is in its files. */
const restart = async () => {
  await stop();
  setStudioItems([]);
  setWorld(compileDefault());
  await start();
};
const join = async (name: string) => {
  const c = await connectClient(server!.port, name, { memberId: newMemberId() });
  clients.push(c);
  return c;
};
const current = async (c: TestClient) => (await api(server!.port, c, 'GET', '/api/layout')).body as { rev: number; layout: Layout };
const publish = (c: TestClient, baseRev: number, layout: Layout) => api(server!.port, c, 'POST', '/api/publish', { baseRev, layout });
const saveDraft = (c: TestClient, baseRev: number, layout: Layout) => api(server!.port, c, 'PUT', '/api/draft', { baseRev, layout });
const saveItem = (c: TestClient, def: ItemDefinition, id?: string) => api(server!.port, c, 'POST', '/api/items', { ...(id ? { id } : {}), def });
const setAside = () => fs.readdirSync(dataDir).filter((n) => n.startsWith('layout.json.broken-'));
const keptVersions = () => fs.readdirSync(path.join(dataDir, 'items')).filter((n) => n.includes('@'));
const renamed = (l: Layout, id: string, name: string): Layout => {
  const c = cloneLayout(l);
  c.rooms.find((r) => r.id === id)!.name = name;
  return c;
};
const copyIn = (l: Layout) => l.objects.find((o) => o.id === 's1');

/** An item one tile deep: a shelf, or a rug. */
const sized = (w: number, kind: Kind = 'floor') => itemDef(kind, { name: 'Shelf', footprint: [w, 1], parts: [part({ w, d: 1, h: 0.05 })] });

/** Places one copy of a new item one tile wide, then makes the item three wide. Returns the item's id. */
async function placeThenEnlarge(c: TestClient, place: Partial<PlacedObject>, kind: Kind = 'floor'): Promise<string> {
  const id = (await saveItem(c, sized(1, kind))).body.item.id as string;
  const now = await current(c);
  const l = cloneLayout(now.layout);
  l.objects.push({ id: 's1', kind: `item:${id}`, x: 38, y: 10, rot: 0, ...place });
  expect((await publish(c, now.rev, l)).status).toBe(200);
  expect(await saveItem(c, sized(3, kind), id)).toMatchObject({ status: 200, body: { pinned: 1 } });
  return id;
}

beforeEach(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-safe-restart-'));
  await start();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await stop();
  setStudioItems([]);
  setWorld(compileDefault());
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('a desk pod with no desks', () => {
  /** Publishes `layout`, restarts, and expects the same office back with one line in the log. */
  async function survives(layout: Layout, warning: string) {
    const a = await join('Ana');
    expect(await publish(a, 1, layout)).toMatchObject({ status: 200, body: { rev: 2 } });
    const before = await current(a);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await restart();
    expect(warn.mock.calls).toEqual([['office check:', warning]]);
    const after = await current(await join('Ben'));
    expect(after.rev).toBe(2);
    expect(after.layout).toEqual(before.layout);
    expect(setAside()).toEqual([]);
  }

  it('starts again with the same office after the desks of a pod were deleted', async () => {
    const l = cloneLayout(defaultLayout());
    const [x0, y0, x1, y1] = l.pods[0].rects[0];
    l.objects = l.objects.filter((o) => !(o.kind === 'desk' && o.x >= x0 && o.x <= x1 && o.y >= y0 && o.y <= y1));
    await survives(l, `Desk pod ${l.pods[0].id} contains no desks`);
  });

  it('starts again with the same office after a new pod was drawn on empty floor', async () => {
    const l = cloneLayout(defaultLayout());
    l.pods.push({ id: 'pod-new', name: 'New team', rects: [[15, 2, 18, 2]], mode: 'ambient' });
    await survives(l, 'Desk pod pod-new contains no desks');
  });
});

describe('a copy at the edge, pinned to the smaller version of its item', () => {
  it.each([
    ['the east edge', { x: 38, y: 10, rot: 0 }],
    ['the south edge, turned', { x: 20, y: 26, rot: 1 }],
  ] as const)('can still be saved, published and read after a restart: %s', async (_where, place) => {
    const a = await join('Ana');
    await placeThenEnlarge(a, place);
    const b = await join('Ben');
    const now = await current(b);
    expect(copyIn(now.layout)).toMatchObject({ ...place, v: 1 });
    expect(await saveDraft(b, now.rev, now.layout)).toMatchObject({ status: 200, body: { problems: [] } });
    expect(await publish(b, now.rev, renamed(now.layout, 'kitchen', 'Cafe'))).toMatchObject({ status: 200, body: { rev: now.rev + 1 } });

    const before = await current(b);
    await restart();
    const after = await current(await join('Cy'));
    expect(after.rev).toBe(before.rev);
    expect(after.layout).toEqual(before.layout);
    expect(copyIn(after.layout)).toMatchObject({ ...place, v: 1 });
    expect(setAside()).toEqual([]);
  });

  it('does not stop two people who edit from the same revision', async () => {
    const a = await join('Ana');
    await placeThenEnlarge(a, {});
    const b = await join('Ben');
    const base = await current(a);
    expect((await publish(a, base.rev, renamed(base.layout, 'kitchen', 'Cafe'))).status).toBe(200);
    expect(await publish(b, base.rev, renamed(base.layout, 'library', 'Books'))).toMatchObject({ status: 200, body: { rev: base.rev + 2 } });
    const now = (await current(b)).layout;
    expect(now.rooms.filter((r) => ['kitchen', 'library'].includes(r.id)).map((r) => r.name).sort()).toEqual(['Books', 'Cafe']);
    expect(copyIn(now)).toMatchObject({ v: 1 });
  });
});

describe('an office nobody could edit is not published', () => {
  it.each(['floor', 'floorart'] as const)('refuses an older version holding a copy whose item version is gone (%s)', async (kind) => {
    const a = await join('Ana');
    await placeThenEnlarge(a, {}, kind);
    const withCopy = await current(a);
    expect(keptVersions()).toHaveLength(1);
    const without = cloneLayout(withCopy.layout);
    without.objects = without.objects.filter((o) => o.id !== 's1');
    expect((await publish(a, withCopy.rev, without)).status).toBe(200);
    expect(keptVersions()).toEqual([]); // nothing in the office is pinned to it any more

    const older = (await api(server!.port, a, 'GET', `/api/layout?rev=${withCopy.rev}`)).body.layout as Layout;
    expect(copyIn(older)).toMatchObject({ v: 1 });
    expect(await publish(a, withCopy.rev + 1, older)).toMatchObject({ status: 400, body: { error: 'bad-layout', details: ['object-outside: s1'] } });

    await restart();
    const b = await join('Ben');
    const now = await current(b);
    expect(now.rev).toBe(withCopy.rev + 1);
    expect((await publish(b, now.rev, renamed(now.layout, 'kitchen', 'Cafe'))).status).toBe(200);
  });

  it('keeps the size of a copy that was sent with the version its item had at the time', async () => {
    const a = await join('Ana');
    await placeThenEnlarge(a, { v: 1 }); // expects the copy to be pinned when the item grows
    expect(keptVersions()).toHaveLength(1);
    const now = await current(a);
    expect(copyIn(now.layout)).toMatchObject({ x: 38, y: 10, v: 1 });
    expect((await publish(a, now.rev, renamed(now.layout, 'kitchen', 'Cafe'))).status).toBe(200);

    await restart();
    const b = await join('Ben');
    const after = await current(b);
    expect(after.rev).toBe(now.rev + 1);
    expect(copyIn(after.layout)).toMatchObject({ x: 38, y: 10, v: 1 });
    expect((await publish(b, after.rev, renamed(after.layout, 'library', 'Books'))).status).toBe(200);
    expect(setAside()).toEqual([]);
  });
});
