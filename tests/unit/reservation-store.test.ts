import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReservationBoard, ReservationStore, RESERVATIONS_FILE, bookingFirstName } from '../../server/reservations';
import { DEFAULT_APPS, HOUR, type Booking } from '../../shared/reservations';

// A whole UTC hour, a little past it.
const T = 1_800_000_000_000 - (1_800_000_000_000 % HOUR);
const NOW = T + 10 * 60_000;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ANA = uuid(1);
const BEN = uuid(2);

function booking(n: number, extra: Partial<Booking> = {}): Booking {
  return { id: `b${n}`, app: 'vw_1', name: 'Ana', owner: ANA, start: T + n * HOUR, hours: 1, ...extra };
}

let dir: string;
const file = (name = RESERVATIONS_FILE) => path.join(dir, name);
const writeFile = (body: unknown) => fs.writeFileSync(file(), typeof body === 'string' ? body : JSON.stringify(body));
const readFile = () => JSON.parse(fs.readFileSync(file(), 'utf8')) as { v: number; bookings: Booking[] };
const asideFiles = () => fs.readdirSync(dir).filter((n) => /^reservations\.unreadable-\d+\.json$/.test(n));

function board(now = NOW) {
  const { store, bookings } = ReservationStore.load(dir, now);
  return { store, board: new ReservationBoard({ apps: DEFAULT_APPS, store, bookings, now: () => now }) };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reservation-store-'));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.chmodSync(dir, 0o700);
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('ReservationStore.load', () => {
  it('starts empty with no file, and writes nothing until a change', () => {
    const { store, bookings } = ReservationStore.load(dir, NOW);
    expect(bookings).toEqual([]);
    expect(store.readOnly).toBe(false);
    expect(fs.existsSync(file())).toBe(false);
  });

  it('round trip: a booking made is on disk at once, in the v1 shape, and comes back on the next load', () => {
    const { board: b } = board();
    const made = b.book(ANA, 'Ana Lopez', { app: 'vw_2', start: T + HOUR, hours: 3 });
    expect(made.ok).toBe(true);
    const disk = readFile();
    expect(disk.v).toBe(1);
    expect(disk.bookings).toHaveLength(1);
    expect(Object.keys(disk.bookings[0]).sort()).toEqual(['app', 'hours', 'id', 'name', 'owner', 'start']);
    expect(disk.bookings[0]).toMatchObject({ app: 'vw_2', name: 'Ana', owner: ANA, start: T + HOUR, hours: 3 });
    const again = ReservationStore.load(dir, NOW);
    expect(again.bookings).toEqual(disk.bookings);
  });

  it('removes a leftover .tmp file', () => {
    fs.writeFileSync(file(`${RESERVATIONS_FILE}.tmp`), '{"v":1,"book');
    writeFile({ v: 1, bookings: [booking(1)] });
    const { bookings } = ReservationStore.load(dir, NOW);
    expect(bookings).toHaveLength(1);
    expect(fs.existsSync(file(`${RESERVATIONS_FILE}.tmp`))).toBe(false);
  });

  it.each([
    ['unparseable', '{"v":1,"bookings":['],
    ['not an object', '[1,2,3]'],
    ['bookings not a list', { v: 1, bookings: 'none' }],
    ['no version', { bookings: [] }],
    ['version zero', { v: 0, bookings: [] }],
    ['version not whole', { v: 1.5, bookings: [] }],
  ])('a damaged file (%s) is moved aside, the board starts empty, nothing throws', (_why, body) => {
    writeFile(body);
    const { store, bookings } = ReservationStore.load(dir, NOW);
    expect(bookings).toEqual([]);
    expect(store.readOnly).toBe(false);
    expect(fs.existsSync(file())).toBe(false);
    expect(asideFiles()).toEqual([`reservations.unreadable-${NOW}.json`]);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it('skips one bad entry and keeps the rest', () => {
    const good = booking(1);
    const bad = [
      { ...booking(2), hours: 0 },
      { ...booking(3), hours: 25 },
      { ...booking(4), start: T + 4 * HOUR + 1 },
      { ...booking(5), owner: 'eph-3' },
      { ...booking(6), id: 'x'.repeat(41) },
      { ...booking(7), app: 'a'.repeat(33) },
      { ...booking(8), name: 42 },
      { ...booking(9), id: 'b"9' },
      { ...booking(10), id: 'b 10' },
      { ...booking(11), id: '' },
      'not a booking',
    ];
    writeFile({ v: 1, bookings: [good, ...bad] });
    const { bookings } = ReservationStore.load(dir, NOW);
    expect(bookings).toEqual([good]);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it('re-clamps a hand-edited name and drops fields it does not know', () => {
    writeFile({ v: 1, bookings: [{ ...booking(1), name: `  ${'N'.repeat(60)}\u0007 `, note: 'secret plans' }] });
    const [b] = ReservationStore.load(dir, NOW).bookings;
    expect(b.name).toBe('N'.repeat(24));
    expect(b).not.toHaveProperty('note');
  });

  it('skips an entry repeating a kept id, and a hand-made overlap on the same app (the first is kept)', () => {
    const first = booking(1, { hours: 3 });
    writeFile({
      v: 1,
      bookings: [
        first,
        booking(5, { id: 'b1' }), // same id
        booking(2, { id: 'b9', owner: BEN, name: 'Ben' }), // inside the first block on vw_1
        booking(2, { id: 'b10', app: 'vw_2' }), // another app: fine
      ],
    });
    const { bookings } = ReservationStore.load(dir, NOW);
    expect(bookings.map((b) => b.id)).toEqual(['b1', 'b10']);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it('drops ended bookings at load and rewrites the file (an end exactly now has ended)', () => {
    const ended = booking(-2, { hours: 1 }); // ended an hour before T
    const endsNow = booking(-1, { id: 'b-now', hours: 1 }); // ends at T
    const running = booking(0, { id: 'b-run', hours: 2 });
    writeFile({ v: 1, bookings: [ended, endsNow, running] });
    const { bookings } = ReservationStore.load(dir, T);
    expect(bookings.map((b) => b.id)).toEqual(['b-run']);
    expect(readFile().bookings.map((b) => b.id)).toEqual(['b-run']);
  });

  it('leaves a file from a newer version byte for byte, even after a refused book, and is read-only', () => {
    const text = JSON.stringify({ v: 2, bookings: [booking(1)], rooms: ['future'] });
    writeFile(text);
    const { store, board: b } = board();
    expect(store.readOnly).toBe(true);
    expect(b.views()).toEqual([]);
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(b.book(ANA, 'Ana', { app: 'vw_1', start: T + 5 * HOUR, hours: 1 })).toEqual({ ok: false, code: 'read-only' });
    expect(b.cancel(ANA, 'b1')).toEqual({ ok: false, code: 'read-only' });
    expect(b.sweep()).toEqual([]);
    store.close();
    expect(fs.readFileSync(file(), 'utf8')).toBe(text);
    expect(asideFiles()).toEqual([]);
  });

  it('keeps ids of letters, digits, - and _ up to 40 characters', () => {
    const kept = [booking(1, { id: 'Ab-9_z' }), booking(2, { id: 'x'.repeat(40) }), booking(3, { id: '6f1c2a4e-0b7d-4c1e-9a2b-3c4d5e6f7a8b' })];
    writeFile({ v: 1, bookings: kept });
    expect(ReservationStore.load(dir, NOW).bookings).toEqual(kept);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('leaves a file it cannot read untouched (not a missing one), warns once, and is read-only', () => {
    const text = JSON.stringify({ v: 1, bookings: [booking(1)] });
    writeFile(text);
    fs.chmodSync(file(), 0o000);
    try {
      fs.readFileSync(file());
      return; // running as a user who reads anything: nothing to prove here
    } catch {
      // the case under test
    }
    const { store, board: b } = board();
    expect(store.readOnly).toBe(true);
    expect(b.views()).toEqual([]);
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(b.book(ANA, 'Ana', { app: 'vw_1', start: T + 5 * HOUR, hours: 1 })).toEqual({ ok: false, code: 'read-only' });
    store.close();
    fs.chmodSync(file(), 0o600);
    expect(fs.readFileSync(file(), 'utf8')).toBe(text);
    expect(asideFiles()).toEqual([]);
    expect(store.writes).toBe(0);
  });

  it('keeps a booking in memory when the file cannot be written, and does not throw', () => {
    const { store, board: b } = board();
    fs.chmodSync(dir, 0o500);
    const made = b.book(ANA, 'Ana', { app: 'vw_1', start: T + HOUR, hours: 1 });
    expect(made.ok).toBe(true);
    expect(b.views()).toHaveLength(1);
    expect(console.error).toHaveBeenCalled();
    expect(fs.existsSync(file())).toBe(false);
    // Once the folder takes writes again, closing writes what waited.
    fs.chmodSync(dir, 0o700);
    store.close();
    expect(readFile().bookings).toHaveLength(1);
  });
});

describe('ReservationBoard', () => {
  it('books under the first name, refuses a conflict with the winner, and saves each change', () => {
    const { store, board: b } = board();
    const a = b.book(ANA, 'ana.lopez@example.com', { app: 'vw_1', start: T + HOUR, hours: 2 });
    if (!a.ok) throw new Error('expected a booking');
    expect(a.booking).toMatchObject({ app: 'vw_1', name: 'Ana', owner: ANA, start: T + HOUR, hours: 2 });
    expect(a.booking.id).toMatch(/^[0-9a-f-]{36}$/);
    const lost = b.book(BEN, 'Ben', { app: 'vw_1', start: T + 2 * HOUR, hours: 1 });
    expect(lost).toEqual({ ok: false, code: 'conflict', conflict: a.booking });
    expect(b.book(BEN, 'Ben', { app: 'nope', start: T + 2 * HOUR, hours: 1 })).toEqual({ ok: false, code: 'app' });
    expect(b.book(BEN, 'Ben', { app: 'vw_1', start: T - HOUR, hours: 1 })).toEqual({ ok: false, code: 'past' });
    expect(store.writes).toBe(1);
  });

  it('only the owner cancels, by member id; a second cancel is gone', () => {
    const { board: b } = board();
    const a = b.book(ANA, 'Ana', { app: 'vw_1', start: T + HOUR, hours: 2 });
    if (!a.ok) throw new Error('expected a booking');
    // Another "Ana" with another member id cannot touch it.
    expect(b.cancel(BEN, a.booking.id)).toEqual({ ok: false, code: 'not-yours' });
    expect(b.cancel(ANA, a.booking.id)).toEqual({ ok: true });
    expect(b.cancel(ANA, a.booking.id)).toEqual({ ok: false, code: 'gone' });
    expect(readFile().bookings).toEqual([]);
  });

  it('sweep returns the ended ids and saves only when something ended', () => {
    let now = NOW;
    const { store, bookings } = ReservationStore.load(dir, now);
    const b = new ReservationBoard({ apps: DEFAULT_APPS, store, bookings, now: () => now });
    const short = b.book(ANA, 'Ana', { app: 'vw_1', start: T, hours: 1 });
    const long = b.book(ANA, 'Ana', { app: 'vw_2', start: T, hours: 3 });
    if (!short.ok || !long.ok) throw new Error('expected bookings');
    const writes = store.writes;
    expect(b.sweep()).toEqual([]);
    expect(store.writes).toBe(writes);
    now = T + HOUR;
    expect(b.sweep()).toEqual([short.booking.id]);
    expect(store.writes).toBe(writes + 1);
    expect(b.views().map((v) => v.id)).toEqual([long.booking.id]);
  });

  it('sends only bookings of apps still in the list; the others stay in the file', () => {
    writeFile({ v: 1, bookings: [booking(1), booking(2, { app: 'old_app' })] });
    const { store, bookings } = ReservationStore.load(dir, NOW);
    const b = new ReservationBoard({ apps: DEFAULT_APPS, store, bookings, now: () => NOW });
    expect(b.views().map((v) => v.id)).toEqual(['b1']);
    b.book(BEN, 'Ben', { app: 'vw_3', start: T + HOUR, hours: 1 });
    expect(readFile().bookings.map((x) => x.app).sort()).toEqual(['old_app', 'vw_1', 'vw_3']);
  });
});

describe('bookingFirstName', () => {
  it('shows the sign-in placeholder "Shyft colleague" as Colleague, in any case, and others by first name', () => {
    expect(bookingFirstName('Shyft colleague')).toBe('Colleague');
    expect(bookingFirstName('  SHYFT Colleague ')).toBe('Colleague');
    expect(bookingFirstName('Shyft Rivera')).toBe('Shyft');
    expect(bookingFirstName('jesse.schulz@example.com')).toBe('Jesse');
  });
});
