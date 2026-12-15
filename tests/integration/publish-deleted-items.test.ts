import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RunningServer } from '../../server/app';
import { setStudioItems } from '../../shared/catalog';
import { defaultLayout } from '../../shared/default-layout';
import { cloneLayout, type Layout, type PlacedObject } from '../../shared/layout';
import { compileDefault, setWorld } from '../../shared/map';
import { itemDef, openSpots, part } from '../unit/fixtures/items';
import { api, connectClient, newMemberId, startTestServer, type TestClient } from './helpers';

// Someone deletes a studio item while another builder still has it in the copy they are editing: that builder can save and
// publish, and the deleted item's copies are left out. (The same for uploaded objects: objects-upload.test.ts.)

let server: RunningServer | undefined;
let dataDir: string;
let clients: TestClient[] = [];
let ana: TestClient;
let bo: TestClient;

const join = async (name: string) => {
  const c = await connectClient(server!.port, name, { memberId: newMemberId() });
  clients.push(c);
  return c;
};

beforeEach(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-deleted-'));
  server = await startTestServer({ dataDir, publishCooldownMs: 0, draftCooldownMs: 0, itemSavesPerMinute: 100 });
  ana = await join('Ana');
  bo = await join('Bo');
});
afterEach(async () => {
  clients.forEach((c) => c.close());
  clients = [];
  await server?.close();
  server = undefined;
  setStudioItems([]);
  setWorld(compileDefault());
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const crate = itemDef('floor', { name: 'Crate', footprint: [1, 1], blocks: true });
const bench = itemDef('floor', { name: 'Bench', group: 'desks', footprint: [1, 1], parts: [part({ w: 1, d: 1, h: 0.4 })] });
const lamp = itemDef('deskitem', { name: 'Lamp' });

const office = async () => (await api(server!.port, bo, 'GET', '/api/layout')).body as { rev: number; layout: Layout };
const make = async (def: unknown) => `item:${(await api(server!.port, ana, 'POST', '/api/items', { def })).body.item.id as string}`;
const publish = (who: TestClient, baseRev: number, layout: Layout) => api(server!.port, who, 'POST', '/api/publish', { baseRev, layout });
const saveDraft = (who: TestClient, baseRev: number, layout: Layout) => api(server!.port, who, 'PUT', '/api/draft', { baseRev, layout });
const remove = async (kind: string) => expect((await api(server!.port, ana, 'DELETE', `/api/items/${kind.slice('item:'.length)}?confirm=1`)).status).toBe(200);
const object = (l: Layout, id: string) => l.objects.find((o) => o.id === id);
const put = (l: Layout, ...objects: PlacedObject[]) => l.objects.push(...objects);
const ok = (r: { status: number; body: unknown }) => expect(r.status, JSON.stringify(r.body)).toBe(200);

describe('a layout that still holds a deleted studio item', () => {
  it('saves and publishes with the builder’s own change and without the item', async () => {
    const kind = await make(crate);
    const base = cloneLayout(defaultLayout());
    const [p, q] = openSpots(base, 2);
    put(base, { id: 'crate-1', kind, x: p[0], y: p[1], rot: 0 });
    ok(await publish(ana, 1, base));

    const { rev, layout: mine } = await office(); // Bo opens the builder: his copy holds the crate
    put(mine, { id: 'plant-bo', kind: 'plant', x: q[0], y: q[1], rot: 0 });
    object(mine, 'crate-1')!.rot = 1; // and he turned the crate, which must not become a clash with its removal
    await remove(kind);

    ok(await saveDraft(bo, rev, mine));
    const draft = (await api(server!.port, bo, 'GET', '/api/draft')).body.layout as Layout;
    expect(object(draft, 'plant-bo')).toBeDefined();
    expect(object(draft, 'crate-1')).toBeUndefined();

    ok(await publish(bo, rev, mine));
    const now = (await office()).layout;
    expect(object(now, 'plant-bo')).toMatchObject({ x: q[0], y: q[1] });
    expect(now.objects.some((o) => o.kind === kind)).toBe(false);
  });

  it('does so too when the builder placed the item and it was never published', async () => {
    const kind = await make(crate);
    const { rev, layout: mine } = await office();
    const [p, q] = openSpots(mine, 2);
    put(mine, { id: 'crate-bo', kind, x: p[0], y: p[1], rot: 0 }, { id: 'plant-bo', kind: 'plant', x: q[0], y: q[1], rot: 0 });
    await remove(kind);
    expect((await office()).rev).toBe(rev); // nothing was placed, so nothing was published

    ok(await saveDraft(bo, rev, mine));
    ok(await publish(bo, rev, mine));
    const now = (await office()).layout;
    expect(object(now, 'plant-bo')).toBeDefined();
    expect(object(now, 'crate-bo')).toBeUndefined();
  });

  it('takes what stood on the item out with it, as deleting it from the office does', async () => {
    const benchKind = await make(bench);
    const lampKind = await make(lamp);
    const base = cloneLayout(defaultLayout());
    const [p, q] = openSpots(base, 2);
    put(base,
      { id: 'bench-1', kind: benchKind, x: p[0], y: p[1], rot: 0 },
      { id: 'lamp-1', kind: lampKind, x: 0, y: 0, rot: 0, on: 'bench-1', at: [0, 0] });
    ok(await publish(ana, 1, base));
    const { rev, layout: mine } = await office();
    object(mine, 'lamp-1')!.at = [0.5, 0.5]; // Bo moved the lamp, stood another beside it, and made a change elsewhere
    put(mine,
      { id: 'lamp-bo', kind: lampKind, x: 0, y: 0, rot: 0, on: 'bench-1', at: [0, 0] },
      { id: 'plant-bo', kind: 'plant', x: q[0], y: q[1], rot: 0 });

    await remove(benchKind);
    expect(object((await office()).layout, 'lamp-1')).toBeUndefined(); // deleted from the office directly
    ok(await saveDraft(bo, rev, mine));
    ok(await publish(bo, rev, mine));
    const now = (await office()).layout;
    expect(now.objects.filter((o) => /^(bench|lamp)-/.test(o.id))).toEqual([]);
    expect(object(now, 'plant-bo')).toBeDefined();
  });

  it('keeps a thing that the other builder had moved off the item before deleting it', async () => {
    const benchKind = await make(bench);
    const lampKind = await make(lamp);
    const base = cloneLayout(defaultLayout());
    const [p, q] = openSpots(base, 2);
    put(base,
      { id: 'bench-1', kind: benchKind, x: p[0], y: p[1], rot: 0 },
      { id: 'lamp-1', kind: lampKind, x: 0, y: 0, rot: 0, on: 'bench-1', at: [0, 0] });
    ok(await publish(ana, 1, base));
    const { rev, layout: mine } = await office();
    put(mine, { id: 'plant-bo', kind: 'plant', x: q[0], y: q[1], rot: 0 });

    const desk = base.objects.find((o) => o.kind === 'desk')!;
    const moved = cloneLayout(base);
    Object.assign(object(moved, 'lamp-1')!, { on: desk.id, at: [0, 0] });
    ok(await publish(ana, rev, moved));
    await remove(benchKind);

    ok(await publish(bo, rev, mine));
    const now = (await office()).layout;
    expect(object(now, 'lamp-1')).toMatchObject({ on: desk.id });
    expect(object(now, 'plant-bo')).toBeDefined();
  });
});

describe('a layout that is wrong in another way', () => {
  const at = { x: 3, y: 3, rot: 0 };
  it.each([
    ['an unknown built-in kind', { id: 'a', kind: 'sofa-bed', ...at }, 'unknown-kind: sofa-bed'],
    ['an unknown ready-made item', { id: 'a', kind: 'item:rm-nope', ...at }, 'unknown-kind: item:rm-nope'],
    ['an item kind that no item can have', { id: 'a', kind: 'item:No Such', ...at }, 'unknown-kind: item:No Such'],
    ['a deleted item with a bad id', { id: 'A B', kind: 'item:gone-0000', ...at }, 'bad-object-id: A B'],
    ['a deleted item with a bad place', { id: 'a', kind: 'item:gone-0000', x: 1.5, y: 3, rot: 0 }, 'bad-object: a'],
  ])('is still refused: %s', async (_what, bad, code) => {
    const { rev, layout } = await office();
    const broken = { ...layout, objects: [...layout.objects, bad] } as Layout;
    for (const r of [await publish(bo, rev, broken), await saveDraft(bo, rev, broken)]) {
      expect(r).toMatchObject({ status: 400, body: { error: 'bad-layout', details: [code] } });
    }
  });
});
