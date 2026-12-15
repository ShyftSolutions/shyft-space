// What a browser inside the Pointing Room may see of a session: participant keys and office names, never member ids,
// and tasks without their descriptions and extra fields (those travel on demand). The server sends a snapshot once, then patches.

import {
  type Column,
  type Pid,
  type PointingSession,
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
