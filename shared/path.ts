// Route finding for "Go to": the way from me to someone else, on the one compiled office grid (map.ts), that never
// goes through a private place I may not be in. Pure: it reads the current world and the office snapshot passed in.
//
// API (the client walker builds on these):
//
//   ARRIVE_DIST = 1.5      tiles: the walk is over when I am this close to the target, with line of sight
//   REPLAN_MS   = 500      ms: the soonest a walker plans again because the target moved
//   REPLAN_MOVE = 1        tiles: how far the target must move before the walker plans again
//   AMBIENT_DESK_COST = 3  extra cost per tile for walking through someone else's ambient desk space
//
//   walkRules({ me, target?, meMemberId?, office?, goIn? }): WalkRules
//     `goIn` is the context the person said Go in for (the one the door notice named); it is passable only while the
//     target is in it, so a yes for one room never leads into another.
//     Rules for one moment (rebuild them when me, the target or the office snapshot changes; cheap: tiles are
//     looked up lazily). `office` is the server's OfficeSnapshot (only pods[].mode and desks[].locked/owner are read).
//     .meContext / .targetContext   WalkContext of my position / the target's (targetContext null without a target)
//     .endReason                    'arrived' when the target's context is passable for me, else 'door'
//                                   ('door' = they are in a meeting room or at a cubicle or locked desk: Go in is offered)
//     .contextAt(x, y)              'open' | `area:<id>` (private room) | `desk:<id>` (locked desk or cubicle-pod desk)
//                                   of the tile under the point; a position's context is the tile under its centre
//     .passable(tx, ty)             tile is walkable (not blocking) and its context may be entered
//     .cost(tx, ty)                 extra cost of entering the tile (AMBIENT_DESK_COST on others' ambient desks, else 0)
//     .isGoal(x, y)                 the point ends the walk (see endReason); for a tile, pass its centre
//     .goalTiles()                  every goal tile (tile coordinates), for planners and tests
//     .allows(from, to)             step guard: false when the tile under `to`'s centre is a context I may not enter
//                                   (staying in `from`'s own context is always allowed)
//
//   findPath(from, rules, stats?): Point[] | null
//     A* on tiles, 8 neighbours, no diagonal past the corner of a blocking or impassable tile. Returns
//     [from, tile centre, ..., goal tile centre], [from] when `from` already is a goal, or null when no goal can be
//     reached. `stats.expanded` gets the number of tiles expanded.
//
//   smoothPath(points, rules): Point[]
//     Drops corners where the straight line between two route points is clear for the body (bodyBlocked), keeps the
//     whole body inside passable tiles, and crosses a costly tile only if the route already did.
//
// Passable contexts: open, the context I stand in now (so I can leave it), my own desk, and the target's context only
// after a Go in given for that very context. Everything else is a wall to the planner and the step guard.
import { MAP_H, MAP_W, areaAt, bodyBlocked, BODY_RADIUS, deskAt, deskById, isBlocking, podById } from './map';
import { lineOfSight } from './proximity';
import type { OfficeSnapshot } from './protocol';

export const ARRIVE_DIST = 1.5;
export const REPLAN_MS = 500;
export const REPLAN_MOVE = 1;
export const AMBIENT_DESK_COST = 3;

export interface Point {
  x: number;
  y: number;
}

export type WalkContext = 'open' | `area:${string}` | `desk:${string}`;
export type WalkEnd = 'arrived' | 'door';

/** The parts of the server's office snapshot the route rules read. */
export interface WalkOffice {
  pods: Pick<OfficeSnapshot['pods'][number], 'id' | 'mode'>[];
  desks: { id: string; locked: boolean; owner?: { memberId: string } }[];
}

export interface WalkInput {
  me: Point;
  target?: Point | null;
  meMemberId?: string;
  office?: WalkOffice | null;
  /**
   * The context the person chose Go in for. It may be entered only while the target is in it (the server still
   * decides); a target that has moved to another private place gets the door again.
   */
  goIn?: WalkContext | null;
}

export interface WalkRules {
  readonly meContext: WalkContext;
  readonly targetContext: WalkContext | null;
  readonly endReason: WalkEnd;
  contextAt(x: number, y: number): WalkContext;
  passable(tx: number, ty: number): boolean;
  cost(tx: number, ty: number): number;
  isGoal(x: number, y: number): boolean;
  goalTiles(): Point[];
  allows(from: Point, to: Point): boolean;
}

const N4: [number, number][] = [[0, -1], [0, 1], [-1, 0], [1, 0]];
const inside = (tx: number, ty: number) => tx >= 0 && ty >= 0 && tx < MAP_W && ty < MAP_H;

export function walkRules(input: WalkInput): WalkRules {
  const { me, target, meMemberId, office, goIn } = input;
  const deskInfo = new Map<string, { locked: boolean; owner?: string }>();
  for (const d of office?.desks ?? []) deskInfo.set(d.id, { locked: !!d.locked, owner: d.owner?.memberId });
  const podMode = new Map<string, string>();
  for (const p of office?.pods ?? []) podMode.set(p.id, p.mode);
  const isCubicle = (podId: string) => (podMode.get(podId) ?? podById(podId)?.mode) === 'cubicle';
  const isMine = (deskId: string) => meMemberId !== undefined && deskInfo.get(deskId)?.owner === meMemberId;

  function contextAt(x: number, y: number): WalkContext {
    const tx = Math.floor(x), ty = Math.floor(y);
    const area = areaAt(tx + 0.5, ty + 0.5);
    if (area?.private) return `area:${area.id}`;
    const desk = deskAt(tx + 0.5, ty + 0.5);
    if (desk && (deskInfo.get(desk.id)?.locked || isCubicle(desk.podId))) return `desk:${desk.id}`;
    return 'open';
  }

  const meContext = contextAt(me.x, me.y);
  const targetContext = target ? contextAt(target.x, target.y) : null;
  const targetDesk = target ? deskAt(target.x, target.y)?.id : undefined;
  const contextOk = (c: WalkContext) =>
    c === 'open' || c === meContext || (c.startsWith('desk:') && isMine(c.slice(5))) || (goIn != null && c === goIn && c === targetContext);
  const endReason: WalkEnd = targetContext === null || contextOk(targetContext) ? 'arrived' : 'door';

  // Tile verdicts are looked up lazily: the rules are rebuilt often, a route touches few tiles.
  const okCache = new Int8Array(MAP_W * MAP_H).fill(-1);
  function passable(tx: number, ty: number): boolean {
    if (!inside(tx, ty) || isBlocking(tx, ty)) return false;
    const i = ty * MAP_W + tx;
    if (okCache[i] < 0) okCache[i] = contextOk(contextAt(tx, ty)) ? 1 : 0;
    return okCache[i] === 1;
  }

  function cost(tx: number, ty: number): number {
    const desk = deskAt(tx + 0.5, ty + 0.5);
    if (!desk || desk.id === targetDesk || isMine(desk.id) || contextAt(tx, ty) !== 'open') return 0;
    return AMBIENT_DESK_COST;
  }

  function isGoal(x: number, y: number): boolean {
    if (!target || targetContext === null) return false;
    const tx = Math.floor(x), ty = Math.floor(y);
    if (!passable(tx, ty)) return false;
    if (endReason === 'door') {
      return N4.some(([dx, dy]) => {
        const nx = tx + dx, ny = ty + dy;
        return inside(nx, ny) && !isBlocking(nx, ny) && contextAt(nx, ny) === targetContext;
      });
    }
    if (tx === Math.floor(target.x) && ty === Math.floor(target.y)) return false;
    if (Math.hypot(x - target.x, y - target.y) > ARRIVE_DIST) return false;
    return contextAt(tx, ty) === targetContext && lineOfSight(x, y, target.x, target.y);
  }

  function goalTiles(): Point[] {
    if (!target || targetContext === null) return [];
    let x0: number, y0: number, x1: number, y1: number;
    if (endReason === 'arrived') {
      const r = Math.ceil(ARRIVE_DIST) + 1;
      [x0, y0, x1, y1] = [Math.floor(target.x) - r, Math.floor(target.y) - r, Math.floor(target.x) + r, Math.floor(target.y) + r];
    } else {
      // The tiles of the target's context, one tile out.
      const tiles: Point[] = targetContext.startsWith('area:')
        ? (areaAt(target.x, target.y)?.rects ?? []).flatMap(([a, b, c, d]) => [{ x: a, y: b }, { x: c, y: d }])
        : (deskById(targetContext.slice(5))?.tiles ?? []);
      if (!tiles.length) return [];
      x0 = Math.min(...tiles.map((t) => t.x)) - 1;
      y0 = Math.min(...tiles.map((t) => t.y)) - 1;
      x1 = Math.max(...tiles.map((t) => t.x)) + 1;
      y1 = Math.max(...tiles.map((t) => t.y)) + 1;
    }
    const out: Point[] = [];
    for (let ty = Math.max(0, y0); ty <= Math.min(MAP_H - 1, y1); ty++) {
      for (let tx = Math.max(0, x0); tx <= Math.min(MAP_W - 1, x1); tx++) if (isGoal(tx + 0.5, ty + 0.5)) out.push({ x: tx, y: ty });
    }
    return out;
  }

  function allows(from: Point, to: Point): boolean {
    const c = contextAt(to.x, to.y);
    return contextOk(c) || c === contextAt(from.x, from.y);
  }

  return { meContext, targetContext, endReason, contextAt, passable, cost, isGoal, goalTiles, allows };
}

const SQRT2 = Math.SQRT2;
const N8: [number, number][] = [[0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]];

/** A* from `from` to the nearest goal of `rules`. See the header for the result. */
export function findPath(from: Point, rules: WalkRules, stats?: { expanded: number }): Point[] | null {
  if (stats) stats.expanded = 0;
  if (rules.isGoal(from.x, from.y)) return [{ x: from.x, y: from.y }];
  const sx = Math.floor(from.x), sy = Math.floor(from.y);
  if (!inside(sx, sy)) return null;
  const goals = rules.goalTiles();
  if (!goals.length) return null;
  const W = MAP_W, N = MAP_W * MAP_H;
  const isGoalTile = new Uint8Array(N);
  for (const g of goals) isGoalTile[g.y * W + g.x] = 1;
  // Octile distance to the nearest goal; with many goals (a big room's doors) plain Dijkstra is cheap enough.
  const h = (tx: number, ty: number) => {
    if (goals.length > 64) return 0;
    let best = Infinity;
    for (const g of goals) {
      const dx = Math.abs(g.x - tx), dy = Math.abs(g.y - ty);
      const d = Math.max(dx, dy) + (SQRT2 - 1) * Math.min(dx, dy);
      if (d < best) best = d;
    }
    return best;
  };

  const g = new Float64Array(N).fill(Infinity);
  const parent = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const heap = new MinHeap();
  const start = sy * W + sx;
  g[start] = 0;
  heap.push(start, h(sx, sy));
  while (heap.size) {
    const cur = heap.pop();
    if (closed[cur]) continue;
    closed[cur] = 1;
    if (stats) stats.expanded++;
    const cx = cur % W, cy = (cur - cx) / W;
    if (isGoalTile[cur]) {
      const tiles: Point[] = [];
      for (let i = cur; i !== start; i = parent[i]) tiles.push({ x: (i % W) + 0.5, y: Math.floor(i / W) + 0.5 });
      return [{ x: from.x, y: from.y }, ...tiles.reverse()];
    }
    for (const [dx, dy] of N8) {
      const nx = cx + dx, ny = cy + dy;
      if (!rules.passable(nx, ny)) continue;
      const diagonal = dx !== 0 && dy !== 0;
      if (diagonal && (!rules.passable(cx + dx, cy) || !rules.passable(cx, cy + dy))) continue;
      const ni = ny * W + nx;
      if (closed[ni]) continue;
      const ng = g[cur] + (diagonal ? SQRT2 : 1) + rules.cost(nx, ny);
      if (ng < g[ni]) {
        g[ni] = ng;
        parent[ni] = cur;
        heap.push(ni, ng + h(nx, ny));
      }
    }
  }
  return null;
}

const SAMPLE = 0.05;

/** Whether a body may go straight from a to b: never blocked, wholly inside passable tiles, costly tiles only from `allowed`. */
function segmentClear(a: Point, b: Point, rules: WalkRules, allowed: ReadonlySet<number>): boolean {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const n = Math.max(1, Math.ceil(len / SAMPLE));
  for (let i = 0; i <= n; i++) {
    const x = a.x + ((b.x - a.x) * i) / n, y = a.y + ((b.y - a.y) * i) / n;
    if (bodyBlocked(x, y)) return false;
    for (const cx of [x - BODY_RADIUS, x + BODY_RADIUS]) {
      for (const cy of [y - BODY_RADIUS, y + BODY_RADIUS]) {
        const tx = Math.floor(cx), ty = Math.floor(cy);
        if (!rules.passable(tx, ty)) return false;
        if (rules.cost(tx, ty) > 0 && !allowed.has(ty * MAP_W + tx)) return false;
      }
    }
  }
  return true;
}

/** String-pulls a route from findPath: the first and last points stay, corners that a straight line can skip go. */
export function smoothPath(points: readonly Point[], rules: WalkRules): Point[] {
  if (points.length <= 2) return points.map((p) => ({ x: p.x, y: p.y }));
  const used = new Set(points.map((p) => Math.floor(p.y) * MAP_W + Math.floor(p.x)));
  const out: Point[] = [{ x: points[0].x, y: points[0].y }];
  let i = 0;
  while (i < points.length - 1) {
    let j = points.length - 1;
    while (j > i + 1 && !segmentClear(points[i], points[j], rules, used)) j--;
    out.push({ x: points[j].x, y: points[j].y });
    i = j;
  }
  return out;
}

/** A binary min-heap of node indices by priority. */
class MinHeap {
  private ids: number[] = [];
  private keys: number[] = [];
  get size() {
    return this.ids.length;
  }
  push(id: number, key: number) {
    const { ids, keys } = this;
    let i = ids.length;
    ids.push(id);
    keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      ids[i] = ids[p];
      keys[i] = keys[p];
      i = p;
    }
    ids[i] = id;
    keys[i] = key;
  }
  pop(): number {
    const { ids, keys } = this;
    const top = ids[0];
    const lastId = ids.pop()!, lastKey = keys.pop()!;
    const n = ids.length;
    if (n) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i, mk = lastKey;
        if (l < n && keys[l] < mk) (m = l), (mk = keys[l]);
        if (r < n && keys[r] < mk) (m = r), (mk = keys[r]);
        if (m === i) break;
        ids[i] = ids[m];
        keys[i] = keys[m];
        i = m;
      }
      ids[i] = lastId;
      keys[i] = lastKey;
    }
    return top;
  }
}
