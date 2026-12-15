// Pointing Room rules that need no timers and no I/O: the session model, its limits, the point scales, the ops people
// send and how they are checked, turns, host powers, the board and the reducer that applies an op.
// The server decides with these (server/pointing.ts) and passes the time in; nothing here reads the clock or mints uuids.

import { clampImportRow, cleanLine, cleanText, importRows, type ImportRow } from './pointing-csv';
import { SAMPLE_CSV } from './pointing-samples';

// ---------------------------------------------------------------------------------------------------------------------
// Model

/** A participant key inside one session (`p1`, `p2`, …). Opaque: it never says who the member is. */
export type Pid = string;

export type ScaleId = 'fibonacci' | 'powers_of_2' | 'tshirt' | 'linear';

export const TAG_COLORS = ['yellow', 'green', 'red', 'blue', 'purple', 'orange', 'pink', 'cyan'] as const;
export type TagColor = (typeof TAG_COLORS)[number];

export interface Participant {
  pid: Pid;
  /** The office member id. Server only: never put it in a message. */
  member: string;
  /** The office name when last seen inside the room. */
  name: string;
  guest: boolean;
  joinedAt: number;
  /** Left out of the turn rotation. */
  skipped: boolean;
  /** Set while the person is out of the room (after Start, and for the host before Start). */
  awaySince?: number;
  /** Turn time so far, in ms (counted by the server with `turnClock`). Missing = 0. */
  turnMs?: number;
}

export interface TaskExtra {
  estimate: string;
  project: string;
  assignee: string;
}

export interface Task {
  /** Minted by the server (`t<n>`). */
  id: string;
  /** The ticket key shown on the card (Jira or Linear id); duplicates allowed. */
  key: string;
  title: string;
  description: string;
  issueType: string;
  status: string;
  priority: string;
  extra: TaskExtra;
  /** The column the task sits in, or null while it waits in the queue. */
  column: string | null;
  /** Place in the queue (lower = nearer the top). */
  order: number;
  /** Who placed it last, and when (column tasks only). */
  by?: Pid;
  at?: number;
  tag?: string;
}

export interface Column {
  /** Minted by the server (`c<n>`). */
  id: string;
  /** Sort key; new columns go between their neighbours. */
  order: number;
  /** The host's own points for this column on the report. */
  points?: number;
}

export interface Tag {
  id: string;
  name: string;
  color: TagColor;
  builtin: boolean;
}

export interface Comment {
  id: string;
  task: string;
  by: Pid;
  /** The writer's office name when it was written (the server's, never the browser's). */
  name: string;
  text: string;
  at: number;
}

export interface PointingSession {
  v: 1;
  /** A uuid minted by the server. */
  id: string;
  roomId: string;
  roomName: string;
  /** Who holds the host powers now: the original host or a stand-in. */
  host: Pid;
  /** The original host. Set by `new`; changed only when the original host hands host over on purpose. */
  hostHome: Pid;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  /** Since when nobody has been inside the room. */
  emptySince?: number;
  turn: Pid | null;
  /** Server time the turn holder's running clock started; set only while `turnCounting` names someone. */
  turnSince?: number;
  stackMode: boolean;
  scale: ScaleId;
  jiraBase: string;
  /** Counter for every id this session mints. */
  next: number;
  participants: Participant[];
  tasks: Task[];
  columns: Column[];
  tags: Tag[];
  comments: Comment[];
}

// ---------------------------------------------------------------------------------------------------------------------
// Limits and timings

export const LIMITS = {
  key: 50,
  title: 500,
  description: 5000,
  comment: 5000,
  tagName: 50,
  customTags: 20,
  tasks: 500,
  commentsPerTask: 50,
  commentsPerSession: 1000,
  jiraUrl: 2048,
  issueType: 50,
  status: 50,
  priority: 50,
  estimate: 20,
  project: 100,
  assignee: 100,
  importRows: 500,
  importPartRows: 100,
  /** One import part, counted in bytes of its JSON. */
  importPartBytes: 1_000_000,
  /** Highest gap index, queue index and id length a client may name. */
  gap: 500,
  points: 9999,
  id: 32,
} as const;

export const TIMINGS = {
  /** The turn passes once its holder has been out of the room this long. */
  AWAY_TURN_MS: 10_000,
  /** Host passes once the host has been out of the room this long. ASSUMPTION: the ruling names no delay. */
  HOST_AWAY_MS: 120_000,
  /** An empty room ends a started session (report kept) or drops an unstarted one. */
  IDLE_END_MS: 900_000,
  /** Ended sessions and their reports are deleted this long after End. */
  RETENTION_MS: 12 * 3600_000,
  /** ASSUMPTION: someone new joins the list after this long inside the room (0 = at once). */
  JOIN_DWELL_MS: 3_000,
} as const;

// ---------------------------------------------------------------------------------------------------------------------
// Scales

export const SCALES: Record<ScaleId, readonly number[]> = {
  fibonacci: [1, 2, 3, 5, 8, 13, 21, 34, 55, 89],
  powers_of_2: [1, 2, 4, 8, 16, 32, 64, 128, 256, 512],
  tshirt: [1, 2, 3, 5, 8, 13],
  linear: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
};

export const SCALE_IDS = Object.keys(SCALES) as ScaleId[];

/** Highest position the scales compute; Fibonacci stays finite well past it and no board has this many columns. */
const MAX_INDEX = 1000;

/** Points of the column at `index` (0-based). Past the list the last value repeats, except Fibonacci, which extends. */
export function scaleValue(scale: ScaleId, index: number): number {
  const values = SCALES[scale] ?? SCALES.fibonacci;
  const i = Number.isFinite(index) && index > 0 ? Math.min(Math.floor(index), MAX_INDEX) : 0;
  if (i < values.length) return values[i];
  if (scale !== 'fibonacci') return values[values.length - 1];
  let a = values[values.length - 2];
  let b = values[values.length - 1];
  for (let k = values.length; k <= i; k++) [a, b] = [b, a + b];
  return b;
}

/** The board heading of the column at `index`: its Fibonacci value. */
export const columnLabel = (index: number): string => String(scaleValue('fibonacci', index));

// ---------------------------------------------------------------------------------------------------------------------
// Tags

export const BUILTIN_TAGS: readonly Tag[] = [
  { id: 'ready-for-dev', name: 'Ready for Dev', color: 'green', builtin: true },
  { id: 'needs-updates', name: 'Needs Updates', color: 'yellow', builtin: true },
  { id: 'blocked', name: 'Blocked', color: 'red', builtin: true },
];

/** The tag every new task gets. */
export const DEFAULT_TAG = 'ready-for-dev';

// ---------------------------------------------------------------------------------------------------------------------
// Jira link

/** `<base>/browse/<key>` for an http(s) base of at most 2048 characters, else null. */
export function jiraLink(base: string, key: string): string | null {
  const b = typeof base === 'string' ? base.trim() : '';
  const k = typeof key === 'string' ? key.trim() : '';
  if (!b || !k || b.length > LIMITS.jiraUrl) return null;
  let u: URL;
  try {
    u = new URL(b);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  const root = `${u.origin}${u.pathname}`.replace(/\/+$/, '');
  return `${root}/browse/${encodeURIComponent(k)}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Ops: what a browser may ask for

export type MoveTarget = { column: string } | { gap: number } | { queue: true; index?: number };

export type PointingOp =
  /** `carry`: an ended session of this room whose tickets left in the queue start the new session (its host only). */
  | { op: 'new'; carry?: string }
  | { op: 'start' }
  | { op: 'end' }
  /** Throws away a session that never started (host or office admin). */
  | { op: 'discard' }
  | { op: 'host'; to: Pid }
  | { op: 'skipPerson'; p: Pid; skipped: boolean }
  | { op: 'endTurn' }
  | { op: 'skipTask' }
  | { op: 'stack'; on: boolean }
  | { op: 'jira'; url: string }
  /** Report only: acts on the saved report of the ended session `session`. */
  | { op: 'scale'; session: string; scale: ScaleId }
  /** Report only: the host's own points for one column of the ended session `session` (null = back to the scale). */
  | { op: 'columnPoints'; session: string; column: string; points: number | null }
  | { op: 'move'; task: string; to: MoveTarget }
  | { op: 'addTask'; key: string; title: string; description?: string }
  | { op: 'deleteTask'; task: string }
  | { op: 'samples' }
  | { op: 'tag'; task: string; tag: string | null }
  | { op: 'newTag'; name: string; color: TagColor; task?: string }
  | { op: 'deleteTag'; tag: string }
  | { op: 'comment'; task: string; text: string }
  | { op: 'detail'; task: string }
  | { op: 'sync' }
  | { op: 'report'; id: string };

export type OpName = PointingOp['op'];

const ID_RE = /^[a-z0-9-]{1,32}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A task, column, tag or participant id: at most 32 characters of `a-z`, `0-9` and `-`. */
export const isId = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v);
/** A session id: a lowercase uuid. */
export const isSessionId = (v: unknown): v is string => typeof v === 'string' && v.length === 36 && UUID_RE.test(v);

const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const isColor = (v: unknown): v is TagColor => typeof v === 'string' && (TAG_COLORS as readonly string[]).includes(v);
const isScale = (v: unknown): v is ScaleId => typeof v === 'string' && Object.hasOwn(SCALES, v);

function checkTarget(raw: unknown): MoveTarget | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const t = raw as Record<string, unknown>;
  const kinds = ['column', 'gap', 'queue'].filter((k) => k in t);
  if (kinds.length !== 1) return null;
  if (kinds[0] === 'column') return isId(t.column) ? { column: t.column } : null;
  if (kinds[0] === 'gap') return isInt(t.gap, 0, LIMITS.gap) ? { gap: t.gap } : null;
  if (t.queue !== true) return null;
  if (t.index === undefined) return { queue: true };
  return isInt(t.index, 0, LIMITS.gap) ? { queue: true, index: t.index } : null;
}

/** Checks and cleans an op from the wire: a fresh object with only the known fields, or null when it is unusable. */
export function checkOp(raw: unknown): PointingOp | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  switch (r.op) {
    case 'new':
      if (r.carry === undefined) return { op: 'new' };
      return isSessionId(r.carry) ? { op: 'new', carry: r.carry } : null;
    case 'start':
    case 'end':
    case 'discard':
    case 'endTurn':
    case 'skipTask':
    case 'samples':
    case 'sync':
      return { op: r.op };
    case 'host':
      return isId(r.to) ? { op: 'host', to: r.to } : null;
    case 'skipPerson':
      return isId(r.p) && typeof r.skipped === 'boolean' ? { op: 'skipPerson', p: r.p, skipped: r.skipped } : null;
    case 'stack':
      return typeof r.on === 'boolean' ? { op: 'stack', on: r.on } : null;
    case 'jira': {
      if (typeof r.url !== 'string') return null;
      const url = r.url.trim();
      if (url === '') return { op: 'jira', url };
      return jiraLink(url, 'X') ? { op: 'jira', url } : null;
    }
    case 'scale':
      return isSessionId(r.session) && isScale(r.scale) ? { op: 'scale', session: r.session, scale: r.scale } : null;
    case 'columnPoints':
      return isSessionId(r.session) && isId(r.column) && (r.points === null || isInt(r.points, 0, LIMITS.points))
        ? { op: 'columnPoints', session: r.session, column: r.column, points: r.points }
        : null;
    case 'move': {
      const to = checkTarget(r.to);
      return isId(r.task) && to ? { op: 'move', task: r.task, to } : null;
    }
    case 'addTask': {
      const key = cleanLine(r.key, LIMITS.key);
      const title = cleanLine(r.title, LIMITS.title);
      if (!key || !title) return null;
      if (r.description === undefined) return { op: 'addTask', key, title };
      if (typeof r.description !== 'string') return null;
      return { op: 'addTask', key, title, description: cleanText(r.description, LIMITS.description) };
    }
    case 'deleteTask':
    case 'detail':
      return isId(r.task) ? { op: r.op, task: r.task } : null;
    case 'tag':
      return isId(r.task) && (r.tag === null || isId(r.tag)) ? { op: 'tag', task: r.task, tag: r.tag } : null;
    case 'newTag': {
      const name = cleanLine(r.name, LIMITS.tagName);
      if (!name || !isColor(r.color)) return null;
      if (r.task === undefined) return { op: 'newTag', name, color: r.color };
      return isId(r.task) ? { op: 'newTag', name, color: r.color, task: r.task } : null;
    }
    case 'deleteTag':
      return isId(r.tag) ? { op: 'deleteTag', tag: r.tag } : null;
    case 'comment': {
      const text = cleanText(r.text, LIMITS.comment);
      return isId(r.task) && text ? { op: 'comment', task: r.task, text } : null;
    }
    case 'report':
      return isSessionId(r.id) ? { op: 'report', id: r.id } : null;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Refusals

export type RefusalCode =
  | 'not-in-room'
  | 'rate'
  | 'not-host'
  | 'not-your-turn'
  | 'not-top'
  | 'not-started'
  | 'ended'
  | 'already-started'
  | 'nobody-active'
  | 'no-such-task'
  | 'no-such-column'
  | 'no-such-person'
  | 'no-such-tag'
  | 'task-cap'
  | 'tag-cap'
  | 'comment-cap'
  | 'session-comment-cap'
  | 'builtin-tag'
  | 'guest-host'
  | 'not-ended'
  | 'not-listed'
  | 'report-expired'
  | 'no-session'
  | 'live-session'
  | 'no-report';

const seconds = (ms: number): string => {
  const n = Math.round(ms / 100) / 10;
  return `${n} second${n === 1 ? '' : 's'}`;
};

/** One plain-words line per refusal, shown to the person who was refused. */
export const REFUSAL_TEXT: Record<RefusalCode, string> = {
  'not-in-room': 'Walk into the Pointing Room to use its board.',
  rate: 'Too many changes at once. Wait a moment and try again.',
  'not-host': 'Only the host can do that.',
  'not-your-turn': 'It is not your turn.',
  'not-top': 'Only the top ticket of the queue can be moved.',
  'not-started': 'The session has not started yet.',
  ended: 'The session has ended.',
  'already-started': 'The session has already started.',
  'nobody-active': 'Nobody is taking turns. Turn at least one person back on.',
  'no-such-task': 'That ticket is no longer on the board.',
  'no-such-column': 'That column is no longer on the board.',
  'no-such-person': 'That person is not in the session or not in the room.',
  'no-such-tag': 'That tag no longer exists.',
  'task-cap': `A session holds at most ${LIMITS.tasks} tickets.`,
  'tag-cap': `A session holds at most ${LIMITS.customTags} tags of its own.`,
  'comment-cap': `A ticket holds at most ${LIMITS.commentsPerTask} comments.`,
  'session-comment-cap': `This session holds at most ${LIMITS.commentsPerSession} comments.`,
  'builtin-tag': 'The built-in tags cannot be deleted.',
  'guest-host': 'Guests cannot host a session.',
  'not-ended': 'The report can be changed once the session has ended.',
  'not-listed': TIMINGS.JOIN_DWELL_MS > 0 ? `You join the session after ${seconds(TIMINGS.JOIN_DWELL_MS)} in the room.` : 'You join the session as soon as you are in the room.',
  'report-expired': 'This report is more than 12 hours old and can no longer be changed.',
  'no-session': 'There is no session in this room yet.',
  'live-session': 'This room already has a session.',
  'no-report': 'That report cannot be opened here.',
};

// ---------------------------------------------------------------------------------------------------------------------
// Turns, host powers and the board

const byJoin = (s: PointingSession): Participant[] =>
  s.participants
    .map((p, i) => ({ p, i }))
    .sort((a, b) => a.p.joinedAt - b.p.joinedAt || a.i - b.i)
    .map((x) => x.p);

const isAway = (p: Participant) => p.awaySince !== undefined;

export const participantOf = (s: PointingSession, pid: Pid | null): Participant | undefined =>
  pid === null ? undefined : s.participants.find((p) => p.pid === pid);
export const participantByMember = (s: PointingSession, member: string): Participant | undefined =>
  s.participants.find((p) => p.member === member);

/** Who takes turns, in turn order: participants by join time, minus skipped and away people. */
export const rotation = (s: PointingSession): Pid[] =>
  byJoin(s)
    .filter((p) => !p.skipped && !isAway(p))
    .map((p) => p.pid);

/** The next turn after `from` (wrapping), even when `from` has left the rotation; null when nobody is active. */
export function nextTurn(s: PointingSession, from: Pid | null): Pid | null {
  const order = byJoin(s);
  const at = from === null ? -1 : order.findIndex((p) => p.pid === from);
  for (let k = 1; k <= order.length; k++) {
    // `from` itself comes last (k = length): one active person keeps the turn.
    const p = order[(at + k + order.length) % order.length];
    if (!p.skipped && !isAway(p)) return p.pid;
  }
  return null;
}

/** The queue: tasks waiting for a column, the top first. */
export const queue = (s: PointingSession): Task[] =>
  s.tasks.filter((t) => t.column === null).sort((a, b) => a.order - b.order);

export const stackTop = (s: PointingSession): Task | null => queue(s)[0] ?? null;

/** Started, not ended, nothing left in the queue: anyone active may adjust placements. */
export const openFloor = (s: PointingSession): boolean =>
  s.startedAt !== undefined && s.endedAt === undefined && !s.tasks.some((t) => t.column === null);

/**
 * Whose turn clock runs (ruling Q4): the turn holder, while the session runs, they are inside the room and the queue
 * still holds tickets (open floor counts for nobody). Null otherwise.
 */
export function turnCounting(s: PointingSession): Pid | null {
  if (s.startedAt === undefined || s.endedAt !== undefined || s.turn === null) return null;
  const p = participantOf(s, s.turn);
  if (!p || isAway(p) || openFloor(s)) return null;
  return p.pid;
}

/**
 * Carries turn time from `prev` to `next` at `now`, at every point the server commits a session: when `prev`'s clock
 * stops or moves to someone else, its holder gets `now − turnSince`; `turnSince` follows whoever counts in `next`.
 * Returns `next` itself when nothing changed (the server saves only changed sessions).
 */
export function turnClock(prev: PointingSession, next: PointingSession, now: number): PointingSession {
  const was = turnCounting(prev);
  const is = turnCounting(next);
  const add = was !== null && was !== is && prev.turnSince !== undefined ? Math.max(0, now - prev.turnSince) : 0;
  const since = is === null ? undefined : is === was && prev.turnSince !== undefined ? prev.turnSince : now;
  if (add === 0 && since === next.turnSince) return next;
  const n: PointingSession = { ...next };
  if (since === undefined) delete n.turnSince;
  else n.turnSince = since;
  if (add > 0) {
    n.participants = next.participants.map((p) => (p.pid === was ? { ...p, turnMs: (p.turnMs ?? 0) + add } : p));
  }
  return n;
}

/** Why `pid` may not move `taskId` now, or null when they may. */
export function moveRefusal(s: PointingSession, pid: Pid, taskId: string): RefusalCode | null {
  const me = participantOf(s, pid);
  if (!me) return 'not-listed';
  if (s.endedAt !== undefined) return 'ended';
  if (s.startedAt === undefined) return 'not-started';
  const t = s.tasks.find((x) => x.id === taskId);
  if (!t) return 'no-such-task';
  if (me.skipped || isAway(me)) return 'not-your-turn';
  if (s.turn !== pid && !openFloor(s)) return 'not-your-turn';
  if (s.stackMode && t.column === null && stackTop(s)?.id !== t.id) return 'not-top';
  return null;
}

export const mayMove = (s: PointingSession, pid: Pid, taskId: string): boolean => moveRefusal(s, pid, taskId) === null;

/**
 * Ops only the session's host may send (ASSUMPTION Q10; this set is the one place to change it). The HTTP import is
 * host-only too. `endTurn` is host-only when it ends someone else's turn (checked in the reducer).
 */
export const HOST_ONLY: ReadonlySet<OpName> = new Set<OpName>([
  'start',
  'end',
  'discard',
  'host',
  'skipPerson',
  'skipTask',
  'stack',
  'jira',
  'samples',
  'deleteTask',
  'deleteTag',
]);

/** Whether `member` holds the host powers now (the original host or a stand-in). */
export const isHost = (s: PointingSession, member: string): boolean => participantByMember(s, member)?.pid === s.host;

/** The time an ended session and its report are deleted. */
export const deleteAt = (s: PointingSession): number | null =>
  s.endedAt === undefined ? null : s.endedAt + TIMINGS.RETENTION_MS;

/**
 * Whether `member` may change the ended session's report (scale, column points): its host or original host as saved at
 * End, within 12 h of End. Being inside the room is checked by the server.
 */
export function mayEditReport(s: PointingSession, member: string, now: number): boolean {
  const until = deleteAt(s);
  if (until === null || now >= until) return false;
  const pid = participantByMember(s, member)?.pid;
  return pid !== undefined && (pid === s.host || pid === s.hostHome);
}

/**
 * Who takes host over when the host has left the room: (1) the turn holder if present and not a guest; (2) else the
 * next present non-guest in turn order; (3) else (ASSUMPTION) the first present skipped non-guest by join order;
 * (4) else null. Never the leaving host.
 */
export function nextHost(s: PointingSession): Pid | null {
  const can = (p: Participant | undefined): p is Participant =>
    !!p && p.pid !== s.host && !p.guest && !isAway(p);
  const holder = participantOf(s, s.turn);
  if (!holder?.skipped && can(holder)) return holder.pid;
  const rot = rotation(s);
  const from = s.turn === null ? -1 : rot.indexOf(s.turn);
  const start = from < 0 && s.turn !== null ? nextTurn(s, s.turn) : null;
  const begin = start !== null ? rot.indexOf(start) : from + 1;
  for (let k = 0; k < rot.length; k++) {
    const p = participantOf(s, rot[(begin + k + rot.length) % rot.length]);
    if (can(p)) return p.pid;
  }
  const skipped = byJoin(s).find((p) => p.skipped && can(p));
  return skipped?.pid ?? null;
}

/** The placed task with the latest drop time: it keeps a plain outline for everyone. */
export function lastPlaced(s: PointingSession): string | null {
  let best: Task | null = null;
  for (const t of s.tasks) {
    if (t.column === null || t.at === undefined) continue;
    if (!best || t.at > (best.at ?? -Infinity)) best = t;
  }
  return best?.id ?? null;
}

const sortCols = (columns: readonly Column[]): Column[] => [...columns].sort((a, b) => a.order - b.order);

/** Sort key for a new column in `gap` (0 = left of the first, n = right of the last, else between n−1 and n). */
export function gapOrder(columns: readonly Column[], gap: number): number {
  const cols = sortCols(columns);
  if (cols.length === 0) return 0;
  if (gap <= 0) return cols[0].order - 1;
  if (gap >= cols.length) return cols[cols.length - 1].order + 1;
  return (cols[gap - 1].order + cols[gap].order) / 2;
}

/** The columns in their order, numbered 0, 1, 2, … again. */
export const renumber = (columns: readonly Column[]): Column[] => sortCols(columns).map((c, i) => ({ ...c, order: i }));

const MIN_GAP = 1e-6;

/** Adds column `id` in `gap`, renumbering first when its neighbours have grown too close to split. */
export function insertColumn(columns: readonly Column[], gap: number, id: string): Column[] {
  let cols = sortCols(columns);
  const g = Math.max(0, Math.min(gap, cols.length));
  if (g > 0 && g < cols.length && cols[g].order - cols[g - 1].order < MIN_GAP) cols = renumber(cols);
  return [...cols, { id, order: gapOrder(cols, g) }];
}

/** The columns that still hold a task (a column left empty by a move or delete goes away). */
export const dropEmptyColumns = (s: Pick<PointingSession, 'columns' | 'tasks'>): Column[] =>
  s.columns.filter((c) => s.tasks.some((t) => t.column === c.id));

// ---------------------------------------------------------------------------------------------------------------------
// Names

/** Office names made unique for the board: the same name (any case) gets " (2)", " (3)", … by join order. */
export function displayNames(people: readonly Pick<Participant, 'pid' | 'name' | 'joinedAt'>[]): Map<Pid, string> {
  const seen = new Map<string, number>();
  const out = new Map<Pid, string>();
  const ordered = people.map((p, i) => ({ p, i })).sort((a, b) => a.p.joinedAt - b.p.joinedAt || a.i - b.i);
  for (const { p } of ordered) {
    const k = p.name.trim().toLowerCase();
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    out.set(p.pid, n === 1 ? p.name : `${p.name} (${n})`);
  }
  return out;
}

const nameOf = (s: PointingSession, pid: Pid | null): string =>
  (pid !== null && displayNames(s.participants).get(pid)) || 'Someone';

// ---------------------------------------------------------------------------------------------------------------------
// Creating a session and the reducer

export interface NewSession {
  /** A uuid minted by the server. */
  id: string;
  roomId: string;
  roomName: string;
  member: string;
  name: string;
  guest: boolean;
  now: number;
}

/** The session `new` makes: the creator is host and original host, listed at once and skipped from the rotation. */
export function createSession(a: NewSession): { s: PointingSession; refused?: undefined } | { s?: undefined; refused: RefusalCode } {
  if (a.guest) return { refused: 'guest-host' };
  return {
    s: {
      v: 1,
      id: a.id,
      roomId: a.roomId,
      roomName: a.roomName,
      host: 'p1',
      hostHome: 'p1',
      createdAt: a.now,
      turn: null,
      stackMode: true,
      scale: 'fibonacci',
      jiraBase: '',
      next: 2,
      participants: [{ pid: 'p1', member: a.member, name: a.name, guest: false, joinedAt: a.now, skipped: true }],
      tasks: [],
      columns: [],
      tags: BUILTIN_TAGS.map((t) => ({ ...t })),
      comments: [],
    },
  };
}

export interface Actor {
  member: string;
  /** An office admin: may end or discard any session. Not the same as the session's host. */
  isAdmin: boolean;
  /** The office name, for a note about an admin who is not on the list. */
  name?: string;
}

export interface TaskDetail {
  task: string;
  description: string;
  /** Estimate, project and assignee: shown in the ticket's details only, so they stay out of every snapshot. */
  extra: TaskExtra;
  comments: Comment[];
}

/** What the engine does besides saving and sending the new board. */
export interface OpEffects {
  ended?: true;
  /** A never-started session was thrown away: the engine deletes it with its file. */
  discarded?: true;
  /** For the asker only. */
  detail?: TaskDetail;
  /** For everyone inside the room. */
  comment?: Comment;
  /** A plain-words line for everyone inside the room. */
  note?: string;
}

export interface OpResult {
  /** The new session, or the very same object when refused or nothing changed. */
  s: PointingSession;
  refused?: RefusalCode;
  effects: OpEffects;
}

/** Ops on a live session. `new` and `report` act on rooms and saved reports, so the engine handles them. */
export type SessionOp = Exclude<PointingOp, { op: 'new' | 'report' | 'scale' | 'columnPoints' }>;
/** Ops on an ended session's report. */
export type ReportOp = Extract<PointingOp, { op: 'scale' | 'columnPoints' }>;

const mint = (s: PointingSession, prefix: string): string => `${prefix}${s.next++}`;
const queueEnd = (s: PointingSession): number => queue(s).reduce((m, t) => Math.max(m, t.order + 1), 0);

function appendTask(s: PointingSession, row: ImportRow): void {
  s.tasks.push({ id: mint(s, 't'), ...row, extra: { ...row.extra }, column: null, order: queueEnd(s), tag: DEFAULT_TAG });
}

const sampleRows = (): ImportRow[] => importRows(SAMPLE_CSV).rows;

/**
 * A new session with the tickets left in `from`'s queue, in order (the server checks who may carry which session).
 * The new session takes `from`'s Jira address and its tag list (built-ins and custom tags, same ids, names and colours),
 * so carried keys stay links and carried tags keep their look. Each ticket gets an id minted past every id of `from`;
 * its text, fields and tag are copied, never its column, placement or comments. Capped at the ticket limit.
 * Pure: `s` and `from` are not changed.
 */
export function carryLeftovers(s: PointingSession, from: PointingSession): PointingSession {
  const n = structuredClone(s) as PointingSession;
  n.next = Math.max(n.next, from.next);
  n.jiraBase = from.jiraBase;
  n.tags = from.tags.map((g) => ({ ...g }));
  const known = new Set(n.tags.map((g) => g.id));
  for (const t of queue(from).slice(0, Math.max(0, LIMITS.tasks - n.tasks.length))) {
    n.tasks.push({
      id: mint(n, 't'),
      key: t.key,
      title: t.title,
      description: t.description,
      issueType: t.issueType,
      status: t.status,
      priority: t.priority,
      extra: { ...t.extra },
      column: null,
      order: queueEnd(n),
      ...(t.tag !== undefined && known.has(t.tag) ? { tag: t.tag } : {}),
    });
  }
  return n;
}

/** Applies one op for `actor` at `now`. Pure: returns a new session and never changes the one passed in. */
export function applyOp(s: PointingSession, actor: Actor, op: SessionOp, now: number): OpResult {
  const no = (refused: RefusalCode): OpResult => ({ s, refused, effects: {} });
  const same: OpResult = { s, effects: {} };

  // Reading needs no place on the list.
  if (op.op === 'sync') return same;
  if (op.op === 'detail') {
    if (!s.tasks.some((t) => t.id === op.task)) return no('no-such-task');
    const t = s.tasks.find((x) => x.id === op.task)!;
    const comments = s.comments.filter((c) => c.task === t.id).map((c) => ({ ...c }));
    return { s, effects: { detail: { task: t.id, description: t.description, extra: { ...t.extra }, comments } } };
  }

  const me = participantByMember(s, actor.member);
  const adminEnd = (op.op === 'end' || op.op === 'discard') && actor.isAdmin;
  if (!me && !adminEnd) return no('not-listed');
  if (s.endedAt !== undefined) return no('ended');
  if (HOST_ONLY.has(op.op) && !adminEnd && me?.pid !== s.host) return no('not-host');

  const n = structuredClone(s) as PointingSession;
  const effects: OpEffects = {};
  const task = (id: string) => n.tasks.find((t) => t.id === id);

  switch (op.op) {
    case 'start': {
      if (n.startedAt !== undefined) return no('already-started');
      const first = rotation(n)[0];
      if (first === undefined) return no('nobody-active');
      n.startedAt = now;
      n.turn = first;
      const top = stackTop(n);
      if (top) {
        const id = mint(n, 'c');
        n.columns = insertColumn(n.columns, 0, id);
        Object.assign(top, { column: id, by: first, at: now });
      }
      break;
    }
    case 'end':
      if (n.startedAt === undefined) return no('not-started');
      n.endedAt = now;
      effects.ended = true;
      break;
    case 'discard':
      if (n.startedAt !== undefined) return no('already-started');
      effects.discarded = true;
      effects.note = `${me ? nameOf(n, me.pid) : actor.name || 'An office admin'} discarded the session`;
      break;
    case 'host': {
      const to = participantOf(n, op.to);
      if (!to || to.pid === me!.pid || to.awaySince !== undefined) return no('no-such-person');
      if (to.guest) return no('guest-host');
      // The original host gives it away on purpose: it does not come back. A stand-in passes the stand-in role only.
      if (me!.pid === n.hostHome) n.hostHome = to.pid;
      n.host = to.pid;
      effects.note = `${nameOf(n, me!.pid)} made ${nameOf(n, to.pid)} host`;
      break;
    }
    case 'skipPerson': {
      const p = participantOf(n, op.p);
      if (!p) return no('no-such-person');
      p.skipped = op.skipped;
      if (n.startedAt !== undefined) {
        if (op.skipped && n.turn === p.pid) n.turn = nextTurn(n, p.pid);
        else if (!op.skipped && n.turn === null) n.turn = rotation(n)[0] ?? null;
      }
      break;
    }
    case 'endTurn':
      if (n.startedAt === undefined) return no('not-started');
      if (n.turn === null) return no('nobody-active');
      if (me!.pid !== n.turn && me!.pid !== n.host) return no('not-your-turn');
      n.turn = nextTurn(n, n.turn);
      break;
    case 'skipTask': {
      const top = stackTop(n);
      if (!top) return no('no-such-task');
      top.order = queueEnd(n);
      break;
    }
    case 'stack':
      n.stackMode = op.on;
      break;
    case 'jira':
      n.jiraBase = op.url;
      break;
    case 'move': {
      const why = moveRefusal(n, me!.pid, op.task);
      if (why) return no(why);
      const t = task(op.task)!;
      const to = op.to;
      if ('column' in to) {
        if (!n.columns.some((c) => c.id === to.column)) return no('no-such-column');
        if (t.column === to.column) return same;
        Object.assign(t, { column: to.column, by: me!.pid, at: now });
      } else if ('gap' in to) {
        const id = mint(n, 'c');
        n.columns = insertColumn(n.columns, to.gap, id);
        Object.assign(t, { column: id, by: me!.pid, at: now });
      } else {
        // Back to the queue (reordering the queue by hand is not offered).
        if (t.column === null) return same;
        const q = queue(n);
        q.splice(Math.min(to.index ?? q.length, q.length), 0, t);
        q.forEach((x, i) => (x.order = i));
        t.column = null;
        delete t.by;
        delete t.at;
      }
      n.columns = dropEmptyColumns(n);
      break;
    }
    case 'addTask':
      if (n.tasks.length >= LIMITS.tasks) return no('task-cap');
      appendTask(n, {
        key: op.key,
        title: op.title,
        description: op.description ?? '',
        issueType: '',
        status: '',
        priority: '',
        extra: { estimate: '', project: '', assignee: '' },
      });
      break;
    case 'deleteTask':
      if (!task(op.task)) return no('no-such-task');
      n.tasks = n.tasks.filter((t) => t.id !== op.task);
      n.comments = n.comments.filter((c) => c.task !== op.task);
      n.columns = dropEmptyColumns(n);
      break;
    case 'samples': {
      const room = LIMITS.tasks - n.tasks.length;
      if (room <= 0) return no('task-cap');
      for (const row of sampleRows().slice(0, room)) appendTask(n, row);
      break;
    }
    case 'tag': {
      const t = task(op.task);
      if (!t) return no('no-such-task');
      if (op.tag === null) delete t.tag;
      else if (!n.tags.some((g) => g.id === op.tag)) return no('no-such-tag');
      else t.tag = op.tag;
      break;
    }
    case 'newTag': {
      if (n.tags.filter((g) => !g.builtin).length >= LIMITS.customTags) return no('tag-cap');
      const t = op.task === undefined ? undefined : task(op.task);
      if (op.task !== undefined && !t) return no('no-such-task');
      const id = mint(n, 'g');
      n.tags.push({ id, name: op.name, color: op.color, builtin: false });
      if (t) t.tag = id;
      break;
    }
    case 'deleteTag': {
      const g = n.tags.find((x) => x.id === op.tag);
      if (!g) return no('no-such-tag');
      if (g.builtin) return no('builtin-tag');
      n.tags = n.tags.filter((x) => x.id !== g.id);
      for (const t of n.tasks) if (t.tag === g.id) delete t.tag;
      break;
    }
    case 'comment': {
      if (!task(op.task)) return no('no-such-task');
      if (n.comments.length >= LIMITS.commentsPerSession) return no('session-comment-cap');
      if (n.comments.filter((c) => c.task === op.task).length >= LIMITS.commentsPerTask) return no('comment-cap');
      const c: Comment = { id: mint(n, 'm'), task: op.task, by: me!.pid, name: me!.name, text: op.text, at: now };
      n.comments.push(c);
      effects.comment = { ...c };
      break;
    }
    default: {
      const unknown: never = op;
      void unknown;
      return same;
    }
  }
  return { s: n, effects };
}

/**
 * Changes an ended session's report: the scale (column overrides cleared) or one column's points (null = back to the
 * scale). Only its host or original host, within 12 h of End; being inside the room is checked by the server.
 */
export function applyReportOp(s: PointingSession, member: string, op: ReportOp, now: number): OpResult {
  const no = (refused: RefusalCode): OpResult => ({ s, refused, effects: {} });
  const until = deleteAt(s);
  if (until === null) return no('not-ended');
  if (now >= until) return no('report-expired');
  if (!mayEditReport(s, member, now)) return no('not-host');
  const n = structuredClone(s) as PointingSession;
  if (op.op === 'scale') {
    n.scale = op.scale;
    for (const c of n.columns) delete c.points;
  } else {
    const c = n.columns.find((x) => x.id === op.column);
    if (!c) return no('no-such-column');
    if (op.points === null) delete c.points;
    else c.points = op.points;
  }
  return { s: n, effects: {} };
}

/** What one import part did: rows added, rows dropped as unusable, rows left out because the session is full. */
export interface ImportOutcome {
  s: PointingSession;
  refused?: RefusalCode;
  added: number;
  skipped: number;
  truncated: number;
}

/**
 * Appends imported rows for the host (the HTTP import). Every row is clamped again here; rows that come out empty are
 * counted as `skipped`, and usable rows past the 500-task cap as `truncated`.
 */
export function addImported(s: PointingSession, member: string, rows: readonly unknown[]): ImportOutcome {
  const none = (refused: RefusalCode): ImportOutcome => ({ s, refused, added: 0, skipped: 0, truncated: 0 });
  const me = participantByMember(s, member);
  if (!me) return none('not-listed');
  if (s.endedAt !== undefined) return none('ended');
  if (me.pid !== s.host) return none('not-host');
  const usable = rows.map(clampImportRow).filter((r): r is ImportRow => r !== null);
  const room = Math.max(0, LIMITS.tasks - s.tasks.length);
  const clean = usable.slice(0, room);
  const counts = { added: clean.length, skipped: rows.length - usable.length, truncated: usable.length - clean.length };
  if (clean.length === 0) return { s, ...counts };
  const n = structuredClone(s) as PointingSession;
  for (const row of clean) appendTask(n, row);
  return { s: n, ...counts };
}

// ---------------------------------------------------------------------------------------------------------------------
// Presence and the clock

/** Someone inside the room right now, as the server sees them. */
export interface Presence {
  /** Their office name now. */
  name: string;
  guest: boolean;
  /** When they last walked in. */
  since: number;
}

export interface PresenceResult {
  s: PointingSession;
  /** Plain-words lines for everyone inside (names and pids only). */
  notes: string[];
  /** Members who just joined the list: the server sends them a snapshot with their own pid. */
  listed: string[];
}

/** Gives the turn to the first active person when nobody holds it in a running session. */
function restoreTurn(s: PointingSession): PointingSession {
  if (s.startedAt === undefined || s.endedAt !== undefined || s.turn !== null) return s;
  const first = rotation(s)[0];
  return first === undefined ? s : { ...s, turn: first };
}

/**
 * Brings the list in line with who is inside the room (`present`, keyed by member id). Someone new is listed after
 * `JOIN_DWELL_MS` inside; a listed person coming back is present again at once. Before Start, people who left drop off
 * the list (the host and original host stay, marked away); after Start they keep their place, marked away. The
 * original host gets host back after `JOIN_DWELL_MS` inside (ASSUMPTION). Returns the same object when nothing changed.
 */
export function presence(s: PointingSession, present: ReadonlyMap<string, Presence>, now: number): PresenceResult {
  const notes: string[] = [];
  const listed: string[] = [];
  if (s.endedAt !== undefined) return { s, notes, listed };
  const started = s.startedAt !== undefined;
  let changed = false;
  const participants: Participant[] = [];
  for (const p of s.participants) {
    const here = present.get(p.member);
    if (here) {
      let q = p;
      if (q.awaySince !== undefined) {
        q = { ...q };
        delete q.awaySince;
      }
      if (here.name && here.name !== q.name) q = { ...q, name: here.name };
      if (q !== p) changed = true;
      participants.push(q);
    } else if (!started && p.pid !== s.host && p.pid !== s.hostHome) {
      changed = true;
    } else if (p.awaySince === undefined) {
      participants.push({ ...p, awaySince: now });
      changed = true;
    } else participants.push(p);
  }
  let next = s.next;
  for (const [member, here] of present) {
    if (s.participants.some((p) => p.member === member)) continue;
    if (now - here.since < TIMINGS.JOIN_DWELL_MS) continue;
    participants.push({ pid: `p${next++}`, member, name: here.name, guest: here.guest, joinedAt: now, skipped: false });
    listed.push(member);
    changed = true;
  }
  let n: PointingSession = changed ? { ...s, participants, next } : s;

  const empty = present.size === 0;
  if (empty && n.emptySince === undefined) n = { ...n, emptySince: now };
  else if (!empty && n.emptySince !== undefined) {
    n = { ...n };
    delete n.emptySince;
  }

  if (n.host !== n.hostHome) {
    const home = participantOf(n, n.hostHome);
    const here = home && present.get(home.member);
    if (here && now - here.since >= TIMINGS.JOIN_DWELL_MS) {
      n = { ...n, host: n.hostHome };
      notes.push(`${nameOf(n, n.hostHome)} is back and is host again`);
    }
  }
  return { s: restoreTurn(n), notes, listed };
}

export interface TickResult {
  s: PointingSession;
  notes: string[];
  /** The room stayed empty: the started session ended now (its report is kept). */
  end?: true;
  /** The room stayed empty: the never-started session should be deleted. */
  drop?: true;
}

/** The 1 s clock: turn and host pass while their holders are out of the room; an empty room ends the session. */
export function tick(s: PointingSession, now: number): TickResult {
  const notes: string[] = [];
  if (s.endedAt !== undefined) return { s, notes };
  if (s.emptySince !== undefined && now - s.emptySince >= TIMINGS.IDLE_END_MS) {
    return s.startedAt !== undefined ? { s: { ...s, endedAt: now }, notes, end: true } : { s, notes, drop: true };
  }
  let n = s;
  const holder = participantOf(n, n.turn);
  if (n.startedAt !== undefined && holder?.awaySince !== undefined && now - holder.awaySince >= TIMINGS.AWAY_TURN_MS) {
    n = { ...n, turn: nextTurn(n, holder.pid) };
  }
  const host = participantOf(n, n.host);
  if (host?.awaySince !== undefined && now - host.awaySince >= TIMINGS.HOST_AWAY_MS) {
    const to = nextHost(n);
    if (to !== null) {
      notes.push(`${nameOf(n, host.pid)} left the room: ${nameOf(n, to)} is host until ${nameOf(n, n.hostHome)} is back`);
      n = { ...n, host: to };
    }
  }
  return { s: restoreTurn(n), notes };
}

/**
 * After a server restart: everyone counts as away since `now`, and the empty-room clock starts again. The turn that ran
 * at the crash is not counted (`turnSince` dropped).
 */
export function restored(s: PointingSession, now: number): PointingSession {
  if (s.endedAt !== undefined) return s;
  const n: PointingSession = { ...s, participants: s.participants.map((p) => ({ ...p, awaySince: now })), emptySince: now };
  delete n.turnSince;
  return n;
}
