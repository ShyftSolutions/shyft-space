// Reservation board: what the booking window may offer for a box and a start, so that it offers only what can be booked and can say who has
// the rest. Pure: shared/reservations.ts `checkBook` is the judge of what can be booked (the server's own rules), with the page's 14 days on top.
import { HOUR, MAX_BLOCK_HOURS, bookingAt, checkBook, hourStart, overlaps, type Booking, type ReservationApp } from '../../shared/reservations';
import { daySlots, startOfDay } from './time';

/** The lengths that have a button of their own, in hours. */
export const QUICK_HOURS = [1, 2, 3, 4, 8] as const;

export interface Wanted {
  app: string;
  start: number;
  hours: number;
}

/** Why the free hours end where they do: somebody's booking (from `at`), the longest block, the 14 days, or nothing to name. */
export type Stop = { name: string; owner: string; at: number } | 'longest' | 'horizon' | null;

export interface Choices {
  /** The hours that can be booked from the start, none when the start itself cannot. */
  free: number;
  stop: Stop;
  /** The quick lengths that fit. */
  lengths: number[];
  /** The hours of the start's day from the running one; `by` holds a taken one. */
  starts: { at: number; free: boolean; by: Booking | null }[];
  /** Every box for exactly the wanted time; `by` holds the first booking in the way. */
  boxes: { id: string; name: string; free: boolean; by: Booking | null }[];
}

/** `end` is the page's horizon: the first moment that can no longer be booked. */
export function choicesFor(bookings: readonly Booking[], apps: readonly ReservationApp[], want: Wanted, now: number, end: number): Choices {
  const can = (app: string, start: number, hours: number) =>
    start + hours * HOUR <= end && !checkBook(bookings, apps, { app, start, hours }, now);
  let free = 0;
  while (free < MAX_BLOCK_HOURS && can(want.app, want.start, free + 1)) free++;
  return {
    free,
    stop: stopOf(bookings, apps, want, free, now, end),
    lengths: QUICK_HOURS.filter((h) => h <= free),
    starts: daySlots(startOfDay(want.start), 1)
      .filter((at) => at >= hourStart(now) && at < end)
      .map((at) => ({ at, free: can(want.app, at, 1), by: bookingAt(bookings, want.app, at) })),
    boxes: apps.map((a) => {
      const inWay = bookings.filter((b) => b.app === a.id && overlaps(b, want)).sort((x, y) => x.start - y.start);
      return { id: a.id, name: a.name, free: can(a.id, want.start, want.hours), by: inWay[0] ?? null };
    }),
  };
}

function stopOf(bookings: readonly Booking[], apps: readonly ReservationApp[], want: Wanted, free: number, now: number, end: number): Stop {
  if (free === MAX_BLOCK_HOURS) return 'longest';
  if (want.start + (free + 1) * HOUR > end) return 'horizon';
  const no = checkBook(bookings, apps, { app: want.app, start: want.start, hours: free + 1 }, now);
  return no?.code === 'conflict' ? { name: no.conflict.name, owner: no.conflict.owner, at: no.conflict.start } : null;
}
