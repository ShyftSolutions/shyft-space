// What the booking window may offer: only what can be booked, and who has the rest. shared/reservations.ts `checkBook` stays the judge.
import { afterAll, describe, expect, it } from 'vitest';
import { DAYS_AHEAD, HOUR, checkBook, type Booking, type ReservationApp } from '../../shared/reservations';
import { choicesFor } from '../../src/reservations/choices';
import { addDays, atClock, horizonEnd } from '../../src/reservations/time';

const ORIGINAL_TZ = process.env.TZ;
afterAll(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

const apps: ReservationApp[] = [{ id: 'a', name: 'Box A' }, { id: 'b', name: 'Box B' }, { id: 'c', name: 'Box C' }];
const tz = (zone: string) => {
  process.env.TZ = zone;
};
/** `hour` o'clock on the day `day` days after Mon Dec 21 2026, on the viewer's clock. */
const at = (day: number, hour: number) => atClock(addDays(new Date(2026, 11, 21).getTime(), day), hour);
const book = (app: string, start: number, hours: number, name = 'Priya', id = `${app}-${start}`): Booking => ({ id, app, name, owner: `m-${name}`, start, hours });
const ask = (list: Booking[], start: number, hours: number, now: number, app = 'a') =>
  choicesFor(list, apps, { app, start, hours }, now, horizonEnd(now));

describe('the free hours from a start', () => {
  it('reach the next booking, and say who has it from when', () => {
    tz('America/Chicago');
    const c = ask([book('a', at(0, 19), 2)], at(0, 12), 1, at(0, 9));
    expect(c.free).toBe(7);
    expect(c.stop).toEqual({ name: 'Priya', owner: 'm-Priya', at: at(0, 19) });
    expect(c.lengths).toEqual([1, 2, 3, 4]);
  });

  it('leave 1 hour when a booking starts right after', () => {
    tz('America/Chicago');
    const c = ask([book('a', at(0, 13), 3)], at(0, 12), 1, at(0, 9));
    expect(c.free).toBe(1);
    expect(c.lengths).toEqual([1]);
  });

  it('start right after a booking ends (back to back)', () => {
    tz('America/Chicago');
    const list = [book('a', at(0, 10), 2), book('a', at(0, 14), 2, 'Jesse')];
    const c = ask(list, at(0, 12), 2, at(0, 9));
    expect(c.free).toBe(2);
    expect(c.stop).toMatchObject({ name: 'Jesse', at: at(0, 14) });
  });

  it('are none when the start is taken, naming the holder and when theirs began', () => {
    tz('America/Chicago');
    const c = ask([book('a', at(0, 11), 3)], at(0, 12), 2, at(0, 9));
    expect(c.free).toBe(0);
    expect(c.stop).toMatchObject({ name: 'Priya', at: at(0, 11) });
    expect(c.lengths).toEqual([]);
  });

  it('are 24 at most, over midnight', () => {
    tz('America/Chicago');
    const c = ask([], at(0, 20), 1, at(0, 9));
    expect(c.free).toBe(24);
    expect(c.stop).toBe('longest');
    expect(c.lengths).toEqual([1, 2, 3, 4, 8]);
    expect(ask([book('a', at(1, 2), 1)], at(0, 22), 1, at(0, 9)).free).toBe(4); // over midnight, up to a booking
  });

  it('count real hours on the 23 and 25 hour days', () => {
    tz('America/New_York');
    const forward = new Date(2027, 2, 14, 0).getTime();
    const back = new Date(2027, 10, 7, 0).getTime();
    for (const [day, len] of [[forward, 23], [back, 25]] as const) {
      const now = day - 5 * HOUR;
      const c = ask([book('a', addDays(day, 1), 2)], day, 1, now);
      expect(c.free).toBe(Math.min(len, 24));
      expect(c.starts).toHaveLength(len);
      expect(c.starts[0].at).toBe(day);
    }
  });

  it('work in a half-hour zone', () => {
    tz('Asia/Kolkata');
    const start = new Date(2026, 11, 21, 12, 30).getTime();
    const c = ask([book('a', start + 3 * HOUR, 1)], start, 1, start - 2 * HOUR);
    expect(c.free).toBe(3);
    expect(c.starts.every((s) => new Date(s.at).getMinutes() === 30)).toBe(true);
  });

  it('include the running hour, and nothing of a start that has passed', () => {
    tz('America/Chicago');
    const now = at(0, 9) + 40 * 60_000;
    expect(ask([], at(0, 9), 1, now).free).toBe(24);
    expect(ask([], at(0, 9), 1, now).starts[0].at).toBe(at(0, 9));
    const gone = ask([], at(0, 8), 1, now);
    expect(gone.free).toBe(0);
    expect(gone.stop).toBeNull();
    expect(gone.boxes.every((b) => !b.free && b.by === null)).toBe(true);
  });

  it('stop at the end of the 14th day', () => {
    tz('America/Chicago');
    const now = at(0, 9);
    const last = at(DAYS_AHEAD - 1, 21);
    const c = ask([], last, 1, now);
    expect(c.free).toBe(3);
    expect(c.stop).toBe('horizon');
    expect(c.starts[c.starts.length - 1].at).toBe(at(DAYS_AHEAD - 1, 23));
  });
});

describe('the starts of the day and the other boxes', () => {
  it('say who holds each taken start', () => {
    tz('America/Chicago');
    const c = ask([book('a', at(0, 13), 2, 'Jesse')], at(0, 12), 1, at(0, 9));
    const by = (h: number) => c.starts.find((s) => s.at === at(0, h));
    expect(by(13)).toMatchObject({ free: false, by: { name: 'Jesse' } });
    expect(by(14)).toMatchObject({ free: false, by: { name: 'Jesse' } });
    expect(by(15)).toMatchObject({ free: true, by: null });
    expect(c.starts[0].at).toBe(at(0, 9)); // nothing before the running hour
    expect(c.starts[c.starts.length - 1].at).toBe(at(0, 23));
  });

  it('give every box, free for exactly this time or with who has it first', () => {
    tz('America/Chicago');
    const list = [book('b', at(0, 14), 1, 'Sam'), book('b', at(0, 12), 1, 'Jesse'), book('c', at(0, 15), 1)];
    const c = ask(list, at(0, 12), 3, at(0, 9));
    expect(c.boxes.map((b) => [b.id, b.name, b.free, b.by?.name ?? null])).toEqual([
      ['a', 'Box A', true, null], ['b', 'Box B', false, 'Jesse'], ['c', 'Box C', true, null],
    ]);
  });

  it('offers only what checkBook passes, and calls taken only what it refuses (random boards)', () => {
    tz('America/Chicago');
    let seed = 7;
    const rnd = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const now = at(0, 9);
    const end = horizonEnd(now);
    for (let round = 0; round < 200; round++) {
      const list: Booking[] = [];
      for (let i = 0; i < 40; i++) {
        const b = book(apps[rnd(3)].id, now + (rnd(360) - 4) * HOUR, 1 + rnd(12), 'Priya', `r${i}`);
        if (!checkBook(list, apps, b, now - 24 * HOUR)) list.push(b);
      }
      const req = { app: apps[rnd(3)].id, start: now + rnd(340) * HOUR, hours: 1 + rnd(8) };
      const c = choicesFor(list, apps, req, now, end);
      const no = (r: typeof req) => checkBook(list, apps, r, now);
      for (let h = 1; h <= c.free; h++) expect(no({ ...req, hours: h })).toBeNull();
      if (c.free < 24 && typeof c.stop === 'object' && c.stop) expect(no({ ...req, hours: c.free + 1 })?.code).toBe('conflict');
      for (const h of c.lengths) expect(no({ ...req, hours: h })).toBeNull();
      for (const s of c.starts) {
        if (s.free) expect(no({ ...req, start: s.at, hours: 1 })).toBeNull();
        if (s.by) expect(no({ ...req, start: s.at, hours: 1 })?.code).toBe('conflict');
      }
      for (const b of c.boxes) {
        if (b.free) expect(no({ ...req, app: b.id })).toBeNull();
        if (b.by) expect(no({ ...req, app: b.id })?.code).toBe('conflict');
      }
    }
  });
});
