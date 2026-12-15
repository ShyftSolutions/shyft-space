import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RunningServer } from '../../server/app';
import { setStudioItems } from '../../shared/catalog';
import { compileDefault, setWorld } from '../../shared/map';
import { itemDef, part } from '../unit/fixtures/items';
import { api, connectClient, newMemberId, startTestServer, type TestClient } from './helpers';

// GET /api/items tells each caller, per current item, whether they made it (`mine`). The maker's member id never leaves
// the server, and the server still refuses changes from anyone else.
let server: RunningServer | undefined;
let dataDir: string;
let clients: TestClient[] = [];
const join = async (name: string, extra = {}) => {
  const c = await connectClient(server!.port, name, extra);
  clients.push(c);
  return c;
};
const def = (name = 'Stool') => itemDef('floor', { name, parts: [part()] });
const save = (c: TestClient, body: unknown) => api(server!.port, c, 'POST', '/api/items', body);
const list = async (c: TestClient) => {
  const r = await api(server!.port, c, 'GET', '/api/items');
  expect(r.status).toBe(200);
  return r.body as { items: { id: string; mine?: boolean }[]; older: Record<string, unknown>[] };
};
const mineOf = async (c: TestClient, id: string) => (await list(c)).items.find((i) => i.id === id)?.mine;
const start = () => startTestServer({ dataDir, adminToken: 'letmein', publishCooldownMs: 0, draftCooldownMs: 0, studioDraftCooldownMs: 0 });

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-items-mine-'));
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

describe('GET /api/items says which items the caller made', () => {
  it('tells the maker, nobody else, and leaks no member id', async () => {
    server = await start();
    const anaId = newMemberId();
    const benId = newMemberId();
    const adaId = newMemberId();
    const ana = await join('Ana', { memberId: anaId });
    const ben = await join('Ben', { memberId: benId });
    const ada = await join('Ada', { memberId: adaId, admin: 'letmein' });
    const guest = await join('Guest');
    const stool = (await save(ana, { def: def('Stool') })).body.item.id as string;
    const lamp = (await save(ada, { def: def('Lamp') })).body.item.id as string;

    expect(await mineOf(ana, stool)).toBe(true);
    expect(await mineOf(ben, stool)).toBe(false);
    expect(await mineOf(ada, stool)).toBe(false);
    expect(await mineOf(ada, lamp)).toBe(true);
    expect(await mineOf(ana, lamp)).toBe(false);
    expect(await mineOf(ben, lamp)).toBe(false);
    const g = await list(guest);
    expect(g.items).toHaveLength(2);
    for (const i of g.items) expect(i.mine).toBe(false);

    // An admin's change keeps the maker: still Ana's.
    expect((await save(ada, { id: stool, def: def('Admin stool') })).status).toBe(200);
    expect(await mineOf(ana, stool)).toBe(true);
    expect(await mineOf(ada, stool)).toBe(false);

    for (const c of [ana, ben, ada, guest]) {
      const body = await list(c);
      const text = JSON.stringify(body);
      expect(text).not.toContain('owner');
      for (const id of [anaId, benId, adaId]) expect(text).not.toContain(id);
      for (const o of body.older) expect(o).not.toHaveProperty('mine');
    }
  });

  it('marks an item file without a maker as nobody\'s', async () => {
    const dir = path.join(dataDir, 'items');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'old-stool-ab12.json'), JSON.stringify({ id: 'old-stool-ab12', def: def('Old stool'), by: { name: 'Ana' }, version: 1, at: 1 }));
    server = await start();
    const ana = await join('Ana', { memberId: newMemberId() });
    const ada = await join('Ada', { memberId: newMemberId(), admin: 'letmein' });
    expect(await mineOf(ana, 'old-stool-ab12')).toBe(false);
    expect(await mineOf(ada, 'old-stool-ab12')).toBe(false);
  });

  it('still refuses a change or delete from someone who did not make it', async () => {
    server = await start();
    const ana = await join('Ana', { memberId: newMemberId() });
    const ben = await join('Ben', { memberId: newMemberId() });
    const id = (await save(ana, { def: def() })).body.item.id as string;
    expect(await save(ben, { id, def: def('Ben stool') })).toMatchObject({ status: 403, body: { error: 'not-yours' } });
    expect(await api(server!.port, ben, 'DELETE', `/api/items/${id}?confirm=1`)).toMatchObject({ status: 403, body: { error: 'not-yours' } });
    expect(await mineOf(ben, id)).toBe(false);
  });
});
