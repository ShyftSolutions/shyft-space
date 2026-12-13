import { afterEach, describe, expect, it } from 'vitest';
import { builtInCatalog } from '../../shared/catalog';
import { compileDefault, moveWithCollision, setWorld } from '../../shared/map';
import { RUN_MULT, WALK_SPEED } from '../../shared/movement';
import { ARRIVE_DIST, REPLAN_MS, walkRules, type Point, type WalkOffice } from '../../shared/path';
import { lineOfSight } from '../../shared/proximity';
import type { Layout } from '../../shared/layout';
import { compileWorld } from '../../shared/world';
import { WALK_TIMEOUT_MS, WalkTo, type WalkEndReason } from '../../src/walk-to';
import { emptyLayout, smallOffice, withRoom, withWall } from './fixtures/layouts';

const load = (l: Layout) => setWorld(compileWorld(l, builtInCatalog()));
afterEach(() => setWorld(compileDefault()));

const tileKey = (p: Point) => `${Math.floor(p.x)},${Math.floor(p.y)}`;

function wallColumn(l: Layout, col: number, y0: number, y1: number, gaps: number[] = []): Layout {
  for (let y = y0; y <= y1; y++) if (!gaps.includes(y)) l = withWall(l, col, y, '#');
  return l;
}
function wallRow(l: Layout, row: number, x0: number, x1: number, gaps: number[] = []): Layout {
  for (let x = x0; x <= x1; x++) if (!gaps.includes(x)) l = withWall(l, x, row, '#');
  return l;
}

/** A 20×12 floor with an unwalled private room in the middle. */
const roomInTheWay = (rect: [number, number, number, number] = [6, 1, 13, 7]) =>
  withRoom(emptyLayout(20, 12), { id: 'room', private: true, rects: [rect] });

/** A walled private room, inside 4..8 × 4..7, with a doorway at (9, 5). */
function walledRoom(): Layout {
  let l = emptyLayout(16, 12);
  l = wallRow(l, 3, 3, 9);
  l = wallRow(l, 8, 3, 9);
  l = wallColumn(l, 3, 3, 8);
  l = wallColumn(l, 9, 3, 8, [5]);
  return withRoom(l, { id: 'room', private: true, rects: [[4, 4, 8, 7]] });
}

/**
 * smallOffice with a corridor along rows 3..4 (a wall above, walls below except under x 8 and x 12): the quickest
 * way from x 8 to x 12 crosses desk-a (9..11 × 3..5); the other way round goes down column 8, along row 9 and up column 12.
 */
function corridorOffice(): Layout {
  let l = smallOffice();
  l = wallRow(l, 2, 1, 14);
  l = wallRow(l, 5, 1, 7);
  l = wallRow(l, 5, 13, 14);
  return l;
}
const openOffice: WalkOffice = { pods: [{ id: 'pod-a', mode: 'ambient' }], desks: [{ id: 'desk-a', locked: false }, { id: 'desk-b', locked: false }] };
const lockedOffice = (id: 'desk-a' | 'desk-b'): WalkOffice => ({
  ...openOffice,
  desks: openOffice.desks.map((d) => ({ ...d, locked: d.id === id })),
});

interface Run {
  end: { end: WalkEndReason; moved: boolean } | null;
  me: Point;
  positions: Point[];
  refusals: number;
  t: number;
}

interface DriveOptions {
  target: (t: number) => Point | undefined;
  /** tiles per second */
  speed?: number;
  /** seconds per frame */
  dt?: number;
  office?: (t: number) => WalkOffice | null | undefined;
  maxMs?: number;
  /** runs at the top of each frame, before the walker is asked (a world or office change) */
  beforeFrame?: (t: number) => void;
}

/** Drives a body the way main.ts update() does: step, cap by maxDist, moveWithCollision, step guard, then move. */
function drive(w: WalkTo, from: Point, o: DriveOptions): Run {
  const speed = o.speed ?? WALK_SPEED;
  const dt = o.dt ?? 1 / 30;
  let me = { ...from };
  const positions: Point[] = [{ ...me }];
  let refusals = 0;
  let end: Run['end'] = null;
  let t = 0;
  for (; t <= (o.maxMs ?? 30_000); t += dt * 1000) {
    o.beforeFrame?.(t);
    const office = o.office?.(t);
    const r = w.step({ me, target: o.target(t), now: t, office });
    if (!r) break;
    if ('end' in r) {
      end = r;
      break;
    }
    const len = Math.min(speed * dt, r.maxDist);
    const next = moveWithCollision(me.x, me.y, r.dir.x * len, r.dir.y * len);
    if (!w.allows(me, next, office)) {
      refusals++;
      continue;
    }
    me = next;
    positions.push({ ...me });
  }
  return { end, me, positions, refusals, t };
}

const fixed = (p: Point) => () => p;

/** Points along a route, every 0.05 tiles (a smoothed route has few waypoints; the body walks the lines between). */
function along(route: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (let i = 0; i + 1 < route.length; i++) {
    const a = route[i], b = route[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.05));
    for (let k = 0; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  return out;
}

describe('WalkTo: a plain walk', () => {
  it('walks a unit direction along the route and arrives within reach, in sight, never on the target tile', () => {
    load(emptyLayout(16, 12));
    const target = { x: 12.5, y: 5.5 }, from = { x: 2.5, y: 5.5 };
    const w = new WalkTo();
    w.start('ana', 0);
    expect(w.active).toBe(true);
    const first = w.step({ me: from, target, now: 0 });
    expect(first).not.toBeNull();
    if (!first || 'end' in first) throw new Error('expected a move');
    expect(Math.hypot(first.dir.x, first.dir.y)).toBeCloseTo(1, 6);
    expect(first.dir.x).toBeGreaterThan(0.99);
    expect(first.maxDist).toBeGreaterThan(0);

    const run = drive(w, from, { target: fixed(target) });
    expect(run.end?.end).toBe('arrived');
    expect(run.end?.moved).toBe(true);
    expect(Math.hypot(run.me.x - target.x, run.me.y - target.y)).toBeLessThanOrEqual(ARRIVE_DIST);
    expect(lineOfSight(run.me.x, run.me.y, target.x, target.y)).toBe(true);
    for (const p of run.positions) expect(tileKey(p)).not.toBe(tileKey(target));
    expect(w.active).toBe(false);
  });

  it('goes round a wall through its gap', () => {
    load(wallColumn(emptyLayout(16, 12), 8, 1, 10, [3]));
    const target = { x: 12.5, y: 8.5 };
    const w = new WalkTo();
    w.start('ana', 0);
    const run = drive(w, { x: 3.5, y: 8.5 }, { target: fixed(target) });
    expect(run.end?.end).toBe('arrived');
    expect(run.positions.some((p) => tileKey(p) === '8,3')).toBe(true);
    expect(run.refusals).toBe(0);
  });

  it('runs at RUN_MULT in long frames and still arrives without passing the goal', () => {
    load(emptyLayout(16, 12));
    const target = { x: 12.5, y: 5.5 }, from = { x: 2.5, y: 5.5 };
    const w = new WalkTo();
    w.start('ana', 0);
    const run = drive(w, from, { target: fixed(target), speed: WALK_SPEED * RUN_MULT, dt: 0.1 });
    expect(run.end?.end).toBe('arrived');
    expect(Math.hypot(run.me.x - target.x, run.me.y - target.y)).toBeLessThanOrEqual(ARRIVE_DIST);
    for (const p of run.positions) expect(tileKey(p)).not.toBe(tileKey(target));
  });

  it('is over at once when I am already within reach', () => {
    load(emptyLayout(16, 12));
    const w = new WalkTo();
    w.start('ana', 0);
    const r = w.step({ me: { x: 8.5, y: 5.5 }, target: { x: 9.5, y: 5.5 }, now: 0 });
    expect(r).toEqual({ end: 'arrived', moved: false });
    expect(w.active).toBe(false);
  });

  it('start(other) replaces the old target', () => {
    load(emptyLayout(16, 12));
    const w = new WalkTo();
    w.start('ana', 0);
    expect(w.targetId).toBe('ana');
    w.start('ben', 100);
    expect(w.targetId).toBe('ben');
    expect(w.goIn).toBe(false);
    w.start('ben', 200, { goIn: true });
    expect(w.goIn).toBe(true);
  });
});

describe('WalkTo: cancel, end reasons, timing', () => {
  it('cancel returns no direction afterwards and leaves the walker idle', () => {
    load(emptyLayout(16, 12));
    const w = new WalkTo();
    w.start('ana', 0);
    const me = { x: 2.5, y: 5.5 }, target = { x: 12.5, y: 5.5 };
    expect(w.step({ me, target, now: 0 })).not.toBeNull();
    w.cancel('key');
    expect(w.active).toBe(false);
    expect(w.targetId).toBeNull();
    expect(w.step({ me, target, now: 50 })).toBeNull();
  });

  it('ends `left` when the target is gone', () => {
    load(emptyLayout(16, 12));
    const w = new WalkTo();
    w.start('ana', 0);
    expect(w.step({ me: { x: 2.5, y: 5.5 }, target: undefined, now: 0 })).toEqual({ end: 'left', moved: false });
    expect(w.active).toBe(false);
  });

  it('ends `noPath` when the target cannot be reached', () => {
    let l = emptyLayout(16, 12);
    l = wallRow(l, 3, 9, 13);
    l = wallRow(l, 7, 9, 13);
    l = wallColumn(l, 9, 3, 7);
    l = wallColumn(l, 13, 3, 7);
    load(l);
    const w = new WalkTo();
    w.start('ana', 0);
    expect(w.step({ me: { x: 2.5, y: 2.5 }, target: { x: 11.5, y: 5.5 }, now: 0 })).toEqual({ end: 'noPath', moved: false });
  });

  it('ends `timeout` after 60 s', () => {
    load(emptyLayout(16, 12));
    const w = new WalkTo();
    w.start('ana', 1000);
    const me = { x: 2.5, y: 5.5 }, target = { x: 12.5, y: 5.5 };
    expect(w.step({ me, target, now: 1000 })).not.toBeNull();
    expect(w.step({ me, target, now: 1000 + WALK_TIMEOUT_MS - 1 })).toMatchObject({ dir: expect.anything() });
    expect(w.step({ me, target, now: 1000 + WALK_TIMEOUT_MS })).toMatchObject({ end: 'timeout' });
    expect(w.active).toBe(false);
  });

  it('plans again once after 1 s without progress, then ends `stuck`', () => {
    load(emptyLayout(16, 12));
    const w = new WalkTo();
    w.start('ana', 0);
    const me = { x: 2.5, y: 5.5 }, target = { x: 12.5, y: 5.5 };
    w.step({ me, target, now: 0 });
    expect(w.plans).toBe(1);
    w.step({ me, target, now: 500 });
    expect(w.plans).toBe(1);
    expect(w.step({ me, target, now: 1000 })).toMatchObject({ dir: expect.anything() });
    expect(w.plans).toBe(2);
    w.step({ me, target, now: 1500 });
    expect(w.step({ me, target, now: 2000 })).toEqual({ end: 'stuck', moved: true });
  });

  it('does not count a walk that makes progress as stuck', () => {
    load(emptyLayout(40, 12));
    const w = new WalkTo();
    w.start('ana', 0);
    const run = drive(w, { x: 2.5, y: 5.5 }, { target: fixed({ x: 38.5, y: 5.5 }) });
    expect(run.end?.end).toBe('arrived');
    expect(w.plans).toBe(1);
  });
});

describe('WalkTo: a moving target and changes in the world', () => {
  it('plans again for a target that moved more than a tile, no sooner than REPLAN_MS; small moves do not', () => {
    load(emptyLayout(20, 12));
    const w = new WalkTo();
    w.start('ana', 0);
    const me = { x: 2.5, y: 5.5 };
    w.step({ me, target: { x: 12.5, y: 5.5 }, now: 0 });
    expect(w.plans).toBe(1);
    w.step({ me, target: { x: 12.5, y: 9.5 }, now: REPLAN_MS - 100 });
    expect(w.plans).toBe(1);
    w.step({ me: { x: 3.2, y: 5.5 }, target: { x: 12.5, y: 9.5 }, now: REPLAN_MS });
    expect(w.plans).toBe(2);
    expect(Math.floor(w.currentRoute[w.currentRoute.length - 1].y)).toBeGreaterThanOrEqual(8);
    w.step({ me: { x: 4, y: 5.5 }, target: { x: 12.9, y: 9.9 }, now: 2000 });
    expect(w.plans).toBe(2);
  });

  it('ends next to the new spot of a target that walked away', () => {
    load(emptyLayout(20, 12));
    const w = new WalkTo();
    w.start('ana', 0);
    const run = drive(w, { x: 2.5, y: 5.5 }, { target: (t) => (t < 1000 ? { x: 10.5, y: 5.5 } : { x: 16.5, y: 9.5 }) });
    expect(run.end?.end).toBe('arrived');
    expect(Math.hypot(run.me.x - 16.5, run.me.y - 9.5)).toBeLessThanOrEqual(ARRIVE_DIST);
  });

  it('ends `door` when the target walks into a private room, unless I chose Go in', () => {
    load(walledRoom());
    const from = { x: 13.5, y: 9.5 };
    const inRoom = { x: 5.5, y: 5.5 }, outside = { x: 13.5, y: 2.5 };
    const w = new WalkTo();
    w.start('ana', 0);
    const run = drive(w, from, { target: (t) => (t < 600 ? outside : inRoom) });
    expect(run.end?.end).toBe('door');
    expect(tileKey(run.me)).toBe('9,5');

    const g = new WalkTo();
    g.start('ana', 0, { goIn: true });
    const inRun = drive(g, from, { target: fixed(inRoom) });
    expect(inRun.end?.end).toBe('arrived');
    expect(walkRules({ me: from }).contextAt(inRun.me.x, inRun.me.y)).toBe('area:room');
  });

  it('replan() uses the new grid', () => {
    load(emptyLayout(16, 12));
    const w = new WalkTo();
    w.start('ana', 0);
    const me = { x: 2.5, y: 5.5 }, target = { x: 12.5, y: 5.5 };
    w.step({ me, target, now: 0 });
    expect(w.currentRoute).toHaveLength(2);
    load(wallColumn(emptyLayout(16, 12), 8, 1, 10, [2]));
    w.replan();
    w.step({ me, target, now: 10 });
    expect(w.plans).toBe(2);
    expect(along(w.currentRoute).some((p) => tileKey(p) === '8,2')).toBe(true);
  });

  it('replan() uses the new office snapshot', () => {
    load(corridorOffice());
    const me = { x: 8.5, y: 3.5 }, target = { x: 12.5, y: 3.5 };
    const w = new WalkTo();
    w.start('ana', 0, { memberId: 'm-me' });
    w.step({ me, target, now: 0, office: openOffice });
    const crossed = (r: readonly Point[]) => along(r).some((p) => p.x > 9 && p.x < 12 && p.y > 3 && p.y < 5);
    expect(crossed(w.currentRoute)).toBe(true);
    w.replan();
    w.step({ me, target, now: 20, office: lockedOffice('desk-a') });
    expect(w.plans).toBe(2);
    expect(crossed(w.currentRoute)).toBe(false);
  });
});
