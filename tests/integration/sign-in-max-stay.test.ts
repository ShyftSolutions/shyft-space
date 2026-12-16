// The longest stay: with sign-in on, a page signed in more than a day ago is asked to sign in again (close 4401) at
// the first sweep when its person is not in a call. A call is never cut; the close comes after it ends.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { MAX_STAY_MS } from '../../server/sign-in';
import type { Link, ServerMsg } from '../../shared/protocol';
import { startTestServer } from './helpers';
import { signInAs, startSignedInOffice, type SignedInOffice } from './sign-in-helpers';

let office: SignedInOffice | undefined;
const sockets: WebSocket[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  sockets.splice(0).forEach((ws) => ws.terminate());
  await office?.close();
  office = undefined;
});

const SWEEP_MS = 40;
const Y = 19.5; // open lobby floor
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const look = { shirt: '#e04f5f', hair: '#2b1d14', skin: '#f1c27d' };

/** A signed-in page: joins, stands at (x, Y), and remembers its links and how it closed. */
async function page(port: number, cookie: string, x: number) {
  const ws = new WebSocket(`ws://localhost:${port}/ws`, { headers: { cookie } });
  sockets.push(ws);
  let links: Link[] = [];
  let id = '';
  let closedWith: number | undefined;
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw)) as ServerMsg;
    if (m.t === 'welcome') id = m.id;
    if (m.t === 'links') links = m.links;
  });
  ws.on('close', (code) => {
    closedWith = code;
  });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  ws.send(JSON.stringify({ t: 'join', name: 'x', look }));
  for (let i = 0; i < 200 && !id; i++) await wait(5);
  const at = (nx: number) => ws.send(JSON.stringify({ t: 'state', x: nx, y: Y, a: 0, mode: '2d', moving: false }));
  at(x);
  return {
    get id() {
      return id;
    },
    links: () => links,
    closedWith: () => closedWith,
    at,
  };
}

async function until(pred: () => boolean, ms = 2000) {
  for (let left = ms; left > 0 && !pred(); left -= 10) await wait(10);
  return pred();
}

describe('the longest stay', () => {
  it('is one day', () => {
    expect(MAX_STAY_MS).toBe(24 * 60 * 60 * 1000);
  });

  it('asks a page alone past one day to sign in again (4401), and leaves one under a day alone', async () => {
    let clock = Date.now();
    office = await startSignedInOffice({ now: () => clock, sweepMs: SWEEP_MS });
    const alex = await page(office.port, await signInAs(office.port, 'alex'), 15.5);
    clock += 1000;
    const sam = await page(office.port, await signInAs(office.port, 'sam'), 22.5); // seven tiles away: no call

    clock += MAX_STAY_MS - 500; // Alex is past a day, Sam half a second short of it
    expect(await until(() => alex.closedWith() !== undefined)).toBe(true);
    expect(alex.closedWith()).toBe(4401);
    await wait(SWEEP_MS * 4);
    expect(sam.closedWith()).toBeUndefined();
  });

  it('never cuts a call: a page in a call past one day closes after the call ends', async () => {
    let clock = Date.now();
    office = await startSignedInOffice({ now: () => clock, sweepMs: SWEEP_MS });
    const alex = await page(office.port, await signInAs(office.port, 'alex'), 15.5);
    const sam = await page(office.port, await signInAs(office.port, 'sam'), 17.5);
    expect(await until(() => alex.links().some((l) => l.peer === sam.id))).toBe(true);

    clock += MAX_STAY_MS + 1000;
    await wait(SWEEP_MS * 5);
    expect(alex.closedWith()).toBeUndefined();
    expect(sam.closedWith()).toBeUndefined();

    sam.at(22.5); // the call ends
    expect(await until(() => alex.closedWith() !== undefined && sam.closedWith() !== undefined)).toBe(true);
    expect([alex.closedWith(), sam.closedWith()]).toEqual([4401, 4401]);
  });

  it('stops honouring a sign-in older than a day for pictures and /api, even with a socket open', async () => {
    let clock = Date.now();
    office = await startSignedInOffice({ now: () => clock, sweepMs: 60_000 });
    const cookie = await signInAs(office.port, 'alex');
    await page(office.port, cookie, 15.5);
    const sprite = () => fetch(`http://localhost:${office!.port}/sprites/nope.png`, { headers: { cookie } }).then((r) => r.status);
    clock += 20 * 60 * 60 * 1000;
    expect(await sprite()).toBe(404); // past 12 h, under a day, socket open: still served
    clock += 5 * 60 * 60 * 1000;
    expect(await sprite()).toBe(401);
  });

  it('runs no sweep with sign-in off', async () => {
    const spy = vi.spyOn(globalThis, 'setInterval');
    const server = await startTestServer();
    const off = spy.mock.calls.length;
    await server.close();
    spy.mockClear();
    office = await startSignedInOffice({ sweepMs: 12_345 });
    expect(spy.mock.calls.some((c) => c[1] === 12_345)).toBe(true);
    expect(off).toBe(spy.mock.calls.length - 1);
  });
});
