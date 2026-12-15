import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RunningServer } from '../../server/app';
import { areaAt, isBlocking } from '../../shared/map';
import { connectClient, startTestServer, type TestClient } from './helpers';

// Someone who walks into a full meeting room answers every person there and sends each a dozen network candidates in the
// first second. All of it must reach them, or those calls never start; the size limit still stops a flood.

const SETTLE = 500;

let server: RunningServer;
let clients: TestClient[] = [];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const join = async (name: string, x: number, y: number) => {
  const c = await connectClient(server.port, name);
  c.at(x, y);
  clients.push(c);
  return c;
};

/** Centres of the open tiles inside Meeting Room B (no wall, no furniture). */
const roomTiles = () => {
  const tiles: { x: number; y: number }[] = [];
  for (let y = 0; y < 12; y++) {
    for (let x = 24; x < 42; x++) {
      if (!isBlocking(x, y) && areaAt(x + 0.5, y + 0.5)?.id === 'meet-b') tiles.push({ x: x + 0.5, y: y + 0.5 });
    }
  }
  return tiles;
};

const fromJoiner = (c: TestClient, joiner: TestClient) => c.all('rtc').filter((m) => m.from === joiner.id);

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  server = await startTestServer();
});
afterEach(() => {
  clients.forEach((c) => c.close());
  clients = [];
});
afterAll(async () => {
  vi.restoreAllMocks();
  await server.close();
});

describe('call setup in a big meeting', () => {
  it('someone who joins 40 people in a meeting room reaches every one of them', async () => {
    const tiles = roomTiles();
    expect(tiles.length).toBeGreaterThanOrEqual(41);
    const people: TestClient[] = [];
    for (let i = 0; i < 40; i++) people.push(await join(`P${i}`, tiles[i].x, tiles[i].y));
    const joiner = await join('Joiner', tiles[40].x, tiles[40].y);
    await joiner.untilLinks((l) => people.every((p) => l.some((x) => x.peer === p.id)), 10_000);

    const sdp = 'v=0 '.repeat(1500); // about 6,000 characters, like a real answer
    const candidate = 'candidate:1 1 udp 2122260223 192.168.1.20 54321 typ host generation 0 ufrag abcd network-id 1 network-cost 10 '.padEnd(150, 'x');
    for (const p of people) {
      joiner.send({ t: 'rtc', to: p.id, data: { description: { type: 'answer', sdp } } });
      for (let k = 0; k < 12; k++) joiner.send({ t: 'rtc', to: p.id, data: { candidate: { candidate, sdpMid: '0', sdpMLineIndex: 0 } } });
    }
    await wait(SETTLE);

    const counts = people.map((p) => {
      const got = fromJoiner(p, joiner);
      return { description: got.filter((m) => (m.data as any).description).length, candidate: got.filter((m) => (m.data as any).candidate).length };
    });
    const short = counts.filter((c) => c.description !== 1 || c.candidate !== 12).length;
    expect(short, `people missing call setup: ${short} of 40`).toBe(0);
  }, 20_000);

  it('still stops more than a megabyte of call setup a second', async () => {
    const tiles = roomTiles();
    const a = await join('BigA', tiles[0].x, tiles[0].y);
    const others: TestClient[] = [];
    for (let i = 1; i <= 6; i++) others.push(await join(`Big${i}`, tiles[i].x, tiles[i].y));
    await a.untilLinks((l) => others.every((o) => l.some((x) => x.peer === o.id)), 5000);
    // Under the 48 KB a message may be; 30 of them are about 1.2 MB. Spread over six people, five each, so every pair stays
    // under its own 256 KB a second and only the per-connection megabyte stops them.
    const sdp = 'x'.repeat(40_000);
    for (let i = 0; i < 30; i++) a.send({ t: 'rtc', to: others[i % others.length].id, data: { sdp: `${i}${sdp}` } });
    await wait(SETTLE);
    const got = others.reduce((n, o) => n + fromJoiner(o, a).length, 0);
    expect(got).toBeLessThan(30);
    expect(got).toBeGreaterThanOrEqual(20);
  });
});
