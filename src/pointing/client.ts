// What this browser knows about the Pointing Room it stands in: the board the server last sent, patched by sequence number,
// my own participant key, the last refusal and note, details on demand, and the "placing…" marks of drops sent but not
// yet answered. The server decides everything; nothing here changes the board by itself, and nothing here knows a member id.
import type { Comment, Pid, PointingOp, RefusalCode, TaskExtra } from '../../shared/pointing';
import type { PastSummary, PointingReport } from '../../shared/pointing-report';
import { applyPatch, type PointingPatch, type PointingView } from '../../shared/pointing-view';
import type { PointingClientMsg, PointingServerMsg } from '../../shared/protocol';

/** At most one `sync` this often (the server allows six a minute), and one more this often until a snapshot comes. */
export const SYNC_RETRY_MS = 10_000;
/** A "placing…" mark lasts this long at most: a drop that changes nothing, or that the server drops silently, sends no answer. */
export const PENDING_MS = 3_000;
/** A report this soon before `room: null` means the room stopped being a Pointing Room while the session was on screen. */
export const REPORT_BURST_MS = 1_000;

export type ChangeKind = 'board' | 'refused' | 'note' | 'detail' | 'comment' | 'report' | 'past' | 'left' | 'left-with-report';

export interface TaskDetail {
  description: string;
  extra: TaskExtra;
  comments: Comment[];
}

/** What the board shows after a session ended in front of this person: still inside the room, or read-only after the room closed. */
export type EndedHere = 'in-room' | 'left';

/** Which results are on screen: the session that ended here, the same one read-only after the room closed, or an older one opened by id. */
export type ResultsMode = 'ended-here' | 'left' | 'past';

/** The results on screen, with whether this person may change them (the server decides; the host only). */
export interface ResultsState {
  mode: ResultsMode;
  report: PointingReport;
  mayEdit: boolean;
}

export class PointingClient {
  room: string | null = null;
  /** The snapshot's own room name (the session head's can be older after a rename). */
  roomName = '';
  /** My participant key, null until the server lists me. */
  me: Pid | null = null;
  seq = 0;
  view: PointingView | null = null;
  past: PastSummary[] = [];
  /** The report of the session that is, or was last, live here (its id is `endedId` after End). */
  report: PointingReport | null = null;
  /** Whether the server let this person change `report` (host only, within its 12 hours). */
  mayEdit = false;
  detail = new Map<string, TaskDetail>();
  refusal: { code: RefusalCode; text: string; at: number } | null = null;
  note: { text: string; at: number } | null = null;
  /** A sequence gap was noticed: patches are ignored until the snapshot that answers the `sync`. */
  catchingUp = false;
  endedHere: EndedHere | null = null;
  onChange: (kind: ChangeKind, task?: string) => void = () => {};

  private pending = new Map<string, number>();
  private lastSyncAt: number | null = null;
  private reportAt = 0;
  /** The id of the session that ended in front of this person. */
  private endedId: string | null = null;
  /** This visit's walk-in has been handled (a session was live, one ended, or the newest past report was asked for): not again. */
  private walkInDone = false;
  /** The past list belongs to the room I am in (the server sends it right after each snapshot). */
  private pastFresh = false;
  /** The past report asked for on walking in, until it arrives or is refused. */
  private walkInId: string | null = null;
  /** An older session's results opened by id: asked for, then shown when its own report arrives. */
  private pastId: string | null = null;
  private pastReport: PointingReport | null = null;
  private pastMayEdit = false;

  constructor(private deps: { send(m: PointingClientMsg): void; now?: () => number }) {}

  /** Office (server) time when the host page gave a clock, else this device's. */
  now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  get inRoom(): boolean {
    return this.room !== null;
  }

  /** The report of the session that ended in front of this person, once it has arrived. */
  get endedReport(): PointingReport | null {
    return this.endedId !== null && this.report?.id === this.endedId ? this.report : null;
  }

  /** The results of the session that ended in front of this person (never an opened past one), once its report has arrived. */
  get endedResults(): ResultsState | null {
    const report = this.endedReport;
    if (!report || !this.endedHere) return null;
    const left = this.endedHere === 'left';
    return { mode: left ? 'left' : 'ended-here', report, mayEdit: !left && this.mayEdit };
  }

  /** The results on screen: an opened past session over the rest, else the one that ended here. */
  get results(): ResultsState | null {
    if (this.pastId !== null && this.pastReport?.id === this.pastId) return { mode: 'past', report: this.pastReport, mayEdit: this.pastMayEdit };
    return this.endedResults;
  }

  /** Asks for one of this room's past reports; it shows when that report (and no other) arrives. */
  openPast(id: string) {
    this.pastId = id;
    if (this.pastReport?.id !== id) {
      this.pastReport = null;
      this.pastMayEdit = false;
    }
    this.act({ op: 'report', id });
    this.onChange('report');
  }

  /** Back to the board. */
  closePast() {
    if (this.pastId === null) return;
    this.dropPast();
    this.onChange('report');
  }

  private dropPast() {
    this.pastId = null;
    this.pastReport = null;
    this.pastMayEdit = false;
  }

  /** One op for the room I stand in. Nothing changes on screen until the server answers. */
  act(op: PointingOp) {
    this.deps.send({ t: 'pointing', ...op });
  }

  onMessage(msg: PointingServerMsg) {
    switch (msg.t) {
      case 'pointing':
        if (msg.room === null) this.left();
        else this.snapshot(msg.room, msg.roomName, msg.me, msg.seq, msg.session);
        return;
      case 'pointingPatch':
        this.patch(msg.seq, msg.patch);
        return;
      case 'pointingPast':
        this.past = msg.past;
        this.pastFresh = true;
        this.walkIn();
        this.onChange('past'); // Recent sessions and "New session with N tickets left" are drawn from this list
        return;
      case 'pointingDetail':
        this.detail.set(msg.task, { description: msg.description, extra: msg.extra, comments: msg.comments });
        this.onChange('detail', msg.task);
        return;
      case 'pointingComment': {
        const d = this.detail.get(msg.task);
        if (d && !d.comments.some((c) => c.id === msg.comment.id)) d.comments = [...d.comments, msg.comment];
        this.onChange('comment', msg.task);
        return;
      }
      case 'pointingReport': {
        // A report replaces what is on screen only for the same session: a host's edit is sent to everyone inside, and
        // a past report is opened by id, so one for A may arrive while B is shown.
        const id = msg.report.id;
        let took = false;
        if (id === this.pastId) {
          this.pastReport = msg.report;
          this.pastMayEdit = msg.mayEdit === true;
          took = true;
        }
        if (id === this.view?.head.id || id === this.endedId || id === this.report?.id) {
          // The report that answers the walk-in is not one that just ended in front of me: it is not stamped.
          if (id === this.walkInId) this.walkInId = null;
          else this.reportAt = this.now();
          this.report = msg.report;
          this.mayEdit = msg.mayEdit === true;
          took = true;
        }
        if (took) this.onChange('report');
        return;
      }
      case 'pointingRefused':
        // The report that was asked for is gone or never was: stop waiting for it.
        if (this.pastId !== null && this.pastReport === null && (msg.code === 'no-report' || msg.code === 'report-expired')) this.dropPast();
        if (this.walkInId !== null && this.report?.id !== this.walkInId && (msg.code === 'no-report' || msg.code === 'report-expired')) {
          // The results of the walk-in could not be opened: back to "No session yet".
          this.walkInId = null;
          this.endedId = null;
          this.endedHere = null;
        }
        this.pending.clear();
        this.refusal = { code: msg.code, text: msg.text, at: this.now() };
        this.onChange('refused');
        return;
      case 'pointingNote':
        this.note = { text: msg.text, at: this.now() };
        this.onChange('note');
        return;
    }
  }

  private snapshot(room: string, roomName: string, me: Pid | null, seq: number, session: PointingView | null) {
    const before = this.view;
    if (room !== this.room) {
      this.walkInDone = false;
      this.pastFresh = false;
      this.walkInId = null;
    }
    if (session || (before && room === this.room)) this.walkInDone = true; // a live session, or one that was here and is gone: the walk-in does not apply
    if (room !== this.room || (session && session.head.id !== before?.head.id)) {
      this.detail.clear();
      this.dropPast(); // another room, or a new session has begun: the live board matters more than an old report
    }
    if (before && !session) {
      // A session that had started and is gone: it ended. One that never started was discarded (or dropped), which is not an end.
      if (before.head.startedAt !== undefined && room === this.room) {
        this.endedId = before.head.id;
        this.endedHere = 'in-room';
      } else {
        this.endedId = null;
        this.endedHere = null;
      }
      this.detail.clear();
    } else if (session || room !== this.room) {
      this.endedId = null;
      this.endedHere = null;
    }
    this.room = room;
    this.roomName = roomName;
    this.me = me;
    this.seq = seq;
    this.view = session;
    this.catchingUp = false;
    this.pending.clear();
    this.walkIn();
    this.onChange('board');
  }

  /**
   * Walking into a room with no live session: the newest past report (the server lists only those I may open) is the
   * session that ended in front of me, so its results show as they do for someone who stayed. Once per visit.
   */
  private walkIn() {
    if (this.room === null || this.view !== null || this.walkInDone || !this.pastFresh || this.endedId !== null) return;
    const newest = this.past[0];
    if (!newest) return;
    this.walkInDone = true;
    this.walkInId = newest.id;
    this.endedId = newest.id;
    this.endedHere = 'in-room';
    this.act({ op: 'report', id: newest.id });
  }

  private patch(seq: number, patch: PointingPatch) {
    if (this.room === null) return; // nothing to patch: the snapshot has not come
    if (this.catchingUp) return;
    if (!this.view || seq !== this.seq + 1) {
      this.catchingUp = true;
      this.requestSync();
      this.onChange('board');
      return;
    }
    this.view = applyPatch(this.view, patch);
    this.seq = seq;
    for (const t of patch.tasks ?? []) this.pending.delete(t.id);
    for (const id of patch.removed ?? []) this.pending.delete(id);
    this.onChange('board');
  }

  private requestSync() {
    const now = this.now();
    if (this.lastSyncAt !== null && now - this.lastSyncAt < SYNC_RETRY_MS) return;
    this.lastSyncAt = now;
    this.deps.send({ t: 'pointing', op: 'sync' });
  }

  /** `room: null`: the board closes, unless the session that was on screen has just ended with its report (room unticked). */
  private left() {
    const id = this.view?.head.id ?? this.endedId;
    const keep = id !== null && this.report?.id === id && this.now() - this.reportAt <= REPORT_BURST_MS;
    this.clear();
    if (keep) {
      this.endedId = id;
      this.endedHere = 'left';
      this.onChange('left-with-report');
    } else {
      this.onChange('left');
    }
  }

  private clear() {
    this.room = null;
    this.roomName = '';
    this.me = null;
    this.seq = 0;
    this.view = null;
    this.catchingUp = false;
    this.lastSyncAt = null;
    this.endedHere = null;
    this.endedId = null;
    this.walkInDone = false;
    this.pastFresh = false;
    this.walkInId = null;
    this.dropPast();
    this.pending.clear();
    this.detail.clear();
  }

  /** The connection was lost: forget the board (the server sends a fresh snapshot after reconnecting). */
  reset() {
    this.clear();
    this.report = null;
    this.mayEdit = false;
    this.past = [];
    this.refusal = null;
    this.note = null;
    this.onChange('left');
  }

  /** The person closed the read-only summary kept after the room stopped being a Pointing Room. */
  closeEnded() {
    this.endedHere = null;
    this.endedId = null;
    this.walkInId = null;
    this.onChange('left');
  }

  // ------------------------------------------------------------------------------------------------ "placing…" marks

  markPending(task: string, now = this.now()) {
    this.pending.set(task, now);
  }

  isPending(task: string, now = this.now()): boolean {
    const at = this.pending.get(task);
    return at !== undefined && now - at < PENDING_MS;
  }

  /** Called a few times a second: lets "placing…" marks run out and asks again for a snapshot that has not come. */
  tick() {
    const now = this.now();
    let expired = false;
    for (const [task, at] of this.pending) {
      if (now - at >= PENDING_MS) {
        this.pending.delete(task);
        expired = true;
      }
    }
    if (this.catchingUp) this.requestSync();
    if (expired) this.onChange('board');
  }
}
