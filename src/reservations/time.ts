// Reservation board: how times are shown to the person looking. Bookings are whole UTC hours (shared/reservations.ts); everything here
// is the viewer's own clock: their days, their labels, their 14 days. In a zone with a half-hour offset the slots start at :30 (or :45),
// and a day has 23, 24 or 25 slots when the clocks change. Nothing here knows the server or the board; the sentences for a refusal
// and the words on a glance chip live here too, so the browser words everything in its own zone.
import { DAYS_AHEAD, HOUR, MAX_BLOCK_HOURS, bookingEnd, type Glance } from '../../shared/reservations';
import type { BookingView, ReserveRefusal } from '../../shared/protocol';

/** What can go wrong with a booking or a cancel as the page words it: the server's reasons, and two only the browser knows. */
export type RefusalCode = ReserveRefusal | 'no-answer' | 'offline';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

// ---- Days ----------------------------------------------------------------------------------------------------------------------

/** Midnight, the viewer's, that starts the day holding `ms`. */
export function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Midnight `n` days after the day that starts at `dayStart`. */
export function addDays(dayStart: number, n: number): number {
  const d = new Date(dayStart);
  d.setDate(d.getDate() + n);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** The clock time `hour` on the day that starts at `dayStart`. */
export function atClock(dayStart: number, hour: number): number {
  const d = new Date(dayStart);
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
}

/** The first moment that can no longer be booked: the day after the last of the 14 days, by the viewer's own midnight. */
export function horizonEnd(now: number): number {
  return addDays(startOfDay(now), DAYS_AHEAD);
}

/**
 * The slots (whole UTC hours) whose start lies inside `days` local days from the start of `dayStart`: 24 on an ordinary day, 23 or 25 when
 * the clocks change, and 24 starting at :30 (or :45) in a zone that is not a whole hour from UTC.
 */
export function daySlots(dayStart: number, days: number): number[] {
  const end = addDays(dayStart, days);
  const out: number[] = [];
  for (let t = Math.ceil(dayStart / HOUR) * HOUR; t < end; t += HOUR) out.push(t);
  return out;
}

// ---- Labels --------------------------------------------------------------------------------------------------------------------

/** "3 PM", "12 AM"; the minutes only when the slot is not on a whole hour of the viewer's clock: "5:30 AM". */
export function hourLabel(ms: number): string {
  const d = new Date(ms);
  const h = d.getHours();
  const m = d.getMinutes();
  const minutes = m === 0 ? '' : `:${String(m).padStart(2, '0')}`;
  return `${h % 12 || 12}${minutes} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "Today", "Tomorrow", else "Tue Dec 22". */
export function dayWord(ms: number, now: number): string {
  const diff = Math.round((startOfDay(ms) - startOfDay(now)) / (24 * HOUR));
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  const d = new Date(ms);
  return `${WEEKDAYS[d.getDay()]} ${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

/** The hour, with the day in front unless it is today: "3 PM", "Tomorrow 8 AM". */
export function whenLabel(ms: number, now: number): string {
  return startOfDay(ms) === startOfDay(now) ? hourLabel(ms) : `${dayWord(ms, now)} ${hourLabel(ms)}`;
}

/** The hour with its day always in front: "Today 3 PM". */
export function fullLabel(ms: number, now: number): string {
  return `${dayWord(ms, now)} ${hourLabel(ms)}`;
}

/** "Today 8 PM – Tomorrow 8 AM", or "Today 2 PM – 4 PM" when the block ends on the day it starts. */
export function rangeLabel(start: number, end: number, now: number): string {
  const sameDay = startOfDay(end) === startOfDay(start);
  return `${fullLabel(start, now)} – ${sameDay ? hourLabel(end) : fullLabel(end, now)}`;
}

/**
 * The time in one column of the grid: "10–11 AM", "12–1 PM", with AM or PM once, the end's. Where it changes inside the range (noon,
 * midnight) the mark goes on the start instead: "11 AM–12", "11 PM–12". In a half-hour zone the range does not fit there, so only the
 * start: "10:30 AM".
 */
export function shortRange(start: number, end: number): string {
  const from = new Date(start);
  if (from.getMinutes() || new Date(end).getMinutes()) return hourLabel(start);
  const to = new Date(end).getHours();
  if (from.getHours() < 12 !== to < 12) return `${hourLabel(start)}–${to % 12 || 12}`;
  return `${from.getHours() % 12 || 12}–${hourLabel(end)}`;
}

/** Two clock times with AM or PM once when both share it: "12 – 3 PM", "11 AM – 2 PM". */
export function clockSpan(start: number, end: number): string {
  const from = hourLabel(start);
  const to = hourLabel(end);
  return `${from.slice(-2) === to.slice(-2) ? from.slice(0, -3) : from} – ${to}`;
}

/** The chosen hours as the booking window says them (the day is in its header): the end's day only when they run into another one. */
export function spanLabel(start: number, end: number, now: number): string {
  return startOfDay(start) === startOfDay(end) ? clockSpan(start, end) : `${hourLabel(start)} – ${fullLabel(end, now)}`;
}

export function hoursText(n: number): string {
  return n === 1 ? '1 hour' : `${n} hours`;
}

// ---- Refusals ------------------------------------------------------------------------------------------------------------------

/** The plain sentence for a refusal, in the viewer's zone. `conflict` is the booking in the way, when the server named one. */
export function refusalText(code: RefusalCode, conflict: BookingView | undefined | null, appName: string, now: number): string {
  switch (code) {
    case 'app':
      return 'Pick one of the apps.';
    case 'hours':
      return `A booking is 1 to ${MAX_BLOCK_HOURS} hours.`;
    case 'past':
      return 'That time has already passed.';
    case 'horizon':
      return `You can book up to ${DAYS_AHEAD} days ahead.`;
    case 'conflict':
      return conflict
        ? `${appName} is already booked by ${conflict.name}, ${rangeLabel(conflict.start, bookingEnd(conflict), now)}.`
        : `${appName} is already booked for that time.`;
    case 'gone':
      return 'That booking is already gone.';
    case 'not-yours':
      return 'You can only cancel your own bookings.';
    case 'guest':
      return 'Join with your name to book.';
    case 'read-only':
      return "Bookings can't be changed on this server right now.";
    case 'off':
      return 'Reservations are turned off on this server.';
    case 'limit':
      return 'Too many changes just now, wait a moment and try again.';
    case 'no-answer':
      return 'No answer, try again.';
    case 'offline':
      return 'The connection dropped, try again.';
  }
}

// ---- The glance chips ----------------------------------------------------------------------------------------------------------

/** What a chip may say, longest first; the page uses the first that fits and never cuts a time. */
export interface GlanceWords {
  main: string[];
  sub: string[];
}

/** A day as the end of a phrase: nothing for today, "tomorrow", else "Thu Dec 24" (long) and "Thu" (short). */
function dayPhrases(ms: number, now: number): { long: string; short: string } | null {
  const word = dayWord(ms, now);
  if (word === 'Today') return null;
  const short = WEEKDAYS[new Date(ms).getDay()];
  return { long: word === 'Tomorrow' ? 'tomorrow' : word, short };
}

/**
 * The words on one app's chip right now. Free: `Free`. Busy: `Jordan until 3 PM` (`until tomorrow 8 AM`, then `until Tue 8 AM`, then
 * `Busy until Tue 8 AM` with the name dropped, only where that is shorter), with a
 * second line for when it is free for good: `Free at 5 PM`, or on another day `Free tomorrow 12 PM`, `Free Tue 12 PM`, `Tue 12 PM`.
 */
export function glanceWords(g: Glance, now: number): GlanceWords {
  if (g.state === 'free') return { main: ['Free'], sub: [] };
  const until = dayPhrases(g.until, now);
  const untilTime = hourLabel(g.until);
  const named = until
    ? [`${g.name} until ${until.long} ${untilTime}`, `${g.name} until ${until.short} ${untilTime}`]
    : [`${g.name} until ${untilTime}`];
  // The name goes before any name is cut: "Busy until Tue 12 PM" (a name shorter than that word has nothing to give up).
  const anon = named.map((m) => `Busy${m.slice(g.name.length)}`);
  const main = [...named, ...anon.filter((m) => m.length < named[named.length - 1].length)];
  const free = dayPhrases(g.freeAt, now);
  const freeTime = hourLabel(g.freeAt);
  const sub = free
    ? [`Free ${free.long} ${freeTime}`, `Free ${free.short} ${freeTime}`, `${free.short} ${freeTime}`]
    : [`Free at ${freeTime}`, freeTime];
  return { main, sub };
}
