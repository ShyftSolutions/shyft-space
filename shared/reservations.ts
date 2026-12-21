// Reservation board: the pure booking rules, used unchanged by the server (the judge) and the browser (its pre-check and its board).
// Ported from the small "Reservation Board" app the team uses: a few shared apps, blocks of whole hours, up to 14 days ahead, an
// overnight block is one booking, only its owner cancels it, a block cancels whole. A booking holds only an app, a time, a first name and
// the owner's member id: no note, no description, nothing about the work.
//
// Times are epoch milliseconds and every slot starts on a whole UTC hour. The viewer's own days and labels are the browser's business.

export const HOUR = 3_600_000;
/** How many days ahead can be booked, today included. */
export const DAYS_AHEAD = 14;
/** The longest block, in hours. */
export const MAX_BLOCK_HOURS = 24;
/** The most apps one board holds. */
export const MAX_APPS = 12;
/** The longest app id, and the longest booking id. */
export const APP_ID_MAX = 32;
export const BOOKING_ID_MAX = 40;
/** The longest app name. */
export const APP_NAME_MAX = 40;

/** One thing that can be booked. */
export interface ReservationApp {
  id: string;
  name: string;
}

/** The six the team's board has always had. */
export const DEFAULT_APPS: readonly ReservationApp[] = [
  { id: 'vw_1', name: 'VW Box 1' },
  { id: 'vw_2', name: 'VW Box 2' },
  { id: 'vw_3', name: 'VW Box 3' },
  { id: 'vw_4', name: 'VW Box 4' },
  { id: 'ogc_services', name: 'OGC Services' },
  { id: 'shredder', name: 'Shredder' },
];

/** One block of hours on one app. `name` is the first name shown on the board; `owner` is the member id that may cancel it. */
export interface Booking {
  id: string;
  app: string;
  name: string;
  owner: string;
  /** Start of the first hour (a whole UTC hour). */
  start: number;
  /** How many whole hours; the block ends at start + hours. */
  hours: number;
}

type Span = Pick<Booking, 'start' | 'hours'>;

/** The start of the UTC hour that holds `ms`. */
export function hourStart(ms: number): number {
  return Math.floor(ms / HOUR) * HOUR;
}

// ---- Names ---------------------------------------------------------------------------------------------------------------------

/** "jesse.schulz", "Jesse Schulz" or "jesse.schulz@example.com" is "Jesse" (the same rule as the original's display name). */
export function firstName(full: string): string {
  const first = full.split('@')[0].split(/[\s._-]+/).find((p) => p.length > 0);
  if (!first) return 'User';
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

// ---- Blocks --------------------------------------------------------------------------------------------------------------------

export function bookingEnd(b: Span): number {
  return b.start + b.hours * HOUR;
}

/** The hour slots a block holds, in order (an overnight block runs on past midnight). */
export function expandBlock(start: number, hours: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < hours; i++) out.push(start + i * HOUR);
  return out;
}

/** What a drag from one slot to another selects (either way round): the first slot and how many hours. */
export function blockFromSlots(a: number, b: number): { start: number; hours: number } {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return { start: lo, hours: Math.round((hi - lo) / HOUR) + 1 };
}

/**
 * How far a drag may go. `free[i]` says whether slot i of one row can be booked; the drag starts on `anchor` and the pointer is over
 * `target`. Returns the slot the selection reaches: the pointer's, or the last free one before the first slot that is taken (or past).
 */
export function dragEnd(free: readonly boolean[], anchor: number, target: number): number {
  if (!free[anchor]) return anchor;
  const step = target >= anchor ? 1 : -1;
  let at = anchor;
  while (at !== target && at + step >= 0 && at + step < free.length && free[at + step]) at += step;
  return at;
}

export function overlaps(a: Span, b: Span): boolean {
  return a.start < bookingEnd(b) && b.start < bookingEnd(a);
}

/** The booking on this app that already holds any hour of the block, or null. */
export function findConflict(bookings: readonly Booking[], app: string, start: number, hours: number): Booking | null {
  const want = { start, hours };
  return bookings.find((b) => b.app === app && overlaps(b, want)) ?? null;
}

/** The booking that holds this hour of this app, or null. */
export function bookingAt(bookings: readonly Booking[], app: string, slot: number): Booking | null {
  return bookings.find((b) => b.app === app && b.start <= slot && slot < bookingEnd(b)) ?? null;
}

// ---- Booking and cancelling --------------------------------------------------------------------------------------------------

export type BookRefusalCode = 'app' | 'hours' | 'past' | 'horizon' | 'conflict';
export type BookRefusal = { code: Exclude<BookRefusalCode, 'conflict'> } | { code: 'conflict'; conflict: Booking };

/**
 * Whether a block can be booked; null when it can. The start must be a whole UTC hour no earlier than the running one, and the block
 * must end within DAYS_AHEAD + 1 days of the running hour: a day more than the board offers, as the server cannot know the viewer's midnight
 * (the browser keeps to its own 14 days).
 */
export function checkBook(
  bookings: readonly Booking[],
  apps: readonly ReservationApp[],
  req: { app: string; start: number; hours: number },
  now: number,
): BookRefusal | null {
  if (!apps.some((a) => a.id === req.app)) return { code: 'app' };
  if (!Number.isInteger(req.hours) || req.hours < 1 || req.hours > MAX_BLOCK_HOURS) return { code: 'hours' };
  const running = hourStart(now);
  if (!Number.isInteger(req.start) || req.start % HOUR !== 0 || req.start < running) return { code: 'past' };
  if (req.start + req.hours * HOUR > running + (DAYS_AHEAD + 1) * 24 * HOUR) return { code: 'horizon' };
  const conflict = findConflict(bookings, req.app, req.start, req.hours);
  return conflict ? { code: 'conflict', conflict } : null;
}

/** Whether this member may cancel this booking (the whole block; only its owner, by member id). */
export function checkCancel(bookings: readonly Booking[], id: string, memberId: string): null | 'gone' | 'not-yours' {
  const b = bookings.find((x) => x.id === id);
  if (!b) return 'gone';
  return b.owner === memberId ? null : 'not-yours';
}

/** Splits off what has ended (an end at `now` has ended): the rest in their order, and the ids dropped. */
export function dropEnded(bookings: readonly Booking[], now: number): { kept: Booking[]; ended: string[] } {
  const kept: Booking[] = [];
  const ended: string[] = [];
  for (const b of bookings) {
    if (bookingEnd(b) > now) kept.push(b);
    else ended.push(b.id);
  }
  return { kept, ended };
}

// ---- What the board shows ---------------------------------------------------------------------------------------------------------

export type Glance = { state: 'free' } | { state: 'busy'; name: string; until: number; freeAt: number };

/** One app right now: free, or who has it until when and when it is free for good (back to back blocks count). */
export function glance(bookings: readonly Booking[], app: string, now: number): Glance {
  const cur = bookingAt(bookings, app, hourStart(now));
  if (!cur) return { state: 'free' };
  let freeAt = bookingEnd(cur);
  for (let next = bookingAt(bookings, app, freeAt); next; next = bookingAt(bookings, app, freeAt)) freeAt = bookingEnd(next);
  return { state: 'busy', name: cur.name, until: bookingEnd(cur), freeAt };
}

/** This member's bookings that have not ended, soonest first. */
export function upcomingMine(bookings: readonly Booking[], memberId: string, now: number): Booking[] {
  return bookings.filter((b) => b.owner === memberId && bookingEnd(b) > now).sort((a, b) => a.start - b.start);
}

// ---- Input from a client ------------------------------------------------------------------------------------------------------

export type ReserveOp = { op: 'book'; app: string; start: number; hours: number; req: number } | { op: 'cancel'; id: string; req: number };

/** The largest request number a client may use. */
export const REQ_MAX = 2 ** 31 - 1;
/** Large enough for any sane block length; the real range (1–24) is checkBook's `hours` refusal, answered to the sender. */
const HOURS_READ_MAX = 1000;

const isWhole = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= lo && v <= hi;
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

/** A `reserve` message's fields, clean, or null when any is missing or out of shape (other fields are dropped). */
export function readReserve(raw: unknown): ReserveOp | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const m = raw as Record<string, unknown>;
  if (!isWhole(m.req, 0, REQ_MAX)) return null;
  if (m.op === 'book') {
    if (!isText(m.app, APP_ID_MAX) || !isWhole(m.start, 0, Number.MAX_SAFE_INTEGER) || !isWhole(m.hours, 0, HOURS_READ_MAX)) return null;
    return { op: 'book', app: m.app, start: m.start, hours: m.hours, req: m.req };
  }
  if (m.op === 'cancel') {
    if (!isText(m.id, BOOKING_ID_MAX)) return null;
    return { op: 'cancel', id: m.id, req: m.req };
  }
  return null;
}

// ---- The RESERVATION_APPS setting ----------------------------------------------------------------------------------------------

const APP_ID = /^[a-z0-9_]{1,32}$/;
// Printable: no control characters (C0, DEL, C1).
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/**
 * Reads RESERVATION_APPS: `off` (any case) turns the board off (`apps: null`); blank text is the default six; else `id:Name,id:Name,…`
 * with ids of lowercase letters, digits and underscores (1–32, unique) and names of 1–40 printable characters, 1–12 apps. Every problem
 * is one plain line in `errors`.
 */
export function parseApps(text: string): { apps: ReservationApp[] | null } | { errors: string[] } {
  const trimmed = text.trim();
  if (trimmed.toLowerCase() === 'off') return { apps: null };
  if (!trimmed) return { apps: DEFAULT_APPS.map((a) => ({ ...a })) };
  const errors: string[] = [];
  const apps: ReservationApp[] = [];
  const seen = new Set<string>();
  for (const part of trimmed.split(',')) {
    const entry = part.trim();
    const colon = entry.indexOf(':');
    if (colon < 0) {
      errors.push(`RESERVATION_APPS entries must be id:Name, like vw_1:VW Box 1, not ${JSON.stringify(entry)}`);
      continue;
    }
    const id = entry.slice(0, colon).trim();
    const name = entry.slice(colon + 1).trim();
    let ok = true;
    if (!APP_ID.test(id)) {
      errors.push(`RESERVATION_APPS ids must be 1 to 32 lowercase letters, digits or underscores, not ${JSON.stringify(id)}`);
      ok = false;
    } else if (seen.has(id)) {
      errors.push(`RESERVATION_APPS has the id ${JSON.stringify(id)} more than once`);
      ok = false;
    }
    if (!name || name.length > APP_NAME_MAX || CONTROL.test(name)) {
      errors.push(`RESERVATION_APPS names must be 1 to ${APP_NAME_MAX} printable characters, not ${JSON.stringify(name)} (for ${JSON.stringify(id)})`);
      ok = false;
    }
    seen.add(id);
    if (ok) apps.push({ id, name });
  }
  const count = trimmed.split(',').length;
  if (count > MAX_APPS) errors.push(`RESERVATION_APPS can list at most ${MAX_APPS} apps, not ${count}`);
  return errors.length ? { errors } : { apps };
}
