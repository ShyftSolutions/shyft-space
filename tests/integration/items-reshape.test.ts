import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RunningServer } from '../../server/app';
import { setStudioItems } from '../../shared/catalog';
import { defaultLayout } from '../../shared/default-layout';
import { cloneLayout } from '../../shared/layout';
import { compileDefault, isBlocking, setWorld } from '../../shared/map';
import { itemDef, openSpots } from '../unit/fixtures/items';
import { api, connectClient, newMemberId, startTestServer, type TestClient } from './helpers';

// Changing a placed item's shape must reshape the server's office at once, not at the next publish (code QA Q20).

let server: RunningServer | undefined;
let dataDir: string;
let clients: TestClient[] = [];

beforeEach(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-reshape-'));
  server = await startTestServer({ dataDir, publishCooldownMs: 0, draftCooldownMs: 0, itemSavesPerMinute: 100 });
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

describe('changing an item that is placed in the office', () => {
  it('makes its tiles free or solid on the server straight away, and moves anyone now inside it', async () => {
    const a = await connectClient(server!.port, 'Ana', { memberId: newMemberId() });
    clients.push(a);
    const crate = itemDef('floor', { name: 'Crate', footprint: [1, 1], blocks: true });
    const id = (await api(server!.port, a, 'POST', '/api/items', { def: crate })).body.item.id as string;
    const base = cloneLayout(defaultLayout());
    const [[x, y]] = openSpots(base, 1);
    base.objects.push({ id: 'crate-1', kind: `item:${id}`, x, y, rot: 0 });
    const pub = await api(server!.port, a, 'POST', '/api/publish', { baseRev: 1, layout: base });
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
    expect(isBlocking(x, y)).toBe(true);

    const open = await api(server!.port, a, 'POST', '/api/items', { id, def: { ...crate, blocks: false } });
    expect(open).toMatchObject({ status: 200, body: { pinned: 0 } });
    expect(isBlocking(x, y)).toBe(false); // solidAfterItemNoLongerBlocks
    expect(((await api(server!.port, a, 'GET', '/api/layout')).body as { rev: number }).rev).toBe(pub.body.rev); // no publish

    a.at(x + 0.5, y + 0.5); // stand where the crate is
    await new Promise((r) => setTimeout(r, 100));
    const solid = await api(server!.port, a, 'POST', '/api/items', { id, def: crate });
    expect(solid).toMatchObject({ status: 200, body: { pinned: 0 } });
    expect(isBlocking(x, y)).toBe(true);
    const moved = await a.next('teleport', (m) => m.reason === 'layout');
    expect(isBlocking(Math.floor(moved.x), Math.floor(moved.y))).toBe(false);
  });
});
