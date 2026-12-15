// Pointing Rooms: relative sizing sessions run by the server. It works out who stands in which Pointing Room, runs the
// shared rules (shared/pointing.ts) and its clock, saves each session (server/pointing-store.ts) and sends the board only
// to connections inside the room (Principle III). Member ids stay here: messages carry participant keys and names.
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import {
  REFUSAL_TEXT, addImported, applyOp, applyReportOp, carryLeftovers, checkOp, createSession, deleteAt, mayEditReport, participantByMember, presence,
  tick as tickSession, turnClock, type Pid, type PointingSession, type Presence, type RefusalCode,
} from '../shared/pointing';
import { mayOpenReport, pastSummary, reportOf, type PastSummary, type PointingReport } from '../shared/pointing-report';
import { diffView, viewOf, type PointingView } from '../shared/pointing-view';
import type { ServerMsg } from '../shared/protocol';
import type { PointingStore } from './pointing-store';

export interface PointingTimings {
  /** How often the clock runs (turn and host passes, joins after the short stay, empty rooms, 12 h purge). Default 1 s. */
  tickMs?: number;
  /** How often moved-aside files are looked at. Default 1 min. */
  sweepMs?: number;
}

export interface PointingDeps {
  send(id: string, msg: ServerMsg): void;
  /** Sends a message already serialised, so one patch is serialised once for the whole room. */
  sendText(id: string, text: string): void;
  nameOf(id: string): string;
  /** The stable member id: two tabs of one member are one participant. Never sent to anyone. */
  memberOf(id: string): string;
  isGuest(id: string): boolean;
  /** An office admin (may end any session and open any report of the room). */
  isAdmin(id: string): boolean;
  /** Office Arena players are never participants. */
  inArena(id: string): boolean;
  /** The Pointing Rooms in the current layout: room id to room name. */
  rooms(): Map<string, string>;
  now?: () => number;
  timings?: PointingTimings;
  store?: PointingStore | null;
  /** Sessions read from disk at the start. */
  sessions?: PointingSession[];
  newId?: () => string;
}

export type ImportAnswer = { added: number; skipped: number; truncated: number } | { refused: RefusalCode };

interface Live {
  s: PointingSession;
  seq: number;
  view: PointingView;
  /** `"columns":…,"tags":…,"tasks":…` of the view: the big part of a snapshot, rebuilt only when one of them changes. */
  board: string | null;
}

interface Ended {
  s: PointingSession;
  report: PointingReport;
}

const J = JSON.stringify;

export const UNTICKED_NOTE =
  'This room is no longer a Pointing Room. The session was ended and its report saved: tick the room again within 12 hours to open it from the room.';
export const UNTICKED_EMPTY_NOTE = 'This room is no longer a Pointing Room.';

export class PointingEngine {
  /** Room id to the connections inside and when each came in. */
  private inside = new Map<string, Map<string, number>>();
  private where = new Map<string, string>();
  private names = new Map<string, string>();
  private live = new Map<string, Live>();
  private ended = new Map<string, Ended>();
  /**
   * Reports deleted 12 h after End, by id, with their room and the members who took part, so an edit
   * or open names the reason only to someone who could have opened it (at most 1000 kept).
   */
  private expired = new Map<string, { roomId: string; members: Set<string> }>();
  private now: () => number;
  private newId: () => string;
  private lastSweep: number;
  private counters = { boardBuilds: 0, lastTickMs: 0, peakTickMs: 0 };

  constructor(private deps: PointingDeps) {
    this.now = deps.now ?? Date.now;
    this.newId = deps.newId ?? (() => crypto.randomUUID());
    this.lastSweep = this.now();
    for (const s of deps.sessions ?? []) {
      if (s.endedAt !== undefined) this.ended.set(s.id, { s, report: reportOf(s) });
      else this.live.set(s.roomId, { s, seq: 0, view: viewOf(s), board: null });
    }
    this.closeUnticked(deps.rooms());
  }

  get tickMs() {
    return this.deps.timings?.tickMs ?? 1000;
  }

  roomOf(id: string): string | null {
    return this.where.get(id) ?? null;
  }

  /** Load figures: snapshot board texts built, and how long the last and the slowest clock run took. */
  stats() {
    return { ...this.counters, sessions: this.live.size };
  }

  /** `id` stands in Pointing Room `roomId`. False when they cannot take part (not a Pointing Room, or in a match). */
  enter(id: string, roomId: string): boolean {
    if (this.deps.inArena(id)) return false;
    const name = this.deps.rooms().get(roomId);
    if (name === undefined) return false;
    if (this.where.get(id) === roomId) return true;
    if (this.where.has(id)) this.leave(id, true);
    this.names.set(roomId, name);
    let here = this.inside.get(roomId);
    if (!here) this.inside.set(roomId, (here = new Map()));
    here.set(id, this.now());
    this.where.set(id, roomId);
    this.runPresence(roomId, id);
    this.snapshot(id);
    this.sendPast(id);
    return true;
  }

  /** `id` is no longer inside. They get one `room: null` (not when `quiet`: another room's board follows, or they left). */
  leave(id: string, quiet = false) {
    const roomId = this.where.get(id);
    if (roomId === undefined) return;
    this.where.delete(id);
    const here = this.inside.get(roomId);
    here?.delete(id);
    if (here && !here.size) this.inside.delete(roomId);
    if (!quiet) this.deps.send(id, { t: 'pointing', room: null });
    this.runPresence(roomId); // the last one out starts the empty-room clock
  }

  /** The layout changed: rooms no longer ticked end their session (report kept); renamed rooms show the new name. */
  roomsChanged() {
    const rooms = this.deps.rooms();
    for (const [roomId, here] of [...this.inside]) {
      const name = rooms.get(roomId);
      if (name === undefined) {
        const report = this.closeRoom(roomId);
        const note = report ? UNTICKED_NOTE : UNTICKED_EMPTY_NOTE;
        for (const id of here.keys()) {
          if (report && this.mayOpen(report.s, id)) this.sendReport(id, report);
          this.deps.send(id, { t: 'pointingNote', text: note });
          this.deps.send(id, { t: 'pointing', room: null });
          this.where.delete(id);
        }
        this.inside.delete(roomId);
        this.names.delete(roomId);
      } else if (name !== this.names.get(roomId)) {
        this.names.set(roomId, name);
        const l = this.live.get(roomId);
        if (l) this.update(roomId, { ...l.s, roomName: name });
        for (const id of here.keys()) this.snapshot(id);
      }
    }
    this.closeUnticked(rooms);
  }

  /** One op from a browser. Junk is dropped silently; a refusal goes to the sender only. */
  handle(id: string, raw: unknown) {
    const op = checkOp(raw);
    if (!op) return;
    const roomId = this.where.get(id);
    if (roomId === undefined) return this.refuse(id, 'not-in-room');
    const member = this.deps.memberOf(id);
    const now = this.now();
    switch (op.op) {
      case 'new': {
        if (this.live.has(roomId)) return this.refuse(id, 'live-session');
        let from: PointingSession | undefined;
        if (op.carry !== undefined) {
          const why = this.carryRefusal(op.carry, roomId, id, now);
          if (why) return this.refuse(id, why);
          from = this.ended.get(op.carry)!.s;
        }
        const made = createSession({
          id: this.newId(), roomId, roomName: this.deps.rooms().get(roomId) ?? roomId, member,
          name: this.deps.nameOf(id), guest: this.deps.isGuest(id), now,
        });
        if (made.refused) return this.refuse(id, made.refused);
        const fresh = from ? carryLeftovers(made.s, from) : made.s;
        // The creator is listed at once; others already inside long enough join now.
        const p = presence(fresh, this.present(roomId), now);
        this.live.set(roomId, { s: p.s, seq: 0, view: viewOf(p.s, this.playersOf(roomId, p.s)), board: null });
        this.deps.store?.save(p.s);
        for (const c of this.idsIn(roomId)) this.snapshot(c);
        for (const text of p.notes) this.toRoom(roomId, { t: 'pointingNote', text });
        return;
      }
      case 'report': {
        if (this.expired.has(op.id)) return this.refuse(id, this.mayKnowExpired(op.id, roomId, id) ? 'report-expired' : 'no-report');
        const e = this.ended.get(op.id);
        if (!e || e.s.roomId !== roomId || now >= (deleteAt(e.s) ?? 0) || !this.mayOpen(e.s, id)) return this.refuse(id, 'no-report');
        this.sendReport(id, e);
        return;
      }
      case 'scale':
      case 'columnPoints': {
        if (this.live.get(roomId)?.s.id === op.session) return this.refuse(id, 'not-ended');
        if (this.expired.has(op.session)) {
          return this.refuse(id, this.mayKnowExpired(op.session, roomId, id) ? 'report-expired' : 'no-report');
        }
        const e = this.ended.get(op.session);
        if (!e || e.s.roomId !== roomId) return this.refuse(id, 'no-report');
        const r = applyReportOp(e.s, member, op, now);
        if (r.refused) return this.refuse(id, r.refused);
        e.s = r.s;
        e.report = reportOf(r.s);
        this.deps.store?.save(r.s);
        for (const c of this.idsIn(roomId)) {
          if (!this.mayOpen(e.s, c)) continue;
          this.sendReport(c, e);
          this.sendPast(c);
        }
        return;
      }
      case 'sync':
        this.snapshot(id);
        return;
      default: {
        const l = this.live.get(roomId);
        if (!l) return this.refuse(id, 'no-session');
        const r = applyOp(l.s, { member, isAdmin: this.deps.isAdmin(id), name: this.deps.nameOf(id) }, op, now);
        if (r.refused) return this.refuse(id, r.refused);
        if (r.effects.detail) {
          this.deps.send(id, { t: 'pointingDetail', ...r.effects.detail });
          return;
        }
        if (r.effects.ended) return this.end(roomId, r.s);
        if (r.effects.discarded) {
          this.drop(roomId, l.s);
          if (r.effects.note) this.toRoom(roomId, { t: 'pointingNote', text: r.effects.note });
          return;
        }
        this.update(roomId, r.s, { notes: r.effects.note ? [r.effects.note] : [] });
        if (r.effects.comment) this.toRoom(roomId, { t: 'pointingComment', task: r.effects.comment.task, comment: r.effects.comment });
      }
    }
  }

  /** One part of an HTTP import, for the host standing in the room. */
  importRows(id: string, rows: readonly unknown[]): ImportAnswer {
    const roomId = this.where.get(id);
    if (roomId === undefined) return { refused: 'not-in-room' };
    const l = this.live.get(roomId);
    if (!l) return { refused: 'no-session' };
    const r = addImported(l.s, this.deps.memberOf(id), rows);
    if (r.refused) return { refused: r.refused };
    if (r.s !== l.s) this.update(roomId, r.s);
    return { added: r.added, skipped: r.skipped, truncated: r.truncated };
  }

  /** The clock: joins after the short stay, turn and host passes, empty rooms, and reports past their 12 h. */
  tick() {
    const t0 = performance.now();
    const now = this.now();
    for (const [roomId, l] of [...this.live]) {
      const p = presence(l.s, this.present(roomId), now);
      const t = tickSession(p.s, now);
      const notes = [...p.notes, ...t.notes];
      if (t.drop) {
        this.drop(roomId, l.s);
        continue;
      }
      if (t.end) {
        this.end(roomId, t.s);
        continue;
      }
      if (t.s !== l.s || notes.length || p.listed.length) this.update(roomId, t.s, { notes, listed: p.listed });
    }
    const touched = new Set<string>();
    for (const [sid, e] of [...this.ended]) {
      if (now < (deleteAt(e.s) ?? 0)) continue;
      this.ended.delete(sid);
      this.deps.store?.remove(sid);
      this.expired.set(sid, { roomId: e.s.roomId, members: new Set(e.s.participants.map((p) => p.member)) });
      if (this.expired.size > 1000) this.expired.delete(this.expired.keys().next().value!);
      touched.add(e.s.roomId);
    }
    for (const roomId of touched) for (const c of this.idsIn(roomId)) this.sendPast(c);
    if (now - this.lastSweep >= (this.deps.timings?.sweepMs ?? 60_000)) {
      this.lastSweep = now;
      this.deps.store?.sweep(now);
    }
    const ms = performance.now() - t0;
    this.counters.lastTickMs = ms;
    this.counters.peakTickMs = Math.max(this.counters.peakTickMs, ms);
  }

  /** Writes every waiting save and ignores later ones (on shutdown). */
  close() {
    this.deps.store?.close();
  }

  // -------------------------------------------------------------------------------------------------------------------

  private idsIn(roomId: string): string[] {
    return [...(this.inside.get(roomId)?.keys() ?? [])];
  }

  private mayOpen(s: PointingSession, id: string): boolean {
    return mayOpenReport(s, this.deps.memberOf(id), this.deps.isAdmin(id));
  }

  /**
   * Why `id`, inside `roomId`, may not start a session with the tickets left in ended session `sid` (null = they may):
   * it must be this room's newest ended session within its 12 h, and they its host or original host.
   */
  private carryRefusal(sid: string, roomId: string, id: string, now: number): RefusalCode | null {
    if (this.expired.has(sid)) return this.mayKnowExpired(sid, roomId, id) ? 'report-expired' : 'no-report';
    const e = this.ended.get(sid);
    if (!e || e.s.roomId !== roomId || now >= (deleteAt(e.s) ?? 0) || !this.mayOpen(e.s, id)) return 'no-report';
    for (const o of this.ended.values()) {
      if (o !== e && o.s.roomId === roomId && (o.s.endedAt ?? 0) > (e.s.endedAt ?? 0)) return 'no-report';
    }
    return mayEditReport(e.s, this.deps.memberOf(id), now) ? null : 'not-host';
  }

  /** Whether `id`, inside `roomId`, could have opened the expired report `sid` (the same rule as {@link mayOpen}). */
  private mayKnowExpired(sid: string, roomId: string, id: string): boolean {
    const x = this.expired.get(sid);
    return !!x && x.roomId === roomId && (this.deps.isAdmin(id) || x.members.has(this.deps.memberOf(id)));
  }

  /** Members inside the room, each with the time their earliest tab inside came in. */
  private present(roomId: string): Map<string, Presence> {
    const out = new Map<string, Presence>();
    for (const [id, since] of this.inside.get(roomId) ?? []) {
      const member = this.deps.memberOf(id);
      const prev = out.get(member);
      if (!prev || since < prev.since) out.set(member, { name: this.deps.nameOf(id), guest: this.deps.isGuest(id), since });
    }
    return out;
  }

  /** Each participant inside, to the player id of their first tab inside (for the avatar head). */
  private playersOf(roomId: string, s: PointingSession): Map<Pid, string> {
    const pidOf = new Map(s.participants.map((p) => [p.member, p.pid]));
    const out = new Map<Pid, string>();
    for (const id of this.inside.get(roomId)?.keys() ?? []) {
      const pid = pidOf.get(this.deps.memberOf(id));
      if (pid !== undefined && !out.has(pid)) out.set(pid, id);
    }
    return out;
  }

  private runPresence(roomId: string, skip?: string) {
    const l = this.live.get(roomId);
    if (!l) return;
    const p = presence(l.s, this.present(roomId), this.now());
    this.update(roomId, p.s, { notes: p.notes, listed: p.listed, skip });
  }

  /**
   * Makes `next` the room's session: saved if it changed, one patch serialised once for everyone inside (but `skip`,
   * who gets a snapshot instead), then the notes, then a snapshot for each member who just joined the list (their `me`).
   */
  private update(roomId: string, next: PointingSession, o: { notes?: string[]; listed?: string[]; skip?: string } = {}) {
    const l = this.live.get(roomId);
    if (!l) return;
    next = turnClock(l.s, next, this.now());
    if (next !== l.s) {
      l.s = next;
      this.deps.store?.save(next);
    }
    const view = viewOf(next, this.playersOf(roomId, next));
    const patch = diffView(l.view, view);
    l.view = view;
    if (patch) {
      l.seq++;
      if (patch.tasks || patch.removed || patch.columns || patch.tags) l.board = null;
      this.toRoom(roomId, { t: 'pointingPatch', seq: l.seq, patch }, o.skip);
    }
    for (const text of o.notes ?? []) this.toRoom(roomId, { t: 'pointingNote', text });
    if (o.listed?.length) {
      const listed = new Set(o.listed);
      for (const id of this.idsIn(roomId)) if (id !== o.skip && listed.has(this.deps.memberOf(id))) this.snapshot(id);
    }
  }

  /** The session ended (by op, empty room, or untick handled elsewhere): saved as a report, the room gets it and an empty board. */
  private end(roomId: string, s: PointingSession) {
    const prev = this.live.get(roomId)?.s;
    if (prev) s = turnClock(prev, s, this.now()); // the open turn counts up to End
    this.live.delete(roomId);
    const e: Ended = { s, report: reportOf(s) };
    this.ended.set(s.id, e);
    this.deps.store?.save(s);
    const ids = this.idsIn(roomId);
    for (const id of ids) if (this.mayOpen(s, id)) this.sendReport(id, e);
    for (const id of ids) {
      this.snapshot(id);
      this.sendPast(id);
    }
  }

  /** A session that never started (its room stayed empty, or the host discarded it): gone with its file. */
  private drop(roomId: string, s: PointingSession) {
    this.live.delete(roomId);
    this.deps.store?.remove(s.id);
    for (const id of this.idsIn(roomId)) this.snapshot(id);
  }

  /** Ends (started) or drops (never started) the live session of a room that is no longer a Pointing Room. */
  private closeRoom(roomId: string): Ended | null {
    const l = this.live.get(roomId);
    if (!l) return null;
    this.live.delete(roomId);
    if (l.s.startedAt === undefined) {
      this.deps.store?.remove(l.s.id);
      return null;
    }
    const now = this.now();
    const s = turnClock(l.s, { ...l.s, endedAt: now }, now);
    delete s.emptySince;
    const e: Ended = { s, report: reportOf(s) };
    this.ended.set(s.id, e);
    this.deps.store?.save(s);
    return e;
  }

  /** Live sessions in rooms nobody stands in that are no longer Pointing Rooms. */
  private closeUnticked(rooms: Map<string, string>) {
    for (const roomId of [...this.live.keys()]) if (!rooms.has(roomId)) this.closeRoom(roomId);
  }

  private snapshot(id: string) {
    const roomId = this.where.get(id);
    if (roomId === undefined) return;
    const roomName = this.names.get(roomId) ?? roomId;
    const l = this.live.get(roomId);
    if (!l) {
      this.deps.sendText(id, J({ t: 'pointing', room: roomId, roomName, me: null, seq: 0, session: null } satisfies ServerMsg));
      return;
    }
    if (l.board === null) {
      l.board = J({ columns: l.view.columns, tags: l.view.tags, tasks: l.view.tasks }).slice(1, -1);
      this.counters.boardBuilds++;
    }
    const me = participantByMember(l.s, this.deps.memberOf(id))?.pid ?? null;
    this.deps.sendText(
      id,
      `{"t":"pointing","room":${J(roomId)},"roomName":${J(roomName)},"me":${J(me)},"seq":${l.seq},` +
        `"session":{"head":${J(l.view.head)},"participants":${J(l.view.participants)},${l.board}}}`,
    );
  }

  /** One report to one reader who may open it, with `mayEdit` only when they may change it now. */
  private sendReport(id: string, e: Ended) {
    const msg: ServerMsg = mayEditReport(e.s, this.deps.memberOf(id), this.now())
      ? { t: 'pointingReport', report: e.report, mayEdit: true }
      : { t: 'pointingReport', report: e.report };
    this.deps.send(id, msg);
  }

  /** This room's reports the reader may open, newest first; per person, never shared. */
  private sendPast(id: string) {
    const roomId = this.where.get(id);
    if (roomId === undefined) return;
    const now = this.now();
    const past: PastSummary[] = [];
    for (const e of this.ended.values()) {
      if (e.s.roomId !== roomId || now >= (deleteAt(e.s) ?? 0) || !this.mayOpen(e.s, id)) continue;
      const line = pastSummary(e.report);
      if (line) past.push(line);
    }
    past.sort((a, b) => b.endedAt - a.endedAt);
    this.deps.send(id, { t: 'pointingPast', past });
  }

  private toRoom(roomId: string, msg: ServerMsg, skip?: string) {
    const text = J(msg);
    for (const id of this.idsIn(roomId)) if (id !== skip) this.deps.sendText(id, text);
  }

  private refuse(id: string, code: RefusalCode) {
    this.deps.send(id, { t: 'pointingRefused', code, text: REFUSAL_TEXT[code] });
  }
}
