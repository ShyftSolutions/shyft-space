// Pointing Room rules that need no timers and no I/O: the session model, its limits, the point scales, the ops people
// send and how they are checked, turns, host powers, the board and the reducer that applies an op.
// The server decides with these (server/pointing.ts) and passes the time in; nothing here reads the clock or mints uuids.

import { cleanLine, cleanText } from './pointing-csv';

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
  | { op: 'new' }
  | { op: 'start' }
  | { op: 'end' }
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
    case 'start':
    case 'end':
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
