// The reservation board on the server: the bookings in memory and in data/reservations.json, and the engine that books,
// cancels and lets bookings run out. The rules themselves are shared/reservations.ts; this file only keeps and saves.
//
// The file is written beside the real one and renamed, at once on every change (never debounced: a booking that was
// answered "ok" is on disk), so a crash or a hard stop never loses one and never leaves half a file. Ended bookings are
// dropped at load and by the sweep. A damaged file is moved aside and the board starts empty; a file from a newer build, or
// one that cannot be read at all (permissions, a disk error), is left untouched and the board is read-only for the run.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isUuid } from '../shared/member';
import {
  APP_ID_MAX,
  BOOKING_ID_MAX,
  HOUR,
  MAX_BLOCK_HOURS,
  checkBook,
  checkCancel,
  dropEnded,
  firstName,
  overlaps,
  type Booking,
  type ReservationApp,
} from '../shared/reservations';
import type { BookingView, ReserveRefusal } from '../shared/protocol';
import { cleanName } from './clean-name';
import { RETRY_MS } from './store';

export const RESERVATIONS_FILE = 'reservations.json';
/** The file's version; a larger one was written by a newer build. */
export const RESERVATIONS_VERSION = 1;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
/** A saved booking id: letters, digits, `-` and `_` (a hand edit may not put anything else in it). */
const SAVED_ID = new RegExp(`^[A-Za-z0-9_-]{1,${BOOKING_ID_MAX}}$`);

/** The name the sign-in gives an account without one (server/sign-in.ts); on the board it reads as this. */
const ACCOUNT_PLACEHOLDER = 'shyft colleague';

/** The first name a member books under, from their account's or joined name; a nameless account reads "Colleague". */
export function bookingFirstName(full: string): string {
  return full.trim().toLowerCase() === ACCOUNT_PLACEHOLDER ? 'Colleague' : firstName(full);
}

/** One saved entry, clean, or null when any field breaks the rules a live request is held to. Unknown fields are dropped. */
function readEntry(v: unknown): Booking | null {
  if (!isObj(v)) return null;
  const { id, app, name, owner, start, hours } = v;
  if (typeof id !== 'string' || !SAVED_ID.test(id) || !isText(app, APP_ID_MAX) || !isUuid(owner) || typeof name !== 'string') return null;
  if (typeof start !== 'number' || !Number.isSafeInteger(start) || start < 0 || start % HOUR !== 0) return null;
  if (typeof hours !== 'number' || !Number.isInteger(hours) || hours < 1 || hours > MAX_BLOCK_HOURS) return null;
  const clean = cleanName(name, '');
  if (!clean) return null;
  return { id, app, name: clean, owner, start, hours };
}

/** Only the six fields, whatever else an object carries. */
const toView = (b: Booking): BookingView => ({ id: b.id, app: b.app, name: b.name, start: b.start, hours: b.hours, owner: b.owner });

export class ReservationStore {
  /** Files written since the start (for tests). */
  writes = 0;
  /** What waits to be written after a failed write. */
  private pending: Booking[] | null = null;
  private timer: NodeJS.Timeout | undefined;
  private closed = false;

  private constructor(
    private readonly dir: string,
    /** The file was written by a newer build, or could not be read: it is never written by this run. */
    readonly readOnly: boolean,
  ) {}

  private get file() {
    return path.join(this.dir, RESERVATIONS_FILE);
  }

  /**
   * Reads the board at `now`. Never throws: whatever is wrong with the file, the office still starts (with an empty board,
   * or a read-only one for a newer file).
   */
  static load(dir: string, now: number): { store: ReservationStore; bookings: Booking[] } {
    const file = path.join(dir, RESERVATIONS_FILE);
    try {
      fs.rmSync(`${file}.tmp`, { force: true }); // a write that never finished; the real file is still whole
    } catch {
      // nothing to do: the next write replaces it
    }
    let text: string;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { store: new ReservationStore(dir, false), bookings: [] };
      // The file may be whole (a permission or disk error): never write over it from an empty board.
      console.warn(`Could not read ${RESERVATIONS_FILE}; it is left as it is and bookings cannot be changed until the office restarts:`, (err as Error).message);
      return { store: new ReservationStore(dir, true), bookings: [] };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      return ReservationStore.aside(dir, now, (err as Error).message);
    }
    if (isObj(parsed) && typeof parsed.v === 'number' && Number.isInteger(parsed.v) && parsed.v > RESERVATIONS_VERSION) {
      console.warn(`${RESERVATIONS_FILE} was written by a newer version (v${parsed.v}); it is left as it is and bookings cannot be changed until that version runs again.`);
      return { store: new ReservationStore(dir, true), bookings: [] };
    }
    if (!isObj(parsed) || parsed.v !== RESERVATIONS_VERSION || !Array.isArray(parsed.bookings)) {
      return ReservationStore.aside(dir, now, 'not a reservation board this version can read');
    }

    // Hand edits are the admin's only tool, so a bad, repeated or overlapping entry is skipped, not a reason to lose the rest.
    const read: Booking[] = [];
    const ids = new Set<string>();
    let skipped = 0;
    for (const raw of parsed.bookings) {
      const b = readEntry(raw);
      if (!b || ids.has(b.id) || read.some((k) => k.app === b.app && overlaps(k, b))) {
        skipped++;
        continue;
      }
      ids.add(b.id);
      read.push(b);
    }
    if (skipped) console.warn(`${RESERVATIONS_FILE}: skipped ${skipped} booking${skipped === 1 ? '' : 's'} that broke the board's rules (bad fields, a repeated id or an overlap).`);

    const store = new ReservationStore(dir, false);
    const { kept, ended } = dropEnded(read, now);
    if (ended.length) store.save(kept);
    return { store, bookings: kept };
  }

  private static aside(dir: string, now: number, why: string): { store: ReservationStore; bookings: Booking[] } {
    const aside = `reservations.unreadable-${now}.json`;
    try {
      fs.renameSync(path.join(dir, RESERVATIONS_FILE), path.join(dir, aside));
      console.warn(`Ignoring unreadable ${RESERVATIONS_FILE} (moved to ${aside}); the board starts empty: ${why}`);
    } catch (err) {
      console.warn(`Ignoring unreadable ${RESERVATIONS_FILE}; the board starts empty: ${why} (${(err as Error).message})`);
    }
    return { store: new ReservationStore(dir, false), bookings: [] };
  }

  /** Writes the whole board now. On failure the bookings stay in memory and the write is tried again after RETRY_MS. */
  save(bookings: readonly Booking[]) {
    if (this.readOnly || this.closed) return;
    this.pending = bookings.map(toView);
    this.write(true);
  }

  /** Writes what still waits after a failed write, once, then ignores later saves (on shutdown). */
  close() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.pending) this.write(false);
    this.closed = true;
    this.pending = null;
  }

  private write(retry: boolean) {
    clearTimeout(this.timer);
    this.timer = undefined;
    const bookings = this.pending;
    if (!bookings || this.closed) return;
    const tmp = `${this.file}.tmp`;
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify({ v: RESERVATIONS_VERSION, bookings }));
      fs.renameSync(tmp, this.file);
      this.writes++;
      if (this.pending === bookings) this.pending = null;
    } catch (err) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        // the folder may not even be readable
      }
      console.error(`Could not save the reservation board${retry ? `; trying again in ${RETRY_MS / 1000} s` : ''}:`, (err as Error).message);
      if (retry) {
        this.timer = setTimeout(() => this.write(true), RETRY_MS);
        this.timer.unref?.();
      }
    }
  }
}

export type BookResult = { ok: true; booking: BookingView } | { ok: false; code: ReserveRefusal; conflict?: BookingView };
export type CancelResult = { ok: true } | { ok: false; code: ReserveRefusal };

export interface ReservationBoardOptions {
  apps: readonly ReservationApp[];
  store: ReservationStore;
  bookings: Booking[];
  now: () => number;
}

/** The one judge of the board: conflicts, owner and time window, every change saved before it is answered. */
export class ReservationBoard {
  readonly apps: ReservationApp[];
  private bookings: Booking[];
  private readonly store: ReservationStore;
  private readonly now: () => number;
  private readonly known: Set<string>;

  constructor(opts: ReservationBoardOptions) {
    this.apps = opts.apps.map((a) => ({ id: a.id, name: a.name }));
    this.known = new Set(this.apps.map((a) => a.id));
    this.store = opts.store;
    this.bookings = [...opts.bookings];
    this.now = opts.now;
  }

  get readOnly() {
    return this.store.readOnly;
  }

  /**
   * Books a block for this member under the first name of `displayName`. No sweep here: an ended booking ends on a whole
   * hour no later than the running one and a new one starts at or after it, so they never overlap.
   */
  book(memberId: string, displayName: string, req: { app: string; start: number; hours: number }): BookResult {
    if (this.readOnly) return { ok: false, code: 'read-only' };
    const refused = checkBook(this.bookings, this.apps, req, this.now());
    if (refused) return refused.code === 'conflict' ? { ok: false, code: 'conflict', conflict: toView(refused.conflict) } : { ok: false, code: refused.code };
    const booking: Booking = { id: randomUUID(), app: req.app, name: firstName(displayName), owner: memberId, start: req.start, hours: req.hours };
    this.bookings.push(booking);
    this.store.save(this.bookings);
    return { ok: true, booking: toView(booking) };
  }

  /** Cancels a whole block; only its owner may. */
  cancel(memberId: string, id: string): CancelResult {
    if (this.readOnly) return { ok: false, code: 'read-only' };
    const refused = checkCancel(this.bookings, id, memberId);
    if (refused) return { ok: false, code: refused };
    this.bookings = this.bookings.filter((b) => b.id !== id);
    this.store.save(this.bookings);
    return { ok: true };
  }

  /** Drops what has ended and saves; returns the ids clients knew of (those of apps still in the list). */
  sweep(): string[] {
    if (this.readOnly) return [];
    const { kept, ended } = dropEnded(this.bookings, this.now());
    if (!ended.length) return [];
    const gone = new Set(ended);
    const shown = this.bookings.filter((b) => gone.has(b.id) && this.known.has(b.app)).map((b) => b.id);
    this.bookings = kept;
    this.store.save(kept);
    return shown;
  }

  /** What clients see: bookings of the apps in the list (one of an app no longer listed stays in the file and runs out). */
  views(): BookingView[] {
    return this.bookings.filter((b) => this.known.has(b.app)).map(toView);
  }

  /** Closes the store (writes anything still waiting after a failed write). */
  close() {
    this.store.close();
  }
}
