// What this browser knows about the Reservation board: the list the server sent in `welcome`, patched by its `reservation` and
// `reservationsGone` messages, who I book as, and the requests sent but not yet answered. The server decides everything (conflicts, owner,
// window, guests); nothing here changes the list by itself, and nothing here knows a member id: "mine" is `owner` against the member id
// the page already holds. Pattern: src/pointing/client.ts.
import type { BookingView, ClientMsg, ReservationsWelcome, ServerMsg } from '../../shared/protocol';
import { bookingEnd, type ReservationApp } from '../../shared/reservations';
import type { RefusalCode } from './time';

/** A request that gets no answer in this long is given up on ("No answer, try again"); a late answer is ignored. */
export const ANSWER_MS = 5_000;
/** The largest request number the server reads (shared/reservations.ts `REQ_MAX`); numbers start over after it. */
const REQ_LIMIT = 2 ** 31 - 1;

type ReserveMsg = Extract<ClientMsg, { t: 'reserve' }>;
type ResultMsg = Extract<ServerMsg, { t: 'reserveResult' }>;

/** How a book or cancel ended: it worked (`id` is the booking), or why not (`conflict` is the booking in the way, when there is one). */
export type ReserveOutcome = { ok: true; id: string } | { ok: false; code: RefusalCode; conflict?: BookingView };

export class ReservationClient {
  /** The welcome carried the board (false when the server has it turned off, or before the first welcome). */
  enabled = false;
  apps: ReservationApp[] = [];
  /** The first name I book as; null for a guest, who can look but not book. */
  me: string | null = null;
  /** The saved board is from a newer version: shown, nothing can be changed this run. */
  readOnly = false;
  /** Called after anything on screen may have changed (a welcome, a booking, a cancel); not for a request's own answer. */
  onChange: () => void = () => {};

  private all: BookingView[] = [];
  private pending = new Map<number, { resolve: (o: ReserveOutcome) => void; timer: ReturnType<typeof setTimeout> }>();
  private nextReq = 1;

  constructor(private deps: { send(m: ReserveMsg): void; now?: () => number }) {}

  /** Office (server) time when the host page gave a clock, else this device's. */
  now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  /** Whether I may book or cancel: I have a name and the board is not read-only. */
  get canBook(): boolean {
    return this.enabled && this.me !== null && !this.readOnly;
  }

  /** The bookings that have not ended (one that ended at this very moment is already gone). */
  get bookings(): BookingView[] {
    const now = this.now();
    return this.all.filter((b) => bookingEnd(b) > now);
  }

  /** A welcome (the first, or after a reconnect) replaces everything; requests still waiting fail at once. `undefined` = the board is off. */
  fromWelcome(w: ReservationsWelcome | undefined) {
    this.failAll('offline');
    this.enabled = w !== undefined;
    this.apps = w ? w.apps.map((a) => ({ ...a })) : [];
    this.all = w ? w.bookings.map((b) => ({ ...b })) : [];
    this.me = w ? w.me : null;
    this.readOnly = w?.readOnly === true;
    this.onChange();
  }

  /** A booking someone made (also mine, which the server sends to everyone). */
  onBooking(b: BookingView) {
    if (!this.enabled) return;
    const at = this.all.findIndex((x) => x.id === b.id);
    if (at >= 0) this.all[at] = { ...b };
    else this.all.push({ ...b });
    this.onChange();
  }

  /** Bookings that were cancelled or have ended. */
  onGone(ids: readonly string[]) {
    if (!this.enabled) return;
    const gone = new Set(ids);
    const left = this.all.filter((b) => !gone.has(b.id));
    if (left.length === this.all.length) return;
    this.all = left;
    this.onChange();
  }

  /** The answer to one of my requests; one nobody waits for any more (it timed out, or a new welcome came) is ignored. */
  onResult(msg: ResultMsg) {
    const p = this.pending.get(msg.req);
    if (!p) return;
    this.pending.delete(msg.req);
    clearTimeout(p.timer);
    p.resolve(msg.ok ? { ok: true, id: msg.id } : { ok: false, code: msg.code, ...(msg.conflict ? { conflict: msg.conflict } : {}) });
  }

  /** The connection dropped: what was asked will never be answered. */
  onDisconnect() {
    this.failAll('offline');
  }

  /** Books a block of whole UTC hours. A guest, a read-only board and a board that is off are refused here without asking. */
  book(app: string, start: number, hours: number): Promise<ReserveOutcome> {
    const no = this.blocked();
    if (no) return Promise.resolve({ ok: false, code: no });
    return this.ask((req) => ({ t: 'reserve', op: 'book', app, start, hours, req }));
  }

  /** Cancels my whole block. */
  cancel(id: string): Promise<ReserveOutcome> {
    const no = this.blocked();
    if (no) return Promise.resolve({ ok: false, code: no });
    return this.ask((req) => ({ t: 'reserve', op: 'cancel', id, req }));
  }

  /** Whether a request is still waiting for its answer (the button shows "pending"). */
  get busy(): boolean {
    return this.pending.size > 0;
  }

  private blocked(): 'off' | 'guest' | 'read-only' | null {
    if (!this.enabled) return 'off';
    if (this.me === null) return 'guest';
    if (this.readOnly) return 'read-only';
    return null;
  }

  private ask(make: (req: number) => ReserveMsg): Promise<ReserveOutcome> {
    const req = this.nextReq;
    this.nextReq = req >= REQ_LIMIT ? 1 : req + 1;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(req)) resolve({ ok: false, code: 'no-answer' });
      }, ANSWER_MS);
      this.pending.set(req, { resolve, timer });
      this.deps.send(make(req));
    });
  }

  private failAll(code: 'offline') {
    const waiting = [...this.pending.values()];
    this.pending.clear();
    for (const p of waiting) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, code });
    }
  }
}
