// Pointing Room rules that need no timers and no I/O: the session model, its limits, the point scales, the ops people
// send and how they are checked, turns, host powers, the board and the reducer that applies an op.
// The server decides with these (server/pointing.ts) and passes the time in; nothing here reads the clock or mints uuids.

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
