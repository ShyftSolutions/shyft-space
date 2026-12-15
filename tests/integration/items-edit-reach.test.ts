import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RunningServer } from '../../server/app';
import { currentCatalog, setStudioItems } from '../../shared/catalog';
import { defaultLayout } from '../../shared/default-layout';
import { cloneLayout, type Layout } from '../../shared/layout';
import { checkLayout } from '../../shared/layout-check';
import { compileDefault, isBlocking, setWorld } from '../../shared/map';
import { itemDef, openSpots, withItems } from '../unit/fixtures/items';
import { api, connectClient, newMemberId, startTestServer, type TestClient } from './helpers';

// Editing a placed item must not wall off the spawn point or a room: nobody could publish until that copy was found.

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
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-reach-'));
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

/** The tile inside Meeting Room A's door: one solid thing there closes the room. */
const DOOR: [number, number] = [6, 8];
const mat = itemDef('floor', { name: 'Mat', footprint: [1, 1], blocks: false });
const crate = itemDef('floor', { name: 'Crate', footprint: [1, 1], blocks: true });

const office = async () => (await api(server!.port, bo, 'GET', '/api/layout')).body as { rev: number; layout: Layout };
/** Publishes the default office with one copy of `def` (`c0`, `c1`, …) on each tile, and returns the item's id. */
const place = async (def: unknown, tiles: [number, number][]) => {
  const id = (await api(server!.port, ana, 'POST', '/api/items', { def })).body.item.id as string;
  const base = cloneLayout(defaultLayout());
  tiles.forEach(([x, y], i) => base.objects.push({ id: `c${i}`, kind: `item:${id}`, x, y, rot: 0 }));
  const r = await api(server!.port, ana, 'POST', '/api/publish', { baseRev: 1, layout: base });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return id;
};
const change = (id: string, def: unknown) => api(server!.port, ana, 'POST', '/api/items', { id, def });
/** Bo opens the office as it is now and publishes it with one more plant. */
const boCanPublish = async () => {
  const { rev, layout } = await office();
  expect(checkLayout(layout, currentCatalog())).toEqual([]);
  const [x, y] = openSpots(layout, 3)[2];
  layout.objects.push({ id: 'plant-bo', kind: 'plant', x, y, rot: 0 });
  const r = await api(server!.port, bo, 'POST', '/api/publish', { baseRev: rev, layout });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
};
const pins = async () => (await office()).layout.objects.filter((o) => /^c\d$/.test(o.id)).map((o) => o.v);

describe('an item edit that would wall something off', () => {
  it('keeps the copy on the spawn point walk-over when the item starts to block walking', async () => {
    const { x, y } = defaultLayout().spawn;
    const [free] = openSpots(defaultLayout(), 1);
    const id = await place(mat, [[x, y], free]);
    expect(await change(id, { ...mat, blocks: true })).toMatchObject({ status: 200, body: { pinned: 1 } });
    expect(await pins()).toEqual([1, undefined]);
    expect(isBlocking(x, y)).toBe(false);
    expect(isBlocking(...free)).toBe(true); // the other copy does no harm and takes the new look
    await boCanPublish();
  });

  it('keeps a copy in a room’s only way in walk-over when the item starts to block walking', async () => {
    const [free] = openSpots(defaultLayout(), 1);
    const id = await place(mat, [DOOR, free]);
    expect(await change(id, { ...mat, blocks: true })).toMatchObject({ status: 200, body: { pinned: 1 } });
    expect(await pins()).toEqual([1, undefined]);
    expect(isBlocking(...DOOR)).toBe(false);
    expect(isBlocking(...free)).toBe(true);
    await boCanPublish();
  });

  it('keeps a copy beside a room’s only way in small when the item grows', async () => {
    const [free] = openSpots(defaultLayout(), 1);
    const id = await place(crate, [[DOOR[0] - 1, DOOR[1]], free]);
    expect(await change(id, { ...crate, footprint: [2, 1] })).toMatchObject({ status: 200, body: { pinned: 1 } });
    expect(await pins()).toEqual([1, undefined]);
    expect(isBlocking(...DOOR)).toBe(false);
    expect(isBlocking(free[0] + 1, free[1])).toBe(true);
    await boCanPublish();
  });
});

describe('the tile these tests stand on', () => {
  it('is the one that closes Meeting Room A', () => {
    const l = cloneLayout(defaultLayout());
    l.objects.push({ id: 'c', kind: 'item:crate', x: DOOR[0], y: DOOR[1], rot: 0 });
    const restore = withItems([{ id: 'crate', def: crate }]);
    expect(checkLayout(l, currentCatalog()).map((p) => p.message)).toEqual(["Meeting Room A can't be reached from the spawn point."]);
    restore();
  });
});
