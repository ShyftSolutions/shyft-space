import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookingView, ClientMsg, ReservationsWelcome, ServerMsg } from '../../shared/protocol';
import { DEFAULT_APPS, HOUR } from '../../shared/reservations';
import { ANSWER_MS, ReservationClient, type ReserveOutcome } from '../../src/reservations/client';

type Result = Extract<ServerMsg, { t: 'reserveResult' }>;

const T0 = Date.UTC(2026, 11, 21, 10, 0);
const bk = (id: string, over: Partial<BookingView> = {}): BookingView => ({ id, app: 'vw_1', name: 'Sam', owner: 'm-sam', start: T0 + 2 * HOUR, hours: 2, ...over });
const welcome = (over: Partial<ReservationsWelcome> = {}): ReservationsWelcome => ({ apps: [...DEFAULT_APPS], bookings: [bk('a'), bk('b', { app: 'vw_2' })], me: 'Jordan', ...over });

interface Rig {
  c: ReservationClient;
  sent: ClientMsg[];
  changes: () => number;
  setNow(ms: number): void;
}

function rig(w: ReservationsWelcome | null = welcome()): Rig {
  let now = T0;
  const sent: ClientMsg[] = [];
  const c = new ReservationClient({ send: (m) => sent.push(m), now: () => now });
  let changes = 0;
  c.onChange = () => changes++;
  if (w) c.fromWelcome(w);
  return { c, sent, changes: () => changes, setNow: (ms) => (now = ms) };
}

const reqOf = (m: ClientMsg): number => {
  if (m.t !== 'reserve') throw new Error('not a reserve message');
  return m.req;
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('before and after the welcome', () => {
  it('knows nothing before the first welcome', () => {
    const { c } = rig(null);
    expect(c.enabled).toBe(false);
    expect(c.canBook).toBe(false);
    expect(c.bookings).toEqual([]);
    expect(c.apps).toEqual([]);
  });

  it('a welcome fills the apps, the list and who I am', () => {
    const { c, changes } = rig();
    expect(c.enabled).toBe(true);
    expect(c.apps.map((a) => a.id)).toEqual(DEFAULT_APPS.map((a) => a.id));
    expect(c.bookings.map((b) => b.id)).toEqual(['a', 'b']);
    expect(c.me).toBe('Jordan');
    expect(c.canBook).toBe(true);
    expect(c.readOnly).toBe(false);
    expect(changes()).toBe(1);
  });

  it('a welcome without the board means it is off', () => {
    const { c } = rig(null);
    c.fromWelcome(undefined);
    expect(c.enabled).toBe(false);
    expect(c.canBook).toBe(false);
  });

  it('a guest (me null) can look but not book', () => {
    const { c } = rig(welcome({ me: null }));
    expect(c.enabled).toBe(true);
    expect(c.bookings).toHaveLength(2);
    expect(c.canBook).toBe(false);
  });

  it('a read-only board shows the list and blocks booking', () => {
    const { c } = rig(welcome({ readOnly: true, bookings: [] }));
    expect(c.readOnly).toBe(true);
    expect(c.canBook).toBe(false);
  });

  it('a reconnect welcome replaces everything', () => {
    const { c } = rig();
    c.onBooking(bk('c'));
    c.fromWelcome(welcome({ bookings: [bk('z')], me: null, apps: [{ id: 'x', name: 'X' }] }));
    expect(c.bookings.map((b) => b.id)).toEqual(['z']);
    expect(c.me).toBeNull();
    expect(c.apps).toEqual([{ id: 'x', name: 'X' }]);
  });

  it('does not keep the welcome\'s own objects (a later change to them does not leak in)', () => {
    const w = welcome();
    const { c } = rig(w);
    w.bookings[0].name = 'Changed';
    expect(c.bookings[0].name).toBe('Sam');
  });
});

describe('deltas', () => {
  it('a booking is added and announced', () => {
    const { c, changes } = rig();
    const before = changes();
    c.onBooking(bk('c', { app: 'shredder' }));
    expect(c.bookings.map((b) => b.id)).toEqual(['a', 'b', 'c']);
    expect(changes()).toBe(before + 1);
  });

  it('the same booking twice is held once (the answer to my own book is also a delta)', () => {
    const { c } = rig();
    c.onBooking(bk('c'));
    c.onBooking(bk('c', { hours: 3 }));
    expect(c.bookings.filter((b) => b.id === 'c')).toEqual([bk('c', { hours: 3 })]);
  });

  it('cancelled or ended bookings are removed', () => {
    const { c, changes } = rig();
    const before = changes();
    c.onGone(['a']);
    expect(c.bookings.map((b) => b.id)).toEqual(['b']);
    expect(changes()).toBe(before + 1);
  });

  it('ids it never had change nothing and announce nothing', () => {
    const { c, changes } = rig();
    const before = changes();
    c.onGone(['nope']);
    expect(c.bookings).toHaveLength(2);
    expect(changes()).toBe(before);
  });

  it('deltas with the board off are ignored', () => {
    const { c } = rig(null);
    c.fromWelcome(undefined);
    c.onBooking(bk('c'));
    expect(c.bookings).toEqual([]);
  });
});

describe('the clock', () => {
  it('hides a booking the moment it ends, not before', () => {
    const { c, setNow } = rig(welcome({ bookings: [bk('a', { start: T0, hours: 2 })] }));
    setNow(T0 + 2 * HOUR - 1);
    expect(c.bookings.map((b) => b.id)).toEqual(['a']);
    setNow(T0 + 2 * HOUR);
    expect(c.bookings).toEqual([]);
  });
});

describe('book and cancel', () => {
  it('book sends one reserve message with its own request number', async () => {
    const { c, sent } = rig();
    void c.book('vw_3', T0 + 5 * HOUR, 2);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ t: 'reserve', op: 'book', app: 'vw_3', start: T0 + 5 * HOUR, hours: 2 });
    void c.book('vw_3', T0 + 8 * HOUR, 1);
    expect(reqOf(sent[1])).not.toBe(reqOf(sent[0]));
  });

  it('the result resolves the request it answers, not another', async () => {
    const { c, sent } = rig();
    const first = c.book('vw_3', T0 + 5 * HOUR, 2);
    const second = c.cancel('a');
    const r2: Result = { t: 'reserveResult', req: reqOf(sent[1]), ok: false, code: 'not-yours' };
    c.onResult(r2);
    expect(await second).toEqual({ ok: false, code: 'not-yours' });
    let settled = false;
    void first.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    c.onResult({ t: 'reserveResult', req: reqOf(sent[0]), ok: true, id: 'new-1' });
    expect(await first).toEqual({ ok: true, id: 'new-1' });
  });

  it('a refusal carries the booking in the way', async () => {
    const { c, sent } = rig();
    const p = c.book('vw_1', T0 + 2 * HOUR, 1);
    c.onResult({ t: 'reserveResult', req: reqOf(sent[0]), ok: false, code: 'conflict', conflict: bk('a') });
    expect(await p).toEqual({ ok: false, code: 'conflict', conflict: bk('a') });
  });

  it('cancel sends the booking id', () => {
    const { c, sent } = rig();
    void c.cancel('a');
    expect(sent[0]).toMatchObject({ t: 'reserve', op: 'cancel', id: 'a' });
  });

  it('gives up after 5 seconds with "no-answer"', async () => {
    const { c } = rig();
    const p = c.book('vw_3', T0 + 5 * HOUR, 2);
    vi.advanceTimersByTime(ANSWER_MS - 1);
    let out: ReserveOutcome | null = null;
    void p.then((o) => (out = o));
    await Promise.resolve();
    expect(out).toBeNull();
    vi.advanceTimersByTime(1);
    expect(await p).toEqual({ ok: false, code: 'no-answer' });
    expect(c.busy).toBe(false);
  });

  it('an answer after "no-answer" is ignored; the delta shows the booking', async () => {
    const { c, sent } = rig();
    const p = c.book('vw_3', T0 + 5 * HOUR, 2);
    vi.advanceTimersByTime(ANSWER_MS);
    expect(await p).toEqual({ ok: false, code: 'no-answer' });
    const changes = vi.fn();
    c.onChange = changes;
    c.onResult({ t: 'reserveResult', req: reqOf(sent[0]), ok: true, id: 'late' });
    expect(changes).not.toHaveBeenCalled();
    c.onBooking(bk('late', { app: 'vw_3', start: T0 + 5 * HOUR }));
    expect(c.bookings.some((b) => b.id === 'late')).toBe(true);
  });

  it('an answer in time stops its timer', async () => {
    const { c, sent } = rig();
    const p = c.book('vw_3', T0 + 5 * HOUR, 2);
    c.onResult({ t: 'reserveResult', req: reqOf(sent[0]), ok: true, id: 'n' });
    expect(await p).toEqual({ ok: true, id: 'n' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('waiting requests fail at once when the connection drops', async () => {
    const { c } = rig();
    const p = c.book('vw_3', T0 + 5 * HOUR, 2);
    c.onDisconnect();
    expect(await p).toEqual({ ok: false, code: 'offline' });
    expect(vi.getTimerCount()).toBe(0);
    expect(c.busy).toBe(false);
  });

  it('waiting requests fail at once when a new welcome arrives', async () => {
    const { c, sent } = rig();
    const p = c.cancel('a');
    c.fromWelcome(welcome());
    expect(await p).toEqual({ ok: false, code: 'offline' });
    // and the old request's late answer changes nothing
    c.onResult({ t: 'reserveResult', req: reqOf(sent[0]), ok: true, id: 'a' });
    expect(c.bookings.some((b) => b.id === 'a')).toBe(true);
  });

  it('request numbers never repeat while one waits', () => {
    const { c, sent } = rig();
    for (let i = 0; i < 20; i++) void c.cancel('a');
    expect(new Set(sent.map(reqOf)).size).toBe(20);
  });
});

describe('who may ask', () => {
  it('a guest is refused without asking the server', async () => {
    const { c, sent } = rig(welcome({ me: null }));
    expect(await c.book('vw_1', T0 + 5 * HOUR, 1)).toEqual({ ok: false, code: 'guest' });
    expect(await c.cancel('a')).toEqual({ ok: false, code: 'guest' });
    expect(sent).toEqual([]);
  });

  it('a read-only board is refused without asking the server', async () => {
    const { c, sent } = rig(welcome({ readOnly: true }));
    expect(await c.book('vw_1', T0 + 5 * HOUR, 1)).toEqual({ ok: false, code: 'read-only' });
    expect(sent).toEqual([]);
  });

  it('a board that is off is refused without asking the server', async () => {
    const { c, sent } = rig(null);
    c.fromWelcome(undefined);
    expect(await c.book('vw_1', T0 + 5 * HOUR, 1)).toEqual({ ok: false, code: 'off' });
    expect(sent).toEqual([]);
  });
});
