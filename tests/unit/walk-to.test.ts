import { afterEach, describe, expect, it } from 'vitest';
import { builtInCatalog } from '../../shared/catalog';
import { compileDefault, moveWithCollision, setWorld } from '../../shared/map';
import { RUN_MULT, WALK_SPEED } from '../../shared/movement';
import { ARRIVE_DIST, REPLAN_MS, walkRules, type Point, type WalkOffice } from '../../shared/path';
import { lineOfSight } from '../../shared/proximity';
import type { Layout } from '../../shared/layout';
import { compileWorld } from '../../shared/world';
import { WALK_TIMEOUT_MS, WalkTo, turnToward, turnsView, type WalkEndReason } from '../../src/walk-to';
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
  office?: (t: number, me: Point) => WalkOffice | null | undefined;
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
    const office = o.office?.(t, me);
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
    expect(w.goIn).toBeNull();
    w.start('ben', 200, { goIn: 'area:room' });
    expect(w.goIn).toBe('area:room');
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

  it('ends `gone` when the target is missing from the list (a lost connection, not a person leaving)', () => {
    load(emptyLayout(16, 12));
    const w = new WalkTo();
    w.start('ana', 0);
    expect(w.step({ me: { x: 2.5, y: 5.5 }, target: undefined, now: 0 })).toEqual({ end: 'gone', moved: false });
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
    g.start('ana', 0, { goIn: 'area:room' });
    const inRun = drive(g, from, { target: fixed(inRoom) });
    expect(inRun.end?.end).toBe('arrived');
    expect(walkRules({ me: from }).contextAt(inRun.me.x, inRun.me.y)).toBe('area:room');
  });

  it('Go in for one room ends `door` outside a second room the target moves to, after leaving the first', () => {
    // Two walled rooms: a inside 4..8 × 4..7 with its doorway at (9, 5); b inside 14..18 × 4..7 with its doorway at (13, 5).
    let l = emptyLayout(24, 12);
    l = wallRow(wallRow(l, 3, 3, 9), 8, 3, 9);
    l = wallColumn(wallColumn(l, 3, 3, 8), 9, 3, 8, [5]);
    l = wallRow(wallRow(l, 3, 13, 19), 8, 13, 19);
    l = wallColumn(wallColumn(l, 13, 3, 8, [5]), 19, 3, 8);
    l = withRoom(withRoom(l, { id: 'a', private: true, rects: [[4, 4, 8, 7]] }), { id: 'b', private: true, rects: [[14, 4, 18, 7]] });
    load(l);
    const ctx = (p: Point) => walkRules({ me: p }).contextAt(p.x, p.y);
    const inA = { x: 5.5, y: 5.5 }, inB = { x: 16.5, y: 5.5 };
    let entered = false;
    const w = new WalkTo();
    w.start('ana', 0, { goIn: 'area:a' });
    const run = drive(w, { x: 11.5, y: 10.5 }, {
      office: (_t, me) => {
        if (ctx(me) === 'area:a') entered = true;
        return null;
      },
      target: () => (entered ? inB : inA),
    });
    expect(entered).toBe(true);
    expect(run.end?.end).toBe('door');
    expect(run.positions.some((p) => ctx(p) === 'area:b')).toBe(false);
    const seen: string[] = [];
    for (const p of run.positions) if (seen.at(-1) !== ctx(p)) seen.push(ctx(p));
    expect(seen).toEqual(['open', 'area:a', 'open']);
    expect(tileKey(run.me)).toBe('13,5'); // b's doorway: open, next to the room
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

// The step guard (E1, Principle III). Each test drives the body with the real moveWithCollision and checks the
// context of every position on the way, at walk speed (short frames) and at run speed (long frames).
const SPEEDS = [
  ['walk', WALK_SPEED, 1 / 60],
  ['run', WALK_SPEED * RUN_MULT, 0.1],
] as const;

describe.each(SPEEDS)('step guard at %s speed', (_name, speed, dt) => {
  it('1. round the outside corners of a private room, no centre is ever on a room tile', () => {
    load(roomInTheWay());
    const base = walkRules({ me: { x: 2.5, y: 3.5 } });
    const target = { x: 17.5, y: 3.5 };
    for (const from of [{ x: 2.5, y: 3.5 }, { x: 5.5, y: 0.5 + 1 }, { x: 4.5, y: 9.5 }]) {
      const w = new WalkTo();
      w.start('ana', 0);
      const run = drive(w, from, { target: fixed(target), speed, dt });
      expect(run.end?.end).toBe('arrived');
      for (const p of run.positions) expect(base.contextAt(p.x, p.y), `at ${p.x},${p.y}`).toBe('open');
    }
  });

  it('2. a slide off a wall into a room is refused, the walk plans again and still arrives, never inside', () => {
    // Room below row 5; a wall tile at (8, 4) beside it. A shove with an east part and a south part slides the body
    // along the wall, which leaves it with only the south part: its centre would land inside the room.
    load(withWall(withRoom(emptyLayout(20, 12), { id: 'room', private: true, rects: [[4, 5, 12, 9]] }), 8, 4, '#'));
    const base = walkRules({ me: { x: 2.5, y: 2.5 } });
    const me = { x: 7.5, y: 4.5 }, target = { x: 16.5, y: 3.5 };
    const w = new WalkTo();
    w.start('ana', 0);
    expect(w.step({ me, target, now: 0 })).not.toBeNull();
    const slid = moveWithCollision(me.x, me.y, 0.4, 0.8);
    expect(slid.x).toBe(me.x);
    expect(base.contextAt(slid.x, slid.y)).toBe('area:room');
    expect(w.allows(me, slid)).toBe(false);

    const run = drive(w, me, { target: fixed(target), speed, dt });
    expect(w.plans).toBeGreaterThanOrEqual(2);
    expect(run.end?.end).toBe('arrived');
    for (const p of run.positions) expect(base.contextAt(p.x, p.y)).toBe('open');
  });

  it('2b. a second refused step in a row ends the walk `stuck`; an accepted step in between resets the count', () => {
    load(withWall(withRoom(emptyLayout(20, 12), { id: 'room', private: true, rects: [[4, 5, 12, 9]] }), 8, 4, '#'));
    const me = { x: 7.5, y: 4.5 }, target = { x: 16.5, y: 3.5 };
    const slid = moveWithCollision(me.x, me.y, 0.4, 0.8);
    const ok = { x: 7.6, y: 4.4 };
    const w = new WalkTo();
    w.start('ana', 0);
    w.step({ me, target, now: 0 });
    expect(w.allows(me, slid)).toBe(false);
    expect(w.allows(me, ok)).toBe(true);
    expect(w.allows(me, slid)).toBe(false);
    expect(w.step({ me, target, now: 50 })).toMatchObject({ dir: expect.anything() });
    expect(w.allows(me, slid)).toBe(false);
    expect(w.step({ me, target, now: 100 })).toEqual({ end: 'stuck', moved: true });
    expect(w.active).toBe(false);
  });

  it.each([true, false])('3. a desk locked mid-walk is never entered afterwards (walker told: %s)', (told) => {
    load(corridorOffice());
    const target = { x: 12.5, y: 3.5 }, from = { x: 8.5, y: 3.5 };
    const locked = lockedOffice('desk-a');
    let changed = false;
    const w = new WalkTo();
    w.start('ana', 0, { memberId: 'm-me' });
    const after: Point[] = [];
    const run = drive(w, from, {
      target: fixed(target),
      speed,
      dt: Math.min(dt, 1 / 30),
      // The change comes just before the body reaches the desk (its first tile is x 9).
      office: (_t, me) => {
        if (!changed && me.x >= 8.6) {
          changed = true;
          if (told) w.replan();
        }
        return changed ? locked : openOffice;
      },
    });
    expect(changed).toBe(true);
    // Told: the walker planned round the desk before the step. Not told: the guard refused the step first.
    if (told) expect(run.refusals).toBe(0);
    else expect(run.refusals).toBeGreaterThan(0);
    expect(run.end?.end).toBe('arrived');
    const rules = walkRules({ me: from, meMemberId: 'm-me', office: locked });
    const changeAt = run.positions.findIndex((p) => p.x >= 8.6);
    for (const p of run.positions.slice(changeAt + 1)) after.push(p);
    expect(after.length).toBeGreaterThan(10);
    for (const p of after) expect(rules.contextAt(p.x, p.y), `at ${p.x},${p.y}`).toBe('open');
    // It went the long way: down column 8, along row 9 and up column 12.
    expect(run.positions.some((p) => p.y > 8)).toBe(true);
  });

  it('4. the door of a room: the walk ends on the door tile and no position is on a room tile', () => {
    load(walledRoom());
    const base = walkRules({ me: { x: 13.5, y: 9.5 } });
    const w = new WalkTo();
    w.start('ana', 0);
    const run = drive(w, { x: 13.5, y: 9.5 }, { target: fixed({ x: 5.5, y: 5.5 }), speed, dt });
    expect(run.end?.end).toBe('door');
    expect(tileKey(run.me)).toBe('9,5');
    for (const p of run.positions) expect(base.contextAt(p.x, p.y), `at ${p.x},${p.y}`).toBe('open');
  });
});

describe('turnToward: first person faces the way it walks', () => {
  it('turns by at most the step, toward the heading', () => {
    expect(turnToward(0, 1, 0.25)).toBeCloseTo(0.25, 9);
    expect(turnToward(0, -1, 0.25)).toBeCloseTo(-0.25, 9);
    expect(turnToward(0.9, 1, 0.25)).toBeCloseTo(1, 9);
  });

  it('takes the short way across the ±π seam', () => {
    expect(turnToward(3.0, -3.0, 0.1)).toBeCloseTo(3.1, 9);
    expect(turnToward(-3.0, 3.0, 0.1)).toBeCloseTo(-3.1, 9);
    expect(turnToward(3.1, -3.1, 1)).toBeCloseTo(-3.1 + 2 * Math.PI, 9);
  });

  it('stays put when already facing the heading', () => {
    expect(turnToward(1.2, 1.2, 0.5)).toBe(1.2);
  });
});

describe('turnsView', () => {
  it('is false for a zero-movement mouse event and true when the view really turns', () => {
    expect(turnsView(0, 0)).toBe(false);
    expect(turnsView(3, 0)).toBe(true);
    expect(turnsView(0, -2)).toBe(true);
  });
});
