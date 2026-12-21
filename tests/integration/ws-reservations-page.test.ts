import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunningServer, ServerOptions } from '../../server/app';
import { defaultLayout } from '../../shared/default-layout';
import { cloneLayout } from '../../shared/layout';
import { compileDefault, setWorld } from '../../shared/map';
import { HOUR } from '../../shared/reservations';
import type { ServerMsg } from '../../shared/protocol';
import {
  api,
  connectBoard,
  connectClient,
  handled,
  newMemberId,
  openBoard,
  startTestServer,
  type BoardClient,
  type TestClient,
} from './helpers';

// The board-only page (sign-in off): one board with the office, live both ways, the same rules, and nothing of the office
// on the page's connection. A board connection is never a person in the office: no People, no head count, no join or leave.
vi.setConfig({ testTimeout: 20_000 });

const T = Math.floor(Date.UTC(2027, 2, 1, 12) / HOUR) * HOUR; // a whole UTC hour
let clock = T + 10 * 60_000;

let server: RunningServer | undefined;
let dataDir = '';
let clients: TestClient[] = [];
let boards: BoardClient[] = [];

afterEach(async () => {
  clients.forEach((c) => c.close());
  boards.forEach((b) => b.close());
  clients = [];
  boards = [];
  await server?.close();
  server = undefined;
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
  dataDir = '';
  clock = T + 10 * 60_000;
  setWorld(compileDefault()); // a publish below compiles the world anew
  vi.restoreAllMocks();
});

async function boot(opts: Partial<ServerOptions> = {}) {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-reservations-page-'));
  server = await startTestServer({ dataDir, reservationsNow: () => clock, ...opts });
  return server;
}
/** `null` joins as a guest (no member id). */
async function join(name: string, memberId: string | null = newMemberId()) {
  const c = await connectClient(server!.port, name, memberId ? { memberId } : {});
  clients.push(c);
  return c;
}
async function board(hello: Record<string, unknown> = {}) {
  const b = await connectBoard(server!.port, hello);
  boards.push(b);
  return b;
}

let reqs = 5000;
type Sender = { send(msg: never): void };
const book = (c: Sender, app: string, start: number, hours: number, req = reqs++) => {
  c.send({ t: 'reserve', op: 'book', app, start, hours, req } as never);
  return req;
};
const cancel = (c: Sender, id: string, req = reqs++) => {
  c.send({ t: 'reserve', op: 'cancel', id, req } as never);
  return req;
};
const result = (c: TestClient | BoardClient, req: number) => c.next('reserveResult', (m) => m.req === req);
const ALLOWED = new Set<ServerMsg['t']>(['boardWelcome', 'reservation', 'reservationsGone', 'reserveResult']);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('the board page and the office share one board', () => {
  it('a booking on the page reaches the office, one in the office reaches the page, and a cancel on either side goes for both', async () => {
    await boot();
    const ana = newMemberId();
    const A = await join('Ana Lopez', ana);
    const ben = newMemberId();
    const B = await board({ memberId: ben, name: 'Ben Hart' });
    expect(B.welcome).toMatchObject({ memberId: ben, reservations: { me: 'Ben', bookings: [] } });

    const r1 = book(B, 'vw_1', T + HOUR, 2);
    const seen = await A.next('reservation');
    expect(seen.booking).toMatchObject({ app: 'vw_1', owner: ben, name: 'Ben', start: T + HOUR, hours: 2 });
    expect(await result(B, r1)).toEqual({ t: 'reserveResult', req: r1, ok: true, id: seen.booking.id });
    expect(B.all('reservation').map((m) => m.booking.id)).toEqual([seen.booking.id]);

    const r2 = book(A, 'vw_2', T + 3 * HOUR, 1);
    const other = await B.next('reservation', (m) => m.booking.app === 'vw_2');
    expect(other.booking).toMatchObject({ owner: ana, name: 'Ana' });
    await result(A, r2);

    expect((await result(B, cancel(B, seen.booking.id))).ok).toBe(true);
    expect((await A.next('reservationsGone')).ids).toEqual([seen.booking.id]);
    expect((await result(A, cancel(A, other.booking.id))).ok).toBe(true);
    expect((await B.next('reservationsGone', (m) => m.ids.includes(other.booking.id))).ids).toEqual([other.booking.id]);
  });

  it('a fresh page and a fresh office connection are given exactly the same bookings', async () => {
    await boot();
    const A = await join('Ana');
    await result(A, book(A, 'vw_1', T + HOUR, 2));
    const B = await board({ memberId: newMemberId(), name: 'Ben' });
    await result(B, book(B, 'vw_2', T + 2 * HOUR, 3));
    const page = await board({ memberId: newMemberId(), name: 'Cy' });
    const office = await join('Dee');
    const fromPage = page.welcome!.reservations!;
    const fromOffice = office.all('welcome')[0].reservations!;
    expect(fromPage.bookings).toHaveLength(2);
    expect(fromPage.bookings).toEqual(fromOffice.bookings);
    expect(fromPage.apps).toEqual(fromOffice.apps);
  });

  it('a page cannot cancel another member\'s booking: not yours, and it stays for everyone', async () => {
    await boot();
    const A = await join('Ana');
    const { id } = (await result(A, book(A, 'vw_1', T + HOUR, 1))) as { id: string };
    const B = await board({ memberId: newMemberId(), name: 'Mallory' });
    expect(await result(B, cancel(B, id))).toMatchObject({ ok: false, code: 'not-yours' });
    expect(await A.quiet('reservationsGone', 200)).toEqual([]);
    const later = await board({ memberId: newMemberId(), name: 'Cy' });
    expect(later.welcome!.reservations!.bookings.map((b) => b.id)).toEqual([id]);
  });

  it('boardWelcome.now is the board\'s clock', async () => {
    await boot();
    clock = T + 3 * HOUR + 17;
    const B = await board({ memberId: newMemberId(), name: 'Ben' });
    expect(B.welcome!.now).toBe(T + 3 * HOUR + 17);
  });
});

describe('a board connection is not a person in the office', () => {
  it('privacy: through a whole office scenario the page gets only board frames, and the office never sees the page', async () => {
    await boot({ reservationsSweepMs: 50, publishCooldownMs: 0, draftCooldownMs: 0 });
    const B = await board({ memberId: newMemberId(), name: 'Pagey' });
    const watcher = await join('Watcher Olsen');
    const watcherCountBefore = watcher.all('welcome')[0].players.length;

    // A booking that ends, for the sweep, and one that stays.
    const ended = (await result(B, book(B, 'vw_1', T, 1))) as { id: string };
    await result(B, book(B, 'vw_2', T + 2 * HOUR, 1));

    const olive = newMemberId();
    const pete = newMemberId();
    const O = await join('Olive Secretname', olive);
    const P = await join('Pete Hiddenname', pete);
    // Desk claim, status, pet, chat, a link forming, a share, a move, a publish.
    O.at(6.5, 12.5);
    O.send({ t: 'desk', op: 'claim', deskId: 'desk-5-13' });
    await O.next('office', (m) => m.desks.some((d) => d.id === 'desk-5-13' && d.owner?.memberId === olive));
    O.send({ t: 'status', kind: 'busy', text: 'secret status' });
    O.send({ t: 'pet', op: 'adopt', kind: 'cat', color: 1, name: 'Whiskers' });
    await P.next('petUpsert', (m) => m.pet.owner === olive);
    O.at(20.5, 21.5);
    P.at(21.5, 21.5);
    await O.untilLinks((l) => l.some((x) => x.peer === P.id));
    O.send({ t: 'chat', text: 'secret words', to: 'office' });
    await P.next('chat', (m) => m.text === 'secret words');
    O.send({ t: 'share', on: true, audio: false, w: 1920, h: 1080 });
    expect((await O.next('shareState')).on).toBe(true);
    O.send({ t: 'media', mic: true, cam: true });
    O.send({ t: 'rtc', to: P.id, data: { sdp: 'secret-sdp' } });
    await P.next('rtc');
    P.at(22.5, 21.5);
    expect((await api(server!.port, O, 'POST', '/api/publish', { baseRev: 1, layout: cloneLayout(defaultLayout()) })).status).toBe(200);
    await P.next('layout');
    // The sweep: the first booking ends.
    clock = T + HOUR;
    await B.next('reservationsGone', (m) => m.ids.includes(ended.id));
    O.close();
    await P.next('leave', (m) => m.id === O.id);
    await handled(P);
    await handled(watcher);
    await wait(150);

    const types = new Set(B.log().map((m) => m.t));
    for (const t of types) expect(ALLOWED.has(t), `board got ${t}`).toBe(true);
    const text = JSON.stringify(B.log());
    for (const secret of ['Olive', 'Secretname', 'Pete', 'Hiddenname', 'Watcher', olive, pete, 'secret', 'Whiskers', 'desk-5-13']) {
      expect(text.includes(secret), `board saw ${secret}`).toBe(false);
    }
    // Member ids and names appear only in bookings and in its own boardWelcome.
    for (const m of B.log()) {
      if (m.t === 'reservation') expect(Object.keys(m.booking).sort()).toEqual(['app', 'hours', 'id', 'name', 'owner', 'start']);
      if (m.t === 'reservationsGone') expect(Object.keys(m).sort()).toEqual(['ids', 't']);
    }

    // The office never sees the page: not in a welcome, no join or leave for it, head counts unchanged.
    expect(watcherCountBefore).toBe(0);
    const late = await join('Late');
    expect(late.all('welcome')[0].players.map((p) => p.name).sort()).toEqual(['Pete Hiddenname', 'Watcher Olsen']);
    await watcher.next('join', (m) => m.player.name === 'Late');
    const joins = watcher.all('join').map((m) => m.player.name);
    expect(joins).toEqual(['Olive Secretname', 'Pete Hiddenname', 'Late']);
    expect(watcher.all('leave')).toHaveLength(1);
  });

  it('opening and closing a page sends the office no join, leave or office update, and leaves no entry behind', async () => {
    await boot();
    const ana = newMemberId();
    const A = await join('Ana', ana);
    await handled(A);
    const before = A.log().length;
    const B = await board({ memberId: ana, name: 'Ana' }); // the same member, on a page as well
    expect(server!.boardStats().open).toBe(1);
    await handled(A);
    B.close();
    await B.closed;
    await wait(100);
    await handled(A);
    const since = A.log().slice(before).map((m) => m.t);
    expect(since.filter((t) => t === 'join' || t === 'leave' || t === 'office')).toEqual([]);
    expect(server!.boardStats().open).toBe(0);
    // The office socket is as it was: it still books and is answered.
    expect((await result(A, book(A, 'vw_1', T + HOUR, 1))).ok).toBe(true);
  });

  it('a later join on a board connection is ignored; a board hello on a joined connection is ignored', async () => {
    await boot();
    const A = await join('Ana');
    const B = await board({ memberId: newMemberId(), name: 'Ben' });
    B.send({ t: 'join', name: 'Sneaky', look: { shirt: '#111111', hair: '#111111', skin: '#8d5524' }, memberId: newMemberId() });
    await wait(200);
    expect(B.log().filter((m) => m.t === 'welcome')).toEqual([]);
    expect(A.all('join')).toEqual([]);
    const C = await join('Cy');
    expect(C.all('welcome')[0].players.map((p) => p.name)).toEqual(['Ana']);

    A.send({ t: 'board' });
    await handled(A);
    expect(A.all('boardWelcome')).toEqual([]);
    // Still a person in the office: chat reaches others.
    A.send({ t: 'chat', text: 'still me', to: 'office' });
    expect((await C.next('chat', (m) => m.text === 'still me')).name).toBe('Ana');
    // A second hello on a board connection is not answered again either.
    B.send({ t: 'board', memberId: newMemberId(), name: 'Other' });
    expect(await B.quiet('boardWelcome', 200)).toEqual([]);
  });

  it('a reserve before any hello is dropped; any message but reserve from a page is dropped silently', async () => {
    await boot();
    const A = await join('Ana');
    const bare = await openBoard(server!.port, null);
    boards.push(bare);
    const early = book(bare, 'vw_1', T + HOUR, 1);
    expect(await bare.quiet('reserveResult', 200)).toEqual([]);
    expect(await A.quiet('reservation', 50)).toEqual([]);
    bare.send({ t: 'board', memberId: newMemberId(), name: 'Bea' });
    await bare.next('boardWelcome');
    expect(bare.welcome!.reservations!.bookings).toEqual([]);
    expect(bare.all('reserveResult').some((m) => m.req === early)).toBe(false);

    const frames: Record<string, unknown>[] = [
      { t: 'state', x: 20.5, y: 21.5, a: 0, mode: '2d', moving: false },
      { t: 'chat', text: 'from the page', to: 'office' },
      { t: 'status', kind: 'busy' },
      { t: 'media', mic: true, cam: true },
      { t: 'rtc', to: A.id, data: { sdp: 'x' } },
      { t: 'ring', to: A.id },
      { t: 'wave', to: A.id },
      { t: 'desk', op: 'claim', deskId: 'desk-5-13' },
      { t: 'knock', areaId: '' },
      { t: 'pet', op: 'adopt', kind: 'cat', color: 1, name: 'Nope' },
      { t: 'share', on: true, audio: false, w: 10, h: 10 },
      { t: 'arena', op: 'start' },
      { t: 'jump' },
      { t: 'admin', op: 'building', enabled: false },
    ];
    for (const f of frames) bare.send(f);
    await wait(300);
    await handled(A);
    expect(bare.log().map((m) => m.t)).toEqual(['boardWelcome']);
    expect(A.all('chat')).toEqual([]);
    expect(A.all('rtc')).toEqual([]);
    expect(A.all('notify').filter((m) => m.kind !== 'error')).toEqual([]);
    // And it still books afterwards.
    expect((await result(bare, book(bare, 'vw_1', T + HOUR, 1))).ok).toBe(true);
  });

  it('there are still exactly five loops over every socket in the server (none sends board data)', () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname, '../../server/app.ts'), 'utf8');
    expect(src.match(/wss\.clients/g)).toHaveLength(5);
  });
});

describe('guests, off and limits on the page', () => {
  it('a page with no saved member id is a guest: it sees the board, books nothing', async () => {
    await boot();
    const A = await join('Ana');
    await result(A, book(A, 'vw_1', T + HOUR, 1));
    for (const hello of [{}, { memberId: 'not-a-uuid', name: 'Sam' }, { memberId: 42 }]) {
      const G = await board(hello);
      expect(G.welcome!.memberId).toBeNull();
      expect(G.welcome!.reservations!.me).toBeNull();
      expect(G.welcome!.reservations!.bookings).toHaveLength(1);
      expect(await result(G, book(G, 'vw_2', T + HOUR, 1))).toMatchObject({ ok: false, code: 'guest' });
    }
  });

  it('RESERVATION_APPS=off: the page is welcomed without a board, and every request is answered off', async () => {
    await boot({ reservationApps: null });
    const B = await board({ memberId: newMemberId(), name: 'Ben' });
    expect(B.welcome).toBeDefined();
    expect('reservations' in B.welcome!).toBe(false);
    expect(await result(B, book(B, 'vw_1', T + HOUR, 1))).toMatchObject({ ok: false, code: 'off' });
  });

  it('the 30 a minute limit is one per member across an office connection and a page', async () => {
    await boot();
    const ana = newMemberId();
    const A = await join('Ana', ana);
    const B = await board({ memberId: ana, name: 'Ana' });
    const sendBatch = async (c: TestClient | BoardClient, n: number) => {
      const ids = Array.from({ length: n }, () => book(c, 'nope', T + HOUR, 1));
      for (const r of ids) expect(await result(c, r)).toMatchObject({ code: 'app' });
    };
    await sendBatch(A, 15);
    await sendBatch(B, 15);
    expect(await result(B, book(B, 'vw_1', T + HOUR, 1))).toMatchObject({ ok: false, code: 'limit' });
    expect(await result(A, book(A, 'vw_1', T + HOUR, 1))).toMatchObject({ ok: false, code: 'limit' });
    // Someone else's page is not held back.
    const C = await board({ memberId: newMemberId(), name: 'Cy' });
    expect((await result(C, book(C, 'vw_1', T + HOUR, 1))).ok).toBe(true);
  });

  it('a page sending too fast in one second has the extra frames dropped, and the office is not affected', async () => {
    await boot();
    const A = await join('Ana');
    const B = await board({ memberId: newMemberId(), name: 'Ben' });
    const ids = Array.from({ length: 25 }, () => book(B, 'nope', T + HOUR, 1));
    await wait(300);
    const answered = B.all('reserveResult').filter((m) => ids.includes(m.req)).length;
    expect(answered).toBeLessThan(25);
    expect(answered).toBeGreaterThan(0);
    expect((await result(A, book(A, 'vw_1', T + HOUR, 1))).ok).toBe(true);
  });
});
