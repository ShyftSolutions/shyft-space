// Sign-in off is today: with no sign-in setting (SIGN_IN unset, empty or off) the server behaves exactly as it did
// before sign-in existed. Written against the server before any sign-in code was wired in, and kept unchanged since,
// except for the two cases that start as todo and describe the one new answer (/api/me) and the library never loading.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { RunningServer } from '../../server/app';
import { setCustomObjects } from '../../shared/catalog';
import { compileDefault, setWorld } from '../../shared/map';
import { connectClient, newMemberId, startTestServer, type TestClient } from './helpers';
import { dataDirWithObject } from './sign-in-helpers';

const DESK = 'desk-5-13';
const SEAT = { x: 6.5, y: 12.5 };

let server: RunningServer | undefined;
let clients: TestClient[] = [];
afterEach(async () => {
  clients.forEach((c) => c.close());
  clients = [];
  await server?.close();
  server = undefined;
});

const join = async (name: string, extra: Record<string, unknown> = {}) => {
  const c = await connectClient(server!.port, name, extra);
  clients.push(c);
  return c;
};

const answer = async (p: string, init?: RequestInit) => {
  const res = await fetch(`http://localhost:${server!.port}${p}`, { redirect: 'manual', ...init });
  return { status: res.status, body: await res.text(), location: res.headers.get('location'), cookie: res.headers.get('set-cookie') };
};

function listing(dir: string, prefix = ''): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? [`${prefix}${e.name}/`, ...listing(path.join(dir, e.name), `${prefix}${e.name}/`)] : [`${prefix}${e.name}`]))
    .sort();
}

describe('sign-in off is today', () => {
  it('welcomes with today\'s fields and shows people with today\'s fields', async () => {
    server = await startTestServer();
    const a = await join('Ana', { memberId: newMemberId() });
    const welcome = a.all('welcome')[0];
    expect(Object.keys(welcome).sort()).toEqual([
      'canBuild', 'companions', 'deskLooks', 'helper', 'ice', 'id', 'isAdmin', 'items', 'layoutRev', 'now', 'objects', 'office',
      'players', 'reservations', 'season', 'session', 'sprites', 't', 'tzOffsetMin',
    ]);
    const b = await join('Bo', { memberId: newMemberId() });
    const ana = b.all('welcome')[0].players.find((p) => p.id === a.id)!;
    expect(Object.keys(ana).sort()).toEqual(['a', 'avatar', 'cam', 'id', 'look', 'memberId', 'mic', 'mode', 'moving', 'name', 'status', 'x', 'y']);
  });

  it('keeps the member id a page sends (lower-cased), gives a guest id without one, and names an empty name Guest', async () => {
    server = await startTestServer();
    const id = newMemberId();
    const a = await join('Ana', { memberId: id.toUpperCase() });
    const b = await join('', {});
    const seenByA = await a.next('join', (m) => m.player.id === b.id);
    expect(seenByA.player.memberId).toMatch(/^eph-\d+$/);
    expect(seenByA.player.name).toBe('Guest');
    const anaSeenByB = b.all('welcome')[0].players.find((p) => p.id === a.id)!;
    expect(anaSeenByB.memberId).toBe(id.toLowerCase());
    expect(anaSeenByB.name).toBe('Ana');
  });

  it('answers /api/character for the id in X-Shyft-Member, with no cookie', async () => {
    server = await startTestServer();
    const id = newMemberId();
    const look = { shirt: '#e04f5f', hair: '#111111', skin: '#8d5524' };
    await join('Ana', { memberId: id, look, avatar: { kind: 'built-in', look } });
    const res = await fetch(`http://localhost:${server.port}/api/character`, { headers: { 'X-Shyft-Member': id } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ avatar: { kind: 'built-in', look } });
  });

  it('answers the sign-in paths exactly as any unknown page, and pictures as before', async () => {
    server = await startTestServer();
    const unknown = await answer('/no-such-page');
    for (const [p, init] of [
      ['/auth/start', undefined],
      ['/auth/callback?code=x&state=y', undefined],
      ['/auth/sign-out', { method: 'POST' }],
    ] as const) {
      const got = await answer(p, init);
      expect(got, p).toEqual(unknown);
    }
    expect(unknown.cookie).toBeNull();
    expect((await answer('/sprites/no-such-sheet.png')).status).toBe(404);
    expect((await answer('/objects/no-such-object.png')).status).toBe(404);
  });

  it('lets anyone, and any cache, keep a custom object picture for a year', async () => {
    server = await startTestServer({ dataDir: dataDirWithObject() });
    try {
      const res = await fetch(`http://localhost:${server.port}/objects/crate.png`);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    } finally {
      setCustomObjects([]);
      setWorld(compileDefault());
    }
  });

  it('accepts a socket with no cookie', async () => {
    server = await startTestServer();
    const ws = new WebSocket(`ws://localhost:${server.port}/ws`);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    ws.close();
  });

  it('saves the same files as before', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-off-'));
    server = await startTestServer({ dataDir });
    const id = newMemberId();
    const a = await join('Ana', { memberId: id });
    a.at(SEAT.x, SEAT.y);
    a.send({ t: 'desk', op: 'claim', deskId: DESK });
    await a.next('office', (m) => m.desks.some((d) => d.id === DESK && d.owner?.memberId === id));
    a.close();
    clients = [];
    await server.close();
    server = undefined;
    expect(listing(dataDir)).toEqual(['layout.json', 'office-state.json', 'pointing/']);
    expect(fs.readFileSync(path.join(dataDir, 'office-state.json'), 'utf8')).toContain(id);
  });

  it('answers /api/me with {"signIn":"off"}', async () => {
    server = await startTestServer();
    const res = await fetch(`http://localhost:${server.port}/api/me`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('{"signIn":"off"}');
  });

  it('never loads the sign-in library', async () => {
    let loaded = 0;
    server = await startTestServer({
      signInLoader: () => {
        loaded++;
        throw new Error('the sign-in module must not load with sign-in off');
      },
    });
    await join('Ana', { memberId: newMemberId() });
    expect(loaded).toBe(0);
  });
});
