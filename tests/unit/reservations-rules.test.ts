import { describe, expect, it } from 'vitest';
import {
  DAYS_AHEAD, DEFAULT_APPS, HOUR, MAX_BLOCK_HOURS, blockFromSlots, bookingAt, bookingEnd, checkBook, checkCancel, dragEnd, dropEnded, expandBlock,
  findConflict, firstName, glance, hourStart, overlaps, parseApps, readReserve, upcomingMine,
  type Booking,
} from '../../shared/reservations';

// Monday 21 Dec 2026, 10:30 UTC. The shared rules work on whole UTC hours only; the viewer's own days are the client's business.
const T0 = Date.UTC(2026, 11, 21, 0);
const NOW = Date.UTC(2026, 11, 21, 10, 30);
/** Hour `h` of the UTC day `d` days after T0. */
const at = (d: number, h: number) => T0 + (d * 24 + h) * HOUR;

const SAM = '11111111-1111-4111-8111-111111111111';
const SAM2 = '22222222-2222-4222-8222-222222222222'; // another Sam
const JORDAN = '33333333-3333-4333-8333-333333333333';

const b = (over: Partial<Booking> = {}): Booking => ({ id: 'b1', app: 'vw_1', name: 'Jordan', owner: JORDAN, start: at(0, 14), hours: 2, ...over });
const APPS = DEFAULT_APPS;

describe('constants', () => {
  it('are the board the team already uses', () => {
    expect(HOUR).toBe(3_600_000);
    expect(DAYS_AHEAD).toBe(14);
    expect(MAX_BLOCK_HOURS).toBe(24);
    expect(DEFAULT_APPS.map((a) => a.id)).toEqual(['vw_1', 'vw_2', 'vw_3', 'vw_4', 'ogc_services', 'shredder']);
    expect(DEFAULT_APPS.map((a) => a.name)).toEqual(['VW Box 1', 'VW Box 2', 'VW Box 3', 'VW Box 4', 'OGC Services', 'Shredder']);
  });

  it('hourStart is the whole UTC hour holding the moment', () => {
    expect(hourStart(NOW)).toBe(at(0, 10));
    expect(hourStart(at(0, 10))).toBe(at(0, 10));
    expect(hourStart(at(0, 11) - 1)).toBe(at(0, 10));
  });
});

describe('names', () => {
  it('shows the first name only, capitalised', () => {
    expect(firstName('Sam Rivera')).toBe('Sam');
    expect(firstName('jesse.schulz')).toBe('Jesse');
    expect(firstName('  priya_k ')).toBe('Priya');
    expect(firstName('LEO-MARTIN')).toBe('Leo');
    expect(firstName('')).toBe('User');
    expect(firstName('  ... ')).toBe('User');
  });

  it('stops at "@" like the original, so an address shows only the part before it', () => {
    expect(firstName('jschulz@example.com')).toBe('Jschulz');
    expect(firstName('jesse.schulz@example.com')).toBe('Jesse');
  });
});

describe('blocks', () => {
  it('a block is its whole hours, the end being where it stops', () => {
    expect(expandBlock(at(0, 14), 3)).toEqual([at(0, 14), at(0, 15), at(0, 16)]);
    expect(bookingEnd({ start: at(0, 14), hours: 3 })).toBe(at(0, 17));
  });

  it('an overnight block 20:00 + 12 h runs past midnight as one booking', () => {
    const slots = expandBlock(at(0, 20), 12);
    expect(slots).toHaveLength(12);
    expect(slots.map((s) => new Date(s).getUTCHours())).toEqual([20, 21, 22, 23, 0, 1, 2, 3, 4, 5, 6, 7]);
    expect(bookingEnd({ start: at(0, 20), hours: 12 })).toBe(at(1, 8));
    expect(checkBook([], APPS, { app: 'vw_1', start: at(0, 20), hours: 12 }, NOW)).toBeNull();
  });

  it('a drag selects the hours between two slots, either way round', () => {
    expect(blockFromSlots(at(0, 14), at(0, 16))).toEqual({ start: at(0, 14), hours: 3 });
    expect(blockFromSlots(at(0, 16), at(0, 14))).toEqual({ start: at(0, 14), hours: 3 });
    expect(blockFromSlots(at(0, 22), at(1, 2))).toEqual({ start: at(0, 22), hours: 5 });
    expect(blockFromSlots(at(0, 9), at(0, 9))).toEqual({ start: at(0, 9), hours: 1 });
  });

  it('a drag stops before the first hour that is taken or past', () => {
    const free = [true, true, true, false, true, true];
    expect(dragEnd(free, 0, 2)).toBe(2);
    expect(dragEnd(free, 0, 5)).toBe(2);
    expect(dragEnd(free, 5, 0)).toBe(4);
    expect(dragEnd(free, 3, 5)).toBe(3);
    expect(dragEnd(free, 1, 1)).toBe(1);
  });
});

describe('conflicts', () => {
  const list = [b({ start: at(0, 14), hours: 2 })]; // 14:00 until 16:00

  it('refuses any overlap on the same app and names the booking in the way', () => {
    for (const [start, hours] of [[at(0, 13), 2], [at(0, 15), 1], [at(0, 14), 2], [at(0, 12), 6]] as const) {
      expect(checkBook(list, APPS, { app: 'vw_1', start, hours }, NOW), `${start} + ${hours}`).toEqual({ code: 'conflict', conflict: list[0] });
    }
  });

  it('allows back to back blocks and other apps', () => {
    expect(checkBook(list, APPS, { app: 'vw_1', start: at(0, 16), hours: 2 }, NOW)).toBeNull();
    expect(checkBook(list, APPS, { app: 'vw_1', start: at(0, 12), hours: 2 }, NOW)).toBeNull();
    expect(checkBook(list, APPS, { app: 'vw_2', start: at(0, 14), hours: 2 }, NOW)).toBeNull();
    expect(overlaps({ start: at(0, 12), hours: 2 }, list[0])).toBe(false);
  });

  it('an overnight block conflicts with a booking only in its morning part', () => {
    const morning = [b({ id: 'm', start: at(1, 7), hours: 1 })];
    expect(checkBook(morning, APPS, { app: 'vw_1', start: at(0, 20), hours: 12 }, NOW)).toEqual({ code: 'conflict', conflict: morning[0] });
    expect(checkBook(morning, APPS, { app: 'vw_1', start: at(0, 20), hours: 11 }, NOW)).toBeNull();
    const night = [b({ start: at(0, 20), hours: 12 })];
    expect(findConflict(night, 'vw_1', at(1, 7), 1)?.id).toBe('b1');
    expect(findConflict(night, 'vw_1', at(1, 8), 1)).toBeNull();
    expect(findConflict(night, 'vw_2', at(1, 7), 1)).toBeNull();
  });

  it('finds the booking that holds an hour', () => {
    expect(bookingAt(list, 'vw_1', at(0, 15))?.id).toBe('b1');
    expect(bookingAt(list, 'vw_1', at(0, 16))).toBeNull();
    expect(bookingAt(list, 'vw_2', at(0, 15))).toBeNull();
  });
});

describe('checkBook refusals', () => {
  const ok = { app: 'vw_1', start: at(0, 14), hours: 2 };

  it('refuses an app that is not on the board', () => {
    expect(checkBook([], APPS, { ...ok, app: 'nope' }, NOW)).toEqual({ code: 'app' });
    expect(checkBook([], [{ id: 'a1', name: 'Alpha' }], ok, NOW)).toEqual({ code: 'app' });
    expect(checkBook([], [{ id: 'a1', name: 'Alpha' }], { ...ok, app: 'a1' }, NOW)).toBeNull();
  });

  it('refuses nothing selected, part hours and more than 24 hours', () => {
    expect(checkBook([], APPS, { ...ok, hours: 0 }, NOW)).toEqual({ code: 'hours' });
    expect(checkBook([], APPS, { ...ok, hours: -1 }, NOW)).toEqual({ code: 'hours' });
    expect(checkBook([], APPS, { ...ok, hours: 1.5 }, NOW)).toEqual({ code: 'hours' });
    expect(checkBook([], APPS, { ...ok, hours: 25 }, NOW)).toEqual({ code: 'hours' });
    expect(checkBook([], APPS, { ...ok, hours: 24 }, NOW)).toBeNull();
  });

  it('refuses the past, but not the hour that is running', () => {
    expect(checkBook([], APPS, { ...ok, start: at(0, 9), hours: 1 }, NOW)).toEqual({ code: 'past' });
    expect(checkBook([], APPS, { ...ok, start: at(0, 10), hours: 1 }, NOW)).toBeNull();
  });

  it('refuses a start that is not on a whole hour', () => {
    expect(checkBook([], APPS, { ...ok, start: at(0, 14) + 30 * 60_000 }, NOW)).toEqual({ code: 'past' });
    expect(checkBook([], APPS, { ...ok, start: at(0, 14) + 1 }, NOW)).toEqual({ code: 'past' });
    expect(checkBook([], APPS, { ...ok, start: Number.NaN }, NOW)).toEqual({ code: 'past' });
  });

  it('refuses past the horizon, which is a day lenient (the server cannot know the viewer\'s midnight)', () => {
    const edge = hourStart(NOW) + (DAYS_AHEAD + 1) * 24 * HOUR;
    expect(checkBook([], APPS, { ...ok, start: edge - 4 * HOUR, hours: 4 }, NOW)).toBeNull();
    expect(checkBook([], APPS, { ...ok, start: edge - 4 * HOUR, hours: 5 }, NOW)).toEqual({ code: 'horizon' });
    expect(checkBook([], APPS, { ...ok, start: edge, hours: 1 }, NOW)).toEqual({ code: 'horizon' });
  });
});

describe('cancelling', () => {
  const list = [
    b({ id: 'mine', owner: SAM, name: 'Sam', start: at(0, 14), hours: 4 }),
    b({ id: 'other-sam', owner: SAM2, name: 'Sam', start: at(0, 20), hours: 2 }),
  ];

  it('only the owner, by member id, may cancel', () => {
    expect(checkCancel(list, 'mine', SAM)).toBeNull();
    expect(checkCancel(list, 'mine', JORDAN)).toBe('not-yours');
  });

  it('two people with the same first name cannot cancel each other\'s', () => {
    expect(checkCancel(list, 'other-sam', SAM)).toBe('not-yours');
    expect(checkCancel(list, 'mine', SAM2)).toBe('not-yours');
    expect(checkCancel(list, 'other-sam', SAM2)).toBeNull();
  });

  it('says gone for a booking that is not there', () => {
    expect(checkCancel(list, 'zzz', SAM)).toBe('gone');
  });
});

describe('dropEnded', () => {
  it('drops what has ended (an end exactly now is ended) and keeps the rest, in order', () => {
    const list = [
      b({ id: 'old', start: at(0, 6), hours: 2 }),
      b({ id: 'edge', start: at(0, 8), hours: 2, app: 'vw_2' }), // ends 10:00
      b({ id: 'running', start: at(0, 10), hours: 1 }),
      b({ id: 'later', start: at(3, 10), hours: 2 }),
    ];
    const { kept, ended } = dropEnded(list, at(0, 10));
    expect(kept.map((x) => x.id)).toEqual(['running', 'later']);
    expect(ended).toEqual(['old', 'edge']);
    expect(dropEnded(list, at(0, 10) - 1).ended).toEqual(['old']);
    expect(list).toHaveLength(4);
  });
});

describe('at a glance', () => {
  const list = [
    b({ id: 'a', name: 'Jordan', start: at(0, 9), hours: 6 }), // 9 until 15, now is 10:30
    b({ id: 'c', name: 'Priya', owner: SAM2, start: at(0, 15), hours: 2 }), // straight after, until 17
    b({ id: 'x', app: 'vw_2', name: 'Leo', owner: SAM, start: at(0, 17), hours: 2 }),
  ];

  it('is free for an app with nothing running now', () => {
    expect(glance(list, 'vw_2', NOW)).toEqual({ state: 'free' });
    expect(glance(list, 'vw_3', NOW)).toEqual({ state: 'free' });
  });

  it('says who has it until when, and freeAt runs on through back to back blocks', () => {
    expect(glance(list, 'vw_1', NOW)).toEqual({ state: 'busy', name: 'Jordan', until: at(0, 15), freeAt: at(0, 17) });
  });
});

describe('upcomingMine', () => {
  it('lists your bookings by member id that have not ended, soonest first', () => {
    const list = [
      b({ id: 'late', owner: SAM, start: at(1, 9), hours: 2 }),
      b({ id: 'past', owner: SAM, start: at(0, 6), hours: 2 }),
      b({ id: 'running', owner: SAM, start: at(0, 9), hours: 3 }),
      b({ id: 'same-name', owner: SAM2, name: 'Sam', start: at(0, 12), hours: 1 }),
    ];
    expect(upcomingMine(list, SAM, NOW).map((x) => x.id)).toEqual(['running', 'late']);
    expect(upcomingMine(list, JORDAN, NOW)).toEqual([]);
  });
});

describe('readReserve', () => {
  it('reads a clean book and cancel, dropping any other field', () => {
    expect(readReserve({ t: 'reserve', op: 'book', app: 'vw_1', start: at(0, 14), hours: 2, req: 7, note: 'secret', id: 'x' }))
      .toEqual({ op: 'book', app: 'vw_1', start: at(0, 14), hours: 2, req: 7 });
    expect(readReserve({ t: 'reserve', op: 'cancel', id: 'abc', req: 0, app: 'vw_1' })).toEqual({ op: 'cancel', id: 'abc', req: 0 });
    expect(readReserve({ op: 'book', app: 'x', start: 0, hours: 0, req: 2 ** 31 - 1 })).not.toBeNull(); // range is checkBook's job
  });

  it('rejects anything not an object or with an unknown op', () => {
    for (const raw of [null, undefined, 1, 'book', [], {}, { op: 'edit', id: 'a', req: 1 }, { op: 'BOOK', app: 'vw_1', start: 0, hours: 1, req: 1 }]) {
      expect(readReserve(raw), JSON.stringify(raw)).toBeNull();
    }
  });

  const book = { op: 'book', app: 'vw_1', start: at(0, 14), hours: 2, req: 1 };
  const cancel = { op: 'cancel', id: 'abc', req: 1 };

  it('rejects NaN, infinities, fractions, strings and negatives in the numbers', () => {
    for (const bad of [Number.NaN, Infinity, -Infinity, 1.5, '3', -1, null, undefined]) {
      expect(readReserve({ ...book, start: bad }), `start ${String(bad)}`).toBeNull();
      expect(readReserve({ ...book, hours: bad }), `hours ${String(bad)}`).toBeNull();
      expect(readReserve({ ...book, req: bad }), `req ${String(bad)}`).toBeNull();
      expect(readReserve({ ...cancel, req: bad }), `cancel req ${String(bad)}`).toBeNull();
    }
  });

  it('rejects extra-large numbers and strings', () => {
    expect(readReserve({ ...book, start: 1e308 })).toBeNull();
    expect(readReserve({ ...book, start: Number.MAX_SAFE_INTEGER + 1 })).toBeNull();
    expect(readReserve({ ...book, hours: 1e9 })).toBeNull();
    expect(readReserve({ ...book, req: 2 ** 31 })).toBeNull();
    expect(readReserve({ ...book, app: 'a'.repeat(33) })).toBeNull();
    expect(readReserve({ ...book, app: 'a'.repeat(32) })).not.toBeNull();
    expect(readReserve({ ...cancel, id: 'i'.repeat(41) })).toBeNull();
    expect(readReserve({ ...cancel, id: 'i'.repeat(40) })).not.toBeNull();
  });

  it('rejects missing or non-string app and id', () => {
    for (const bad of [undefined, null, 1, [], {}, '']) {
      expect(readReserve({ ...book, app: bad }), `app ${JSON.stringify(bad)}`).toBeNull();
      expect(readReserve({ ...cancel, id: bad }), `id ${JSON.stringify(bad)}`).toBeNull();
    }
  });
});

describe('parseApps', () => {
  it('blank text is the default six', () => {
    expect(parseApps('')).toEqual({ apps: DEFAULT_APPS });
    expect(parseApps('   ')).toEqual({ apps: DEFAULT_APPS });
  });

  it('the default six written out read back the same', () => {
    expect(parseApps(DEFAULT_APPS.map((a) => `${a.id}:${a.name}`).join(','))).toEqual({ apps: DEFAULT_APPS });
  });

  it('off, in any case and with spaces, turns the board off', () => {
    expect(parseApps('off')).toEqual({ apps: null });
    expect(parseApps(' OFF ')).toEqual({ apps: null });
    expect(parseApps('Off')).toEqual({ apps: null });
  });

  it('reads a custom list, trimming ids and names', () => {
    expect(parseApps('a1:Alpha,b2:Beta')).toEqual({ apps: [{ id: 'a1', name: 'Alpha' }, { id: 'b2', name: 'Beta' }] });
    expect(parseApps(' a1 :  Alpha box , b_2:Beta: two ')).toEqual({ apps: [{ id: 'a1', name: 'Alpha box' }, { id: 'b_2', name: 'Beta: two' }] });
  });

  const errorsOf = (text: string): string[] => {
    const r = parseApps(text);
    if (!('errors' in r)) throw new Error(`expected errors for ${text}`);
    return r.errors;
  };

  it('gives one plain line for each bad value', () => {
    expect(errorsOf('a1:Alpha,a1:Again')).toHaveLength(1);
    expect(errorsOf('a1:Alpha,a1:Again')[0]).toMatch(/a1.*more than once/);
    expect(errorsOf('A1:Alpha')).toHaveLength(1);
    expect(errorsOf('a-1:Alpha')).toHaveLength(1);
    expect(errorsOf(`${'a'.repeat(33)}:Alpha`)).toHaveLength(1);
    expect(errorsOf(':Alpha')).toHaveLength(1);
    expect(errorsOf('a1:')).toHaveLength(1);
    expect(errorsOf('a1:   ')).toHaveLength(1);
    expect(errorsOf(`a1:${'n'.repeat(41)}`)).toHaveLength(1);
    expect(errorsOf('a1:Al\u0007pha')).toHaveLength(1);
    expect(errorsOf('x')).toHaveLength(1);
    expect(errorsOf('x')[0]).toMatch(/id:Name/);
    expect(errorsOf('a1:Alpha,,b2:Beta')).toHaveLength(1);
    expect(errorsOf(Array.from({ length: 13 }, (_, i) => `a${i}:App ${i}`).join(','))).toHaveLength(1);
    expect(parseApps(Array.from({ length: 12 }, (_, i) => `a${i}:App ${i}`).join(','))).not.toHaveProperty('errors');
  });

  it('reports every problem, one line each', () => {
    expect(errorsOf('x,A1:Alpha,b2:')).toHaveLength(3);
  });

  it('errors name the setting so the start message is clear', () => {
    for (const line of errorsOf('x,A1:Alpha')) expect(line).toMatch(/^RESERVATION_APPS /);
  });
});
