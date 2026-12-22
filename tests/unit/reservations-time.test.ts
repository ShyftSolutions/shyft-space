import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BookingView, ReserveRefusal } from '../../shared/protocol';
import { DAYS_AHEAD, HOUR, bookingEnd, type Glance } from '../../shared/reservations';
import {
  addDays, atClock, dayWord, daySlots, fullLabel, glanceWords, horizonEnd, hourLabel, hoursText, rangeLabel, refusalText, shortRange, startOfDay, whenLabel,
} from '../../src/reservations/time';

const ORIGINAL_TZ = process.env.TZ;
afterAll(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

/** Runs a block's tests in this zone (Node reads TZ at runtime). */
function useTz(tz: string) {
  beforeAll(() => {
    process.env.TZ = tz;
  });
}

// A Monday, 10:30 in the viewer's own zone.
const clock = () => new Date(2026, 11, 21, 10, 30).getTime();
const at = (dayOffset: number, hour: number, now = clock()) => atClock(addDays(startOfDay(now), dayOffset), hour);

describe('labels in a whole-hour zone (America/New_York)', () => {
  useTz('America/New_York');

  it('names the hour and the day', () => {
    const now = clock();
    expect(hourLabel(at(0, 15))).toBe('3 PM');
    expect(hourLabel(at(0, 0))).toBe('12 AM');
    expect(hourLabel(at(0, 12))).toBe('12 PM');
    expect(dayWord(at(0, 9), now)).toBe('Today');
    expect(dayWord(at(1, 9), now)).toBe('Tomorrow');
    expect(dayWord(at(2, 9), now)).toBe('Wed Dec 23');
  });

  it('whenLabel leaves out today, fullLabel never does', () => {
    const now = clock();
    expect(whenLabel(at(0, 14), now)).toBe('2 PM');
    expect(whenLabel(at(1, 8), now)).toBe('Tomorrow 8 AM');
    expect(fullLabel(at(0, 14), now)).toBe('Today 2 PM');
  });

  it('rangeLabel shows one day once, two days in full', () => {
    const now = clock();
    expect(rangeLabel(at(0, 14), at(0, 16), now)).toBe('Today 2 PM – 4 PM');
    expect(rangeLabel(at(0, 20), at(1, 8), now)).toBe('Today 8 PM – Tomorrow 8 AM');
  });

  it('counts hours', () => {
    expect(hoursText(1)).toBe('1 hour');
    expect(hoursText(5)).toBe('5 hours');
  });

  it('the horizon is the end of the 14th local day', () => {
    const now = clock();
    expect(horizonEnd(now)).toBe(addDays(startOfDay(now), DAYS_AHEAD));
    expect(horizonEnd(now)).toBe(new Date(2027, 0, 4).getTime());
  });
});

describe('day slots', () => {
  it('has 24 whole-hour slots on an ordinary New York day', () => {
    process.env.TZ = 'America/New_York';
    const day = startOfDay(new Date(2027, 0, 12, 10).getTime());
    const slots = daySlots(day, 1);
    expect(slots).toHaveLength(24);
    expect(slots[0]).toBe(day);
    expect(slots.every((s, i) => i === 0 || s - slots[i - 1] === HOUR)).toBe(true);
    expect(hourLabel(slots[0])).toBe('12 AM');
  });

  it('has 23 slots the day the clocks go forward (2027-03-14) and 25 when they go back (2027-11-07)', () => {
    process.env.TZ = 'America/New_York';
    expect(daySlots(startOfDay(new Date(2027, 2, 14, 12).getTime()), 1)).toHaveLength(23);
    expect(daySlots(startOfDay(new Date(2027, 10, 7, 12).getTime()), 1)).toHaveLength(25);
  });

  it('two days are the slots of both, with no hour twice or missing', () => {
    process.env.TZ = 'America/New_York';
    const day = startOfDay(new Date(2027, 2, 13, 12).getTime());
    const slots = daySlots(day, 2);
    expect(slots).toHaveLength(24 + 23);
    expect(new Set(slots).size).toBe(slots.length);
    expect(slots.every((s, i) => i === 0 || s - slots[i - 1] === HOUR)).toBe(true);
    expect(slots[slots.length - 1] + HOUR).toBe(addDays(day, 2));
  });

  it('has 24 slots in a half-hour zone (Asia/Kolkata), every one on the half hour', () => {
    process.env.TZ = 'Asia/Kolkata';
    const day = startOfDay(new Date(2027, 0, 12, 10).getTime());
    const slots = daySlots(day, 1);
    expect(slots).toHaveLength(24);
    expect(slots.every((s) => new Date(s).getMinutes() === 30)).toBe(true);
    expect(hourLabel(slots[0])).toBe('12:30 AM');
    expect(hourLabel(slots[17])).toBe('5:30 PM');
    expect(slots[0]).toBeGreaterThanOrEqual(day);
    expect(slots[0]).toBeLessThan(day + HOUR);
    expect(slots[23] + HOUR).toBeGreaterThanOrEqual(addDays(day, 1));
  });

  it('labels keep their minutes only off the whole hour', () => {
    process.env.TZ = 'Asia/Kolkata';
    const now = new Date(2027, 0, 12, 10, 45).getTime();
    expect(hourLabel(new Date(2027, 0, 12, 8, 30).getTime())).toBe('8:30 AM');
    expect(hourLabel(new Date(2027, 0, 12, 8, 0).getTime())).toBe('8 AM');
    expect(whenLabel(new Date(2027, 0, 13, 8, 30).getTime(), now)).toBe('Tomorrow 8:30 AM');
  });

  it('has 24 slots in a 45-minute zone (Asia/Kathmandu)', () => {
    process.env.TZ = 'Asia/Kathmandu';
    const slots = daySlots(startOfDay(new Date(2027, 0, 12, 10).getTime()), 1);
    expect(slots).toHaveLength(24);
    expect(hourLabel(slots[0])).toBe('12:45 AM');
  });
});

describe('refusal sentences', () => {
  useTz('America/New_York');
  let now = 0;
  beforeAll(() => {
    now = clock();
  });
  const sam = (): BookingView => ({ id: 'b1', app: 'vw_1', name: 'Sam', owner: 'm-sam', start: at(0, 14), hours: 3 });

  it('names who has it and when for a conflict, in the viewer\'s own zone', () => {
    expect(refusalText('conflict', sam(), 'VW Box 1', now)).toBe('VW Box 1 is already booked by Sam, Today 2 PM – 5 PM.');
  });

  it('still reads well when the server sent no conflict', () => {
    expect(refusalText('conflict', undefined, 'VW Box 1', now)).toBe('VW Box 1 is already booked for that time.');
  });

  it('has a sentence for every code the server can send and the two the client makes', () => {
    const codes: Array<ReserveRefusal | 'no-answer' | 'offline'> = [
      'app', 'hours', 'past', 'horizon', 'conflict', 'gone', 'not-yours', 'guest', 'read-only', 'off', 'limit', 'no-answer', 'offline',
    ];
    const seen = new Set<string>();
    for (const c of codes) {
      const text = refusalText(c, sam(), 'VW Box 1', now);
      expect(text.length).toBeGreaterThan(8);
      expect(text).toMatch(/[.]$/);
      seen.add(text);
    }
    expect(seen.size).toBe(codes.length);
  });

  it('keeps the mock wording', () => {
    expect(refusalText('past', undefined, 'X', now)).toBe('That time has already passed.');
    expect(refusalText('horizon', undefined, 'X', now)).toBe('You can book up to 14 days ahead.');
    expect(refusalText('not-yours', undefined, 'X', now)).toBe('You can only cancel your own bookings.');
    expect(refusalText('gone', undefined, 'X', now)).toBe('That booking is already gone.');
    expect(refusalText('read-only', undefined, 'X', now)).toBe("Bookings can't be changed on this server right now.");
    expect(refusalText('guest', undefined, 'X', now)).toBe('Join with your name to book.');
    expect(refusalText('no-answer', undefined, 'X', now)).toBe('No answer, try again.');
  });
});

describe('glance words', () => {
  useTz('America/New_York');
  let now = 0;
  beforeAll(() => {
    now = clock();
  });
  const busy = (untilDay: number, untilHour: number, freeDay: number, freeHour: number): Glance => ({
    state: 'busy', name: 'Jordan', until: at(untilDay, untilHour), freeAt: at(freeDay, freeHour),
  });

  it('is just "Free" when free', () => {
    expect(glanceWords({ state: 'free' }, now)).toEqual({ main: ['Free'], sub: [] });
  });

  it('busy today: the time stays on the line, the sub says when it is free', () => {
    expect(glanceWords(busy(0, 15, 0, 17), now)).toEqual({ main: ['Jordan until 3 PM', 'Busy until 3 PM'], sub: ['Free at 5 PM', '5 PM'] });
  });

  it('busy until tomorrow: longest first, the weekday next, the day word lower case', () => {
    const w = glanceWords(busy(1, 8, 1, 8), now);
    expect(w.main.slice(0, 2)).toEqual(['Jordan until tomorrow 8 AM', 'Jordan until Tue 8 AM']);
  });

  it('free tomorrow: the first sub is "Free tomorrow 12 PM", then shorter ones', () => {
    const w = glanceWords(busy(1, 8, 1, 12), now);
    expect(w.sub).toEqual(['Free tomorrow 12 PM', 'Free Tue 12 PM', 'Tue 12 PM']);
  });

  it('free several days on: the date, then the weekday', () => {
    const w = glanceWords(busy(3, 9, 3, 18), now);
    expect(w.main.slice(0, 2)).toEqual(['Jordan until Thu Dec 24 9 AM', 'Jordan until Thu 9 AM']);
    expect(w.sub).toEqual(['Free Thu Dec 24 6 PM', 'Free Thu 6 PM', 'Thu 6 PM']);
  });

  it('narrow: the name is dropped ("Busy until Tue 12 PM") after the name wordings and before any name is cut', () => {
    const w = glanceWords(busy(1, 8, 1, 12), now);
    expect(w.main).toEqual(['Jordan until tomorrow 8 AM', 'Jordan until Tue 8 AM', 'Busy until Tue 8 AM']);
    expect(glanceWords(busy(3, 9, 3, 18), now).main.at(-1)).toBe('Busy until Thu 9 AM');
  });

  it('a name shorter than "Busy" has nothing to give up: no Busy rung', () => {
    const g: Glance = { state: 'busy', name: 'Al', until: at(0, 15), freeAt: at(0, 17) };
    expect(glanceWords(g, now).main).toEqual(['Al until 3 PM']);
  });

  it('every rung keeps its time whole, and rungs only get shorter', () => {
    for (const g of [busy(0, 15, 0, 17), busy(1, 8, 1, 12), busy(5, 23, 6, 7)]) {
      const w = glanceWords(g, now);
      for (const rungs of [w.main, w.sub]) {
        for (const r of rungs) expect(r).toMatch(/\d{1,2}(:\d\d)? (AM|PM)$/);
        for (let i = 1; i < rungs.length; i++) expect(rungs[i].length).toBeLessThan(rungs[i - 1].length);
      }
    }
  });

  it('shows minutes on the half hour', () => {
    process.env.TZ = 'Asia/Kolkata';
    const n = new Date(2027, 0, 12, 10, 45).getTime();
    const slot = new Date(2027, 0, 12, 15, 30).getTime();
    const g: Glance = { state: 'busy', name: 'Priya', until: slot, freeAt: slot };
    expect(glanceWords(g, n)).toEqual({ main: ['Priya until 3:30 PM', 'Busy until 3:30 PM'], sub: ['Free at 3:30 PM', '3:30 PM'] });
  });

  it('ends of bookings agree with bookingEnd (the words use the shared end)', () => {
    process.env.TZ = 'America/New_York';
    const b = { start: at(0, 14), hours: 3 };
    expect(hourLabel(bookingEnd(b))).toBe('5 PM');
  });
});

describe('the compact time in one column of the grid', () => {
  const range = (from: number, hours: number) => shortRange(at(0, from), at(0, from) + hours * HOUR);

  it('writes AM or PM once, the one of the end', () => {
    process.env.TZ = 'America/New_York';
    expect(range(10, 1)).toBe('10–11 AM');
    expect(range(12, 1)).toBe('12–1 PM');
    expect(range(0, 1)).toBe('12–1 AM');
    expect(range(9, 2)).toBe('9–11 AM');
  });

  it('puts the mark on the start where AM or PM changes inside the range', () => {
    process.env.TZ = 'America/New_York';
    expect(range(11, 1)).toBe('11 AM–12');
    expect(range(23, 1)).toBe('11 PM–12');
  });

  it('gives only the start in a half-hour zone, where the range is too wide', () => {
    process.env.TZ = 'Asia/Kolkata';
    const start = daySlots(startOfDay(clock()), 1)[10];
    expect(shortRange(start, start + HOUR)).toBe(hourLabel(start));
    expect(hourLabel(start)).toBe('10:30 AM');
  });
});
