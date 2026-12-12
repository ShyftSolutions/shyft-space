import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startServer, type RunningServer } from '../../server/app';
import { STATE_VERSION } from '../../server/store';
import { setStudioItems } from '../../shared/catalog';
import { defaultLayout } from '../../shared/default-layout';
import { NO_WALL, cloneLayout, type Layout } from '../../shared/layout';
import { compileDefault, setWorld } from '../../shared/map';
import { compileWorld } from '../../shared/world';
import { itemDef, openSpots, part } from '../unit/fixtures/items';
import { api, connectClient, newMemberId, startTestServer, type TestClient } from './helpers';

// A save that fails, or a file from a newer build, must never leave the office half-updated or replaced.

let server: RunningServer | undefined;
let clients: TestClient[] = [];
const dirs: string[] = [];
const tempDir = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-safe-'));
  dirs.push(d);
  return d;
};

afterEach(async () => {
  clients.forEach((c) => c.close());
  clients = [];
  await server?.close();
  server = undefined;
  vi.restoreAllMocks();
  setStudioItems([]);
  setWorld(compileDefault());
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** Starts a server on `dataDir`; a refusal to start comes back as a rejection, whether thrown at once or later. */
const start = (dataDir: string) => Promise.resolve().then(() => startServer({ port: 0, dataDir, tickMs: 50 }));

describe('a file from a newer build', () => {
  it('stops the server starting when the office file is newer, and leaves the file as it is', async () => {
    const dataDir = tempDir();
    const file = path.join(dataDir, 'layout.json');
    const newer = JSON.stringify({ format: 2, rev: 3, current: { rev: 3 } });
    fs.writeFileSync(file, newer);
    await expect(start(dataDir)).rejects.toThrow(/layout\.json/);
    expect(fs.readFileSync(file, 'utf8')).toBe(newer);
    expect(fs.readdirSync(dataDir).filter((n) => n.startsWith('layout.json'))).toEqual(['layout.json']);
  });

  it('stops the server starting when the state file is newer, and leaves every desk claim in it', async () => {
    const dataDir = tempDir();
    const file = path.join(dataDir, 'office-state.json');
    const newer = JSON.stringify({ version: STATE_VERSION + 1, deskClaims: { 'desk-1': 'a1b2c3d4-0000-4000-8000-000000000001' } });
    fs.writeFileSync(file, newer);
    await expect(start(dataDir)).rejects.toThrow(/office-state\.json/);
    expect(fs.readFileSync(file, 'utf8')).toBe(newer);
    expect(fs.readdirSync(dataDir).filter((n) => n.startsWith('office-state.json'))).toEqual(['office-state.json']);
  });
});

const shelf = (w: number) => itemDef('floor', { name: 'Shelf', group: 'shelves', footprint: [w, 1], parts: [part({ w, d: 1, h: 0.9 })] });

/** An open tile with a wall right beside it on the east, so a wider thing cannot grow there. */
function hemmed(l: Layout): [number, number] {
  const w = compileWorld(l);
  for (let y = 1; y < l.h - 1; y++) {
    for (let x = 1; x < l.w - 2; x++) {
      const free = (tx: number, ty: number) => !w.block[ty * l.w + tx] && w.grid[ty][tx] === l.floor[ty * l.w + tx];
      if (free(x, y) && l.walls[y * l.w + x + 1] !== NO_WALL && (x !== l.spawn.x || y !== l.spawn.y)) return [x, y];
    }
  }
  throw new Error('no hemmed-in tile');
}

describe('changing a placed item when the pinned publish cannot be saved', () => {
  it('undoes the item change, tells everyone again and returns an error', async () => {
    const dataDir = tempDir();
    server = await startTestServer({ dataDir, publishCooldownMs: 0, draftCooldownMs: 0, itemSavesPerMinute: 100 });
    const a = await connectClient(server.port, 'Ana', { memberId: newMemberId() });
    clients.push(a);
    const id = (await api(server.port, a, 'POST', '/api/items', { def: shelf(1) })).body.item.id as string;
    const base = cloneLayout(defaultLayout());
    const [p1] = openSpots(base, 1);
    const h = hemmed(base);
    base.objects.push({ id: 's1', kind: `item:${id}`, x: p1[0], y: p1[1], rot: 0 }, { id: 's3', kind: `item:${id}`, x: h[0], y: h[1], rot: 0 });
    const pub = await api(server.port, a, 'POST', '/api/publish', { baseRev: 1, layout: base });
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
    const itemFile = path.join(dataDir, 'items', `${id}.json`);
    const itemBefore = fs.readFileSync(itemFile, 'utf8');
    const layoutBefore = fs.readFileSync(path.join(dataDir, 'layout.json'), 'utf8');

    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const real = fs.renameSync;
    vi.spyOn(fs, 'renameSync').mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (String(to).endsWith('layout.json')) throw new Error('ENOSPC');
      return real(from, to);
    }) as typeof fs.renameSync);
    const seen = a.all('items').length;
    const edit = await api(server.port, a, 'POST', '/api/items', { id, def: shelf(2) });
    expect(edit.status).toBe(500);
    vi.mocked(fs.renameSync).mockRestore();

    // Memory, the item file and the kept older-version file are as before; the office is unchanged.
    const listed = (await api(server.port, a, 'GET', '/api/items')).body as { items: { id: string; version: number }[]; older: unknown[] };
    expect(listed.items.find((i) => i.id === id)?.version).toBe(1);
    expect(listed.older).toEqual([]);
    expect(fs.readFileSync(itemFile, 'utf8')).toBe(itemBefore);
    expect(fs.existsSync(path.join(dataDir, 'items', `${id}@1.json`))).toBe(false);
    expect(fs.readFileSync(path.join(dataDir, 'layout.json'), 'utf8')).toBe(layoutBefore);
    expect(((await api(server.port, a, 'GET', '/api/layout')).body as { rev: number }).rev).toBe(pub.body.rev);
    // Everyone was told about the change and then about the undo.
    await a.next('items', (m) => m.items.find((i) => i.id === `item:${id}`)?.version === 1 && a.all('items').length >= seen + 2);
  });
});

describe('a restart after the office was changed in the builder', () => {
  it('keeps the desk claim, room allow-list and pod mode of desks, rooms and pods the built-in office does not have', async () => {
    const dataDir = tempDir();
    const memberId = newMemberId();
    server = await start(dataDir);
    const a = await connectClient(server.port, 'Ana', { memberId });
    clients.push(a);
    const lay = cloneLayout(defaultLayout());
    const desk = lay.objects.find((o) => o.id === 'desk-5-13')!;
    desk.id = 'desk-qa-1';
    for (const o of lay.objects) if (o.on === 'desk-5-13') o.on = 'desk-qa-1';
    const roomId = (lay.rooms[0].id = 'room-qa');
    const podId = (lay.pods[0].id = 'pod-qa');
    const pub = await api(server.port, a, 'POST', '/api/publish', { baseRev: 1, layout: lay });
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
    a.send({ t: 'desk', op: 'claim', deskId: 'desk-qa-1' });
    await a.next('office', (m) => m.desks.some((d) => d.id === 'desk-qa-1' && d.owner?.memberId === memberId));
    a.close();
    clients = [];
    await server.close();
    server = undefined;
    // The builder's allow-list and pod mode, as the office saves them.
    const file = path.join(dataDir, 'office-state.json');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, JSON.stringify({ ...saved, areaAllowed: { [roomId]: [memberId] }, podModes: { [podId]: 'cubicle' } }));

    // Another office starting in this process puts the built-in office back in memory, as a real restart does.
    const other = await start(tempDir());
    await other.close();

    server = await start(dataDir);
    const b = await connectClient(server.port, 'Ana', { memberId });
    clients.push(b);
    const welcome = b.all('welcome')[0] as unknown as { office: { desks: { id: string; owner: { memberId: string } }[]; pods: { id: string; mode: string }[] } };
    expect(welcome.office.desks.find((d) => d.id === 'desk-qa-1')?.owner.memberId).toBe(memberId);
    expect(welcome.office.pods.find((p) => p.id === podId)?.mode).toBe('cubicle');
    expect(b.all('notify').filter((n) => n.kind === 'deskRemoved')).toEqual([]);
    // Any change saves the state again: give the desk up and take it back.
    b.send({ t: 'desk', op: 'unclaim' });
    await b.next('office', (m) => !m.desks.some((d) => d.id === 'desk-qa-1'));
    b.send({ t: 'desk', op: 'claim', deskId: 'desk-qa-1' });
    await b.next('office', (m) => m.desks.some((d) => d.id === 'desk-qa-1' && d.owner?.memberId === memberId));
    await server.close();
    server = undefined;
    const after = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(after.deskClaims['desk-qa-1']?.memberId).toBe(memberId);
    expect(after.areaAllowed[roomId]).toEqual([memberId]);
    expect(after.podModes[podId]).toBe('cubicle');
  });
});
