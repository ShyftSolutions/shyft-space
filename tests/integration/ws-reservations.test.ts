import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunningServer, ServerOptions } from '../../server/app';
import { HOUR } from '../../shared/reservations';
import type { BookingView, ClientMsg, ServerMsg } from '../../shared/protocol';
import { connectClient, handled, newMemberId, startTestServer, type TestClient } from './helpers';

// The reservation board over a real server: live for everyone, only the owner cancels, one winner per hour, guests view
// only, off means off, ended bookings go, a per-member limit, and nothing but the booking's own fields on the wire.
vi.setConfig({ testTimeout: 20_000 });

const T = Math.floor(Date.UTC(2027, 2, 1, 12) / HOUR) * HOUR; // a whole UTC hour
let clock = T + 10 * 60_000;

let server: RunningServer | undefined;
let dataDir = '';
let clients: TestClient[] = [];

afterEach(async () => {
  clients.forEach((c) => c.close());
  clients = [];
  await server?.close();
  server = undefined;
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
  dataDir = '';
  clock = T + 10 * 60_000;
});

async function boot(opts: Partial<ServerOptions> = {}) {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-reservations-'));
  server = await startTestServer({ dataDir, reservationsNow: () => clock, ...opts });
  return server;
}
/** `null` joins as a guest (no member id). */
async function join(name: string, memberId: string | null = newMemberId()) {
  const c = await connectClient(server!.port, name, memberId ? { memberId } : {});
  clients.push(c);
  return c;
}

let reqs = 1000;
const book = (c: TestClient, app: string, start: number, hours: number, req = reqs++) => {
  c.send({ t: 'reserve', op: 'book', app, start, hours, req });
  return req;
};
const cancel = (c: TestClient, id: string, req = reqs++) => {
  c.send({ t: 'reserve', op: 'cancel', id, req });
  return req;
};
const result = (c: TestClient, req: number) => c.next('reserveResult', (m) => m.req === req);
const welcomeOf = (c: TestClient) => c.all('welcome')[0];
const bookingKeys = ['app', 'hours', 'id', 'name', 'owner', 'start'];

describe('reservation board over the wire', () => {
  it('(a) a booking reaches everyone live under the first name, and the booker gets ok with its id', async () => {
    await boot();
    const ana = newMemberId();
    const A = await join('jesse.schulz@example.com', ana);
    const B = await join('Sam');
    expect(welcomeOf(A).reservations).toMatchObject({ me: 'Jesse', bookings: [] });
    expect(welcomeOf(A).reservations!.apps).toHaveLength(6);
    const req = book(A, 'vw_2', T + 2 * HOUR, 3);
    const seen = await B.next('reservation');
    expect(seen.booking).toMatchObject({ app: 'vw_2', name: 'Jesse', owner: ana, start: T + 2 * HOUR, hours: 3 });
    const res = await result(A, req);
    expect(res).toEqual({ t: 'reserveResult', req, ok: true, id: seen.booking.id });
    expect(A.all('reservation').map((m) => m.booking.id)).toEqual([seen.booking.id]); // sent before the result
    // A later joiner gets it in welcome.
    const C = await join('Cy');
    expect(welcomeOf(C).reservations!.bookings).toEqual([seen.booking]);
  });

  it('(b) only the owner cancels, by member id (the same first name is not enough); then it is gone for both', async () => {
    await boot();
    const A = await join('Jesse Schulz');
    const B = await join('Jesse Brown');
    const req = book(A, 'vw_1', T + HOUR, 2);
    const { id } = (await result(A, req)) as { id: string };
    await B.next('reservation');
    expect(await result(B, cancel(B, id))).toMatchObject({ ok: false, code: 'not-yours' });
    await handled(A);
    expect(A.all('reservationsGone')).toEqual([]);
    expect(B.all('reservationsGone')).toEqual([]);
    const done = cancel(A, id);
    expect((await A.next('reservationsGone')).ids).toEqual([id]);
    expect((await B.next('reservationsGone')).ids).toEqual([id]);
    expect(await result(A, done)).toMatchObject({ ok: true, id });
    expect(await result(A, cancel(A, id))).toMatchObject({ ok: false, code: 'gone' });
  });

  it('(c) an overnight block 20:00 + 12 h is one booking', async () => {
    await boot();
    const A = await join('Ana');
    const evening = T + 8 * HOUR; // 20:00 UTC
    const res = await result(A, book(A, 'shredder', evening, 12));
    expect(res.ok).toBe(true);
    const seen = A.all('reservation');
    expect(seen).toHaveLength(1);
    expect(seen[0].booking).toMatchObject({ start: evening, hours: 12 });
    // Its morning part is taken.
    expect(await result(A, book(A, 'shredder', evening + 11 * HOUR, 1))).toMatchObject({ ok: false, code: 'conflict' });
  });

  it('(d) two overlapping books sent at once: exactly one wins, the other is told who has it', async () => {
    await boot();
    const A = await join('Ana');
    const B = await join('Ben');
    const ra = book(A, 'vw_1', T + 3 * HOUR, 3);
    const rb = book(B, 'vw_1', T + 4 * HOUR, 3);
    const [a, b] = await Promise.all([result(A, ra), result(B, rb)]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    const [winner, loser] = a.ok ? [a, b] : [b, a];
    if (!winner.ok || loser.ok) throw new Error('unreachable');
    expect(loser.code).toBe('conflict');
    expect(loser.conflict?.id).toBe(winner.id);
    expect(Object.keys(loser.conflict!).sort()).toEqual(bookingKeys);
    await handled(A);
    await handled(B);
    expect(A.all('reservation')).toHaveLength(1);
    const C = await join('Cy');
    expect(welcomeOf(C).reservations!.bookings.map((x) => x.id)).toEqual([winner.id]);
  });

  it('(e) a guest sees the board with me: null and cannot book', async () => {
    await boot();
    const A = await join('Ana');
    await result(A, book(A, 'vw_3', T + HOUR, 1));
    const G = await join('Visitor', null);
    const w = welcomeOf(G).reservations!;
    expect(w.me).toBeNull();
    expect(w.bookings).toHaveLength(1);
    expect(await result(G, book(G, 'vw_3', T + 5 * HOUR, 1))).toMatchObject({ ok: false, code: 'guest' });
    expect(await result(G, cancel(G, w.bookings[0].id))).toMatchObject({ ok: false, code: 'guest' });
  });

  it('(f) RESERVATION_APPS=off: no board in welcome, every request answered off, no file', async () => {
    await boot({ reservationApps: null });
    const A = await join('Ana');
    expect(welcomeOf(A)).not.toHaveProperty('reservations');
    expect(await result(A, book(A, 'vw_1', T + HOUR, 1))).toMatchObject({ ok: false, code: 'off' });
    expect(fs.existsSync(path.join(dataDir, 'reservations.json'))).toBe(false);
  });

  it('a custom app list is what the board offers', async () => {
    await boot({ reservationApps: [{ id: 'a1', name: 'Alpha' }] });
    const A = await join('Ana');
    expect(welcomeOf(A).reservations!.apps).toEqual([{ id: 'a1', name: 'Alpha' }]);
    expect(await result(A, book(A, 'vw_1', T + HOUR, 1))).toMatchObject({ ok: false, code: 'app' });
    expect((await result(A, book(A, 'a1', T + HOUR, 1))).ok).toBe(true);
  });

  it('(g) once a booking has ended, the sweep tells everyone it is gone', async () => {
    await boot({ reservationsSweepMs: 50 });
    const A = await join('Ana');
    const B = await join('Ben');
    const short = (await result(A, book(A, 'vw_1', T, 1))) as { id: string };
    const long = (await result(A, book(A, 'vw_2', T, 3))) as { id: string };
    expect(await B.quiet('reservationsGone', 200)).toEqual([]);
    clock = T + HOUR;
    expect((await A.next('reservationsGone')).ids).toEqual([short.id]);
    expect((await B.next('reservationsGone')).ids).toEqual([short.id]);
    const C = await join('Cy');
    expect(welcomeOf(C).reservations!.bookings.map((x) => x.id)).toEqual([long.id]);
  });

  it('(h) the 31st request in a minute is refused with limit, also after a reconnect', async () => {
    await boot();
    const ana = newMemberId();
    const A = await join('Ana', ana);
    const sendBatch = async (c: TestClient, n: number) => {
      const ids = Array.from({ length: n }, () => book(c, 'nope', T + HOUR, 1));
      for (const r of ids) expect(await result(c, r)).toMatchObject({ code: 'app' });
    };
    await sendBatch(A, 15);
    await new Promise((r) => setTimeout(r, 1100)); // the general flood limit is per second and drops silently
    await sendBatch(A, 15);
    A.close();
    await A.closed;
    await new Promise((r) => setTimeout(r, 1100));
    const again = await join('Ana', ana);
    expect(await result(again, book(again, 'vw_1', T + HOUR, 1))).toMatchObject({ ok: false, code: 'limit' });
    // Someone else is not held back.
    const B = await join('Ben');
    expect((await result(B, book(B, 'vw_1', T + HOUR, 1))).ok).toBe(true);
  });

  it('(i) reservation frames hold only the booking fields: no email, no free text', async () => {
    await boot({ reservationsSweepMs: 50 });
    const A = await join('jesse.schulz@example.com');
    const B = await join('Sam Brown');
    const ok = (await result(A, book(A, 'vw_1', T, 1))) as { id: string };
    await result(B, book(B, 'vw_1', T, 1)); // conflict, with the view
    await result(B, cancel(B, ok.id)); // not yours
    const late = (await result(B, book(B, 'vw_2', T + HOUR, 1))) as { id: string };
    await result(B, cancel(B, late.id));
    clock = T + HOUR;
    await A.next('reservationsGone', (m) => m.ids.includes(ok.id));
    const C = await join('Cy');

    const checkBooking = (b: BookingView) => expect(Object.keys(b).sort()).toEqual(bookingKeys);
    const frames: ServerMsg[] = [A, B, C].flatMap((c) => [...c.log()]);
    let seen = 0;
    for (const m of frames) {
      if (m.t === 'welcome') {
        const r = m.reservations!;
        expect(Object.keys(r).sort()).toEqual(['apps', 'bookings', 'me']);
        r.apps.forEach((a) => expect(Object.keys(a).sort()).toEqual(['id', 'name']));
        r.bookings.forEach(checkBooking);
        seen++;
      } else if (m.t === 'reservation') {
        expect(Object.keys(m).sort()).toEqual(['booking', 't']);
        checkBooking(m.booking);
        seen++;
      } else if (m.t === 'reservationsGone') {
        expect(Object.keys(m).sort()).toEqual(['ids', 't']);
        seen++;
      } else if (m.t === 'reserveResult') {
        const allowed = m.ok ? ['id', 'ok', 'req', 't'] : m.conflict ? ['code', 'conflict', 'ok', 'req', 't'] : ['code', 'ok', 'req', 't'];
        expect(Object.keys(m).sort()).toEqual(allowed);
        if (!m.ok && m.conflict) checkBooking(m.conflict);
        seen++;
      } else continue;
      // A welcome also lists the people online, under their full names: only its board part is checked.
      expect(JSON.stringify(m.t === 'welcome' ? m.reservations : m)).not.toMatch(/example\.com|schulz|Brown/i);
    }
    expect(seen).toBeGreaterThan(10);
    // The file too.
    const file = fs.readFileSync(path.join(dataDir, 'reservations.json'), 'utf8');
    expect(file).not.toMatch(/example\.com|schulz/i);
  });

  it('(j) malformed requests are dropped or refused, and nothing is stored', async () => {
    await boot();
    const A = await join('Ana');
    const raw = (m: Record<string, unknown>) => A.send({ t: 'reserve', ...m } as unknown as ClientMsg);
    raw({ op: 'book', app: 'vw_1', start: String(T + HOUR), hours: 1, req: 1 });
    raw({ op: 'book', app: 'vw_1', start: T + HOUR, hours: '2', req: 2 });
    raw({ op: 'book', app: 'vw_1', start: NaN, hours: 1, req: 3 }); // NaN goes over the wire as null
    raw({ op: 'book', app: 'vw_1', start: T + HOUR, hours: 1, req: -1 });
    raw({ op: 'book', app: 'vw_1', start: T + HOUR, hours: 1, req: 2 ** 31 });
    raw({ op: 'book', app: 'x'.repeat(33), start: T + HOUR, hours: 1, req: 4 });
    raw({ op: 'cancel', id: 42, req: 5 });
    raw({ op: 'delete', id: 'x', req: 6 });
    raw({ op: 'book', app: 'vw_1', start: 1e300, hours: 1, req: 7 });
    expect(await result(A, book(A, 'vw_1', T + HOUR, 0))).toMatchObject({ ok: false, code: 'hours' });
    expect(await result(A, book(A, 'vw_1', T + HOUR, 25))).toMatchObject({ ok: false, code: 'hours' });
    expect(await result(A, book(A, 'vw_1', T + HOUR + 1, 1))).toMatchObject({ ok: false, code: 'past' });
    expect(await result(A, book(A, 'vw_1', T - HOUR, 1))).toMatchObject({ ok: false, code: 'past' });
    expect(await result(A, book(A, 'vw_1', T + 16 * 24 * HOUR, 1))).toMatchObject({ ok: false, code: 'horizon' });
    await handled(A);
    expect(A.all('reserveResult').map((m) => m.req).filter((r) => r <= 7)).toEqual([]);
    expect(A.all('reservation')).toEqual([]);
    expect(fs.existsSync(path.join(dataDir, 'reservations.json'))).toBe(false);
    const B = await join('Ben');
    expect(welcomeOf(B).reservations!.bookings).toEqual([]);
  });

  it('(k) with no board clock given it runs on the office clock, so a fake office date can book', async () => {
    const fake = Math.floor(Date.UTC(2031, 5, 2, 9) / HOUR) * HOUR + 10 * 60_000;
    await boot({ reservationsNow: undefined, clock: { startAt: fake } });
    const A = await join('Ana');
    const start = Math.floor(fake / HOUR) * HOUR + 2 * HOUR;
    const req = book(A, 'vw_1', start, 1);
    expect(await result(A, req)).toMatchObject({ req, ok: true });
  });
});
