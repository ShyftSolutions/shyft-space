// What a browser inside the Pointing Room may see of a session: participant keys and office names, never member ids,
// and tasks without their descriptions and extra fields (those travel on demand). The server sends a snapshot once, then patches.

import {
  type Column,
  type Pid,
  type PointingSession,
  type RefusalCode,
  type ScaleId,
  type Tag,
  type Task,
  displayNames,
  lastPlaced,
} from './pointing';

export { displayNames };

export interface ViewHead {
  id: string;
  roomName: string;
  /** Pids, so "am I host" (`me === host`) follows a patch without a new snapshot. */
  host: Pid;
  hostHome: Pid;
  turn: Pid | null;
  /** The task that keeps a plain outline for everyone. */
  lastPlaced: string | null;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  /** Server time the turn holder's running clock started (absent while nobody's clock runs). */
  turnSince?: number;
  stackMode: boolean;
  scale: ScaleId;
  jiraBase: string;
}

export interface ViewParticipant {
  pid: Pid;
  /** The office name, made unique ("Sam (2)"). */
  name: string;
  guest: boolean;
  skipped: boolean;
  away: boolean;
  /** The player id of one of their tabs inside the room (for the avatar head); filled in by the server. */
  player?: string;
  /** Turn time counted so far, in ms, without the running segment (absent when 0). */
  turnMs?: number;
}

/** A task on the board: no description and no estimate, project or assignee (those come with `detail`). */
export type ViewTask = Omit<Task, 'description' | 'extra'> & { comments: number };

export interface PointingView {
  head: ViewHead;
  /** In join order. */
  participants: ViewParticipant[];
  /** In board order. */
  columns: Column[];
  tags: Tag[];
  /** In id order. */
  tasks: ViewTask[];
}

/** The changed parts of a view: whole slices for head, people, columns and tags; tasks upserted by id or removed. */
export interface PointingPatch {
  head?: ViewHead;
  participants?: ViewParticipant[];
  columns?: Column[];
  tags?: Tag[];
  tasks?: ViewTask[];
  removed?: string[];
}

/** Ids minted from one counter (`t2`, `t10`): shorter first, then by text, which is their numeric order. */
const byId = (a: { id: string }, b: { id: string }) => a.id.length - b.id.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Copies `o` without its undefined fields, so a view survives JSON unchanged. */
function defined<T extends object>(o: T): T {
  const out = {} as T;
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] !== undefined) out[k] = o[k];
  return out;
}

/** The view of `s` for anyone inside the room. `players` maps a pid to the player id of one of their tabs. */
export function viewOf(s: PointingSession, players?: ReadonlyMap<Pid, string>): PointingView {
  const names = displayNames(s.participants);
  const counts = new Map<string, number>();
  for (const c of s.comments) counts.set(c.task, (counts.get(c.task) ?? 0) + 1);
  const people = s.participants
    .map((p, i) => ({ p, i }))
    .sort((a, b) => a.p.joinedAt - b.p.joinedAt || a.i - b.i)
    .map(({ p }) =>
      defined<ViewParticipant>({
        pid: p.pid,
        name: names.get(p.pid) ?? p.name,
        guest: p.guest,
        skipped: p.skipped,
        away: p.awaySince !== undefined,
        player: players?.get(p.pid),
        turnMs: p.turnMs || undefined,
      }),
    );
  return {
    head: defined<ViewHead>({
      id: s.id,
      roomName: s.roomName,
      host: s.host,
      hostHome: s.hostHome,
      turn: s.turn,
      lastPlaced: lastPlaced(s),
      createdAt: s.createdAt,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      turnSince: s.turnSince,
      stackMode: s.stackMode,
      scale: s.scale,
      jiraBase: s.jiraBase,
    }),
    participants: people,
    columns: [...s.columns].sort((a, b) => a.order - b.order).map((c) => defined({ ...c })),
    tags: s.tags.map((t) => ({ ...t })),
    tasks: [...s.tasks].sort(byId).map((t) => {
      const { description: _d, extra: _e, ...rest } = t;
      void _d;
      void _e;
      return defined<ViewTask>({ ...rest, comments: counts.get(t.id) ?? 0 });
    }),
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What changed from `prev` to `next`, or null when nothing did. */
export function diffView(prev: PointingView, next: PointingView): PointingPatch | null {
  const patch: PointingPatch = {};
  if (!same(prev.head, next.head)) patch.head = next.head;
  if (!same(prev.participants, next.participants)) patch.participants = next.participants;
  if (!same(prev.columns, next.columns)) patch.columns = next.columns;
  if (!same(prev.tags, next.tags)) patch.tags = next.tags;
  const before = new Map(prev.tasks.map((t) => [t.id, t]));
  const changed = next.tasks.filter((t) => !same(before.get(t.id), t));
  if (changed.length) patch.tasks = changed;
  const kept = new Set(next.tasks.map((t) => t.id));
  const removed = prev.tasks.filter((t) => !kept.has(t.id)).map((t) => t.id);
  if (removed.length) patch.removed = removed;
  return Object.keys(patch).length ? patch : null;
}

/** `view` with `patch` applied (a new object; `view` is left as it was). */
export function applyPatch(view: PointingView, patch: PointingPatch): PointingView {
  const tasks = new Map(view.tasks.map((t) => [t.id, t]));
  for (const t of patch.tasks ?? []) tasks.set(t.id, t);
  for (const id of patch.removed ?? []) tasks.delete(id);
  return {
    head: patch.head ?? view.head,
    participants: patch.participants ?? view.participants,
    columns: patch.columns ?? view.columns,
    tags: patch.tags ?? view.tags,
    tasks: [...tasks.values()].sort(byId),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The session rules read from a view, so a browser shows the right buttons without a copy of a rule of its own.
// Each agrees with its session twin in shared/pointing.ts (`rotation`, `queue`, `stackTop`, `openFloor`, `isHost`,
// `moveRefusal`); tests/unit/pointing-view-rules.test.ts proves it on random sessions. The server still decides.

/** Who takes turns, in turn order: participants in join order, minus skipped and away people. */
export const viewRotation = (v: PointingView): Pid[] => v.participants.filter((p) => !p.skipped && !p.away).map((p) => p.pid);

/** The queue: tasks waiting for a column, the top first. */
export const viewQueue = (v: PointingView): ViewTask[] =>
  v.tasks.filter((t) => t.column === null).sort((a, b) => a.order - b.order || byId(a, b));

export const viewStackTop = (v: PointingView): ViewTask | null => viewQueue(v)[0] ?? null;

/** Started, not ended, nothing left in the queue: anyone active may adjust placements. */
export const viewOpenFloor = (v: PointingView): boolean =>
  v.head.startedAt !== undefined && v.head.endedAt === undefined && !v.tasks.some((t) => t.column === null);

/** Whether `me` holds the host powers now (the original host or a stand-in). */
export const viewIsHost = (v: PointingView, me: Pid | null): boolean =>
  me !== null && me === v.head.host && v.participants.some((p) => p.pid === me);

/** Why `me` may not move `taskId` now, or null when they may: the same codes in the same order as `moveRefusal`. */
export function viewMoveRefusal(v: PointingView, me: Pid | null, taskId: string): RefusalCode | null {
  const p = me === null ? undefined : v.participants.find((x) => x.pid === me);
  if (!p) return 'not-listed';
  if (v.head.endedAt !== undefined) return 'ended';
  if (v.head.startedAt === undefined) return 'not-started';
  const t = v.tasks.find((x) => x.id === taskId);
  if (!t) return 'no-such-task';
  if (p.skipped || p.away) return 'not-your-turn';
  if (v.head.turn !== p.pid && !viewOpenFloor(v)) return 'not-your-turn';
  if (v.head.stackMode && t.column === null && viewStackTop(v)?.id !== t.id) return 'not-top';
  return null;
}
