import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunningServer } from '../../server/app';
import { HOUR } from '../../shared/reservations';
import { connectClient, newMemberId, startTestServer, type TestClient } from './helpers';

// Bookings survive a restart and a hard stop; ended ones are gone after it; a damaged file never stops the office; a file
// from a newer build is left as it is and the board is read-only.
vi.setConfig({ testTimeout: 20_000 });

const T = Math.floor(Date.UTC(2027, 2, 1, 12) / HOUR) * HOUR;
let clock = T + 10 * 60_000;
let servers: RunningServer[] = [];
let clients: TestClient[] = [];
let dataDir = '';

afterEach(async () => {
  clients.forEach((c) => c.close());
  clients = [];
  await Promise.all(servers.map((s) => s.close()));
  servers = [];
  fs.rmSync(dataDir, { recursive: true, force: true });
  clock = T + 10 * 60_000;
  vi.restoreAllMocks();
});

const file = () => path.join(dataDir, 'reservations.json');
async function boot() {
  const s = await startTestServer({ dataDir, reservationsNow: () => clock });
  servers.push(s);
  return s;
}
async function join(s: RunningServer, name: string, memberId = newMemberId()) {
  const c = await connectClient(s.port, name, { memberId });
  clients.push(c);
  return c;
}
let reqs = 1;
async function book(c: TestClient, app: string, start: number, hours: number) {
  const req = reqs++;
  c.send({ t: 'reserve', op: 'book', app, start, hours, req });
  const res = await c.next('reserveResult', (m) => m.req === req);
  if (!res.ok) throw new Error(`refused: ${res.code}`);
  return res.id;
}
const onDisk = () => (JSON.parse(fs.readFileSync(file(), 'utf8')) as { bookings: { id: string }[] }).bookings.map((b) => b.id);

describe('reservations across a restart', () => {
  it('keeps what is still to come and drops what ended while it was down, from the file too', async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-res-restart-'));
    const first = await boot();
    const A = await join(first, 'Ana');
    const soon = await book(A, 'vw_1', T, 1); // ends at T + 1 h
    const tomorrow = await book(A, 'vw_2', T + 24 * HOUR, 2);
    expect(onDisk().sort()).toEqual([soon, tomorrow].sort());
    clients.forEach((c) => c.close());
    clients = [];
    await first.close();
    servers = [];

    clock = T + 2 * HOUR;
    const second = await boot();
    const B = await join(second, 'Ben');
    expect(B.all('welcome')[0].reservations!.bookings.map((b) => b.id)).toEqual([tomorrow]);
    expect(onDisk()).toEqual([tomorrow]);
  });

  it('starts with an empty board when the file is damaged, and keeps the damaged one aside', async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-res-restart-'));
    fs.writeFileSync(file(), '{"v":1,"bookings":[{"id":');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = await boot();
    const A = await join(s, 'Ana');
    expect(A.all('welcome')[0].reservations).toMatchObject({ bookings: [] });
    expect(fs.readdirSync(dataDir).filter((n) => /^reservations\.unreadable-\d+\.json$/.test(n))).toHaveLength(1);
    // And it still books.
    expect(await book(A, 'vw_1', T + HOUR, 1)).toBeTruthy();
  });

  it('leaves a file from a newer version untouched and says the board is read-only', async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-res-restart-'));
    const text = JSON.stringify({ v: 2, bookings: [{ id: 'x', app: 'vw_1', name: 'Ana', owner: newMemberId(), start: T, hours: 1 }] });
    fs.writeFileSync(file(), text);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = await boot();
    const A = await join(s, 'Ana');
    expect(A.all('welcome')[0].reservations).toMatchObject({ bookings: [], readOnly: true });
    A.send({ t: 'reserve', op: 'book', app: 'vw_1', start: T + HOUR, hours: 1, req: 99 });
    expect(await A.next('reserveResult', (m) => m.req === 99)).toMatchObject({ ok: false, code: 'read-only' });
    await s.close();
    servers = [];
    expect(fs.readFileSync(file(), 'utf8')).toBe(text);
  });

  it('a booking answered ok is already on disk: a second server on the same folder, the first never stopped, has it', async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-res-restart-'));
    const first = await boot();
    const A = await join(first, 'Ana');
    const id = await book(A, 'shredder', T + 3 * HOUR, 4);
    expect(onDisk()).toEqual([id]); // read the moment the answer arrived
    const second = await boot();
    const B = await join(second, 'Ben');
    expect(B.all('welcome')[0].reservations!.bookings).toMatchObject([{ id, app: 'shredder', start: T + 3 * HOUR, hours: 4, name: 'Ana' }]);
  });
});
