import { afterEach, describe, expect, it } from 'vitest';
import { builtInCatalog } from '../../shared/catalog';
import { BODY_RADIUS, DESKS, MAP_H, MAP_W, SPAWN, bodyBlocked, compileDefault, isBlocking, setWorld } from '../../shared/map';
import { ARRIVE_DIST, findPath, smoothPath, walkRules, type Point, type WalkOffice, type WalkRules } from '../../shared/path';
import { lineOfSight } from '../../shared/proximity';
import type { Layout } from '../../shared/layout';
import { compileWorld } from '../../shared/world';
import { emptyLayout, smallOffice, withRoom, withWall } from './fixtures/layouts';

const load = (l: Layout) => setWorld(compileWorld(l, builtInCatalog()));
afterEach(() => setWorld(compileDefault()));

const tileKey = (p: Point) => `${Math.floor(p.x)},${Math.floor(p.y)}`;

/** Walls along x = col for rows y0..y1, except the rows in `gaps`. */
function wallColumn(l: Layout, col: number, y0: number, y1: number, gaps: number[] = []): Layout {
  for (let y = y0; y <= y1; y++) if (!gaps.includes(y)) l = withWall(l, col, y, '#');
  return l;
}

/** Walls along y = row for columns x0..x1, except the columns in `gaps`. */
function wallRow(l: Layout, row: number, x0: number, x1: number, gaps: number[] = []): Layout {
  for (let x = x0; x <= x1; x++) if (!gaps.includes(x)) l = withWall(l, x, row, '#');
  return l;
}

/**
 * Every straight piece of the route is walkable by the body, and neither its centre nor its box ever touches a tile
 * the rules forbid (sampled every 0.02 tiles).
 */
function expectClean(points: Point[], rules: WalkRules, startContextOk = true) {
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.02));
    for (let k = 0; k <= n; k++) {
      const x = a.x + ((b.x - a.x) * k) / n, y = a.y + ((b.y - a.y) * k) / n;
      if (i === 0 && k === 0 && startContextOk) continue;
      expect(bodyBlocked(x, y), `body blocked at ${x},${y}`).toBe(false);
      expect(rules.passable(Math.floor(x), Math.floor(y)), `centre tile at ${x},${y}`).toBe(true);
    }
  }
}

/** No diagonal step of a raw route passes the corner of a tile the rules forbid. */
function expectNoCornerCut(points: Point[], rules: WalkRules) {
  for (let i = 1; i + 1 < points.length; i++) {
    const ax = Math.floor(points[i].x), ay = Math.floor(points[i].y);
    const bx = Math.floor(points[i + 1].x), by = Math.floor(points[i + 1].y);
    expect(Math.max(Math.abs(bx - ax), Math.abs(by - ay))).toBe(1);
    if (ax !== bx && ay !== by) {
      expect(rules.passable(bx, ay), `corner ${bx},${ay}`).toBe(true);
      expect(rules.passable(ax, by), `corner ${ax},${by}`).toBe(true);
    }
  }
}

const last = (p: Point[]) => p[p.length - 1];

/** A 20×12 office with a private room (no walls of its own) in the middle of the floor. */
function roomInTheWay(rect: [number, number, number, number] = [6, 1, 13, 7]): Layout {
  return withRoom(emptyLayout(20, 12), { id: 'room', private: true, rects: [rect] });
}

/** A walled private room, inside 4..8 × 4..7, with a doorway at (9, 5). */
function walledRoom(): Layout {
  let l = emptyLayout(16, 12);
  l = wallRow(l, 3, 3, 9);
  l = wallRow(l, 8, 3, 9);
  l = wallColumn(l, 3, 3, 8);
  l = wallColumn(l, 9, 3, 8, [5]);
  return withRoom(l, { id: 'room', private: true, rects: [[4, 4, 8, 7]] });
}

describe('findPath on open floor and round walls', () => {
  it('walks straight across open floor, one segment once smoothed', () => {
    load(emptyLayout(16, 12));
    const me = { x: 2.5, y: 5.5 }, target = { x: 12.5, y: 5.5 };
    const rules = walkRules({ me, target });
    const route = findPath(me, rules)!;
    expect(route).not.toBeNull();
    expect(route[0]).toEqual(me);
    const end = last(route);
    expect(Math.hypot(end.x - target.x, end.y - target.y)).toBeLessThanOrEqual(ARRIVE_DIST);
    expect(rules.endReason).toBe('arrived');
    const smooth = smoothPath(route, rules);
    expect(smooth).toHaveLength(2);
    expect(last(smooth)).toEqual(end);
  });

  it('goes round a wall line through its one gap, never into a blocking tile or past a blocked corner', () => {
    load(wallColumn(emptyLayout(16, 12), 8, 1, 10, [3]));
    const me = { x: 3.5, y: 8.5 }, target = { x: 12.5, y: 8.5 };
    const rules = walkRules({ me, target });
    const route = findPath(me, rules)!;
    expect(route.map(tileKey)).toContain('8,3');
    for (const p of route) expect(isBlocking(Math.floor(p.x), Math.floor(p.y))).toBe(false);
    expectNoCornerCut(route, rules);
    const smooth = smoothPath(route, rules);
    expect(smooth.length).toBeLessThan(route.length);
    expectClean(smooth, rules);
    expect(last(smooth)).toEqual(last(route));
  });

  it('is null when the target is shut in with no way through', () => {
    let l = emptyLayout(16, 12);
    l = wallRow(l, 3, 9, 13);
    l = wallRow(l, 7, 9, 13);
    l = wallColumn(l, 9, 3, 7);
    l = wallColumn(l, 13, 3, 7);
    load(l);
    const me = { x: 2.5, y: 2.5 };
    expect(findPath(me, walkRules({ me, target: { x: 11.5, y: 5.5 } }))).toBeNull();
  });

  it('expands no more tiles than the office has, even for the longest walk in the default office', () => {
    setWorld(compileDefault());
    const me = { x: SPAWN.x, y: SPAWN.y };
    // The open, reachable tile furthest from the spawn.
    let far: Point | null = null, best = -1;
    for (let ty = 0; ty < MAP_H; ty++) {
      for (let tx = 0; tx < MAP_W; tx++) {
        const d = Math.abs(tx - me.x) + Math.abs(ty - me.y);
        if (d <= best || isBlocking(tx, ty)) continue;
        const r = walkRules({ me, target: { x: tx + 0.5, y: ty + 0.5 } });
        if (r.contextAt(tx, ty) !== 'open') continue;
        far = { x: tx + 0.5, y: ty + 0.5 };
        best = d;
      }
    }
    const stats = { expanded: 0 };
    const rules = walkRules({ me, target: far! });
    const route = findPath(me, rules, stats);
    expect(route).not.toBeNull();
    expect(stats.expanded).toBeGreaterThan(0);
    expect(stats.expanded).toBeLessThanOrEqual(MAP_W * MAP_H);
    expectNoCornerCut(route!, rules);
    expectClean(smoothPath(route!, rules), rules);
  });
});

describe('findPath and private rooms (never through other people\'s rooms)', () => {
  it('goes round a private room on the short way, though longer, and never cuts its corners', () => {
    load(roomInTheWay());
    const me = { x: 2.5, y: 3.5 }, target = { x: 17.5, y: 3.5 };
    const rules = walkRules({ me, target });
    const route = findPath(me, rules)!;
    expect(route).not.toBeNull();
    for (const p of route) expect(rules.contextAt(p.x, p.y)).toBe('open');
    expectNoCornerCut(route, rules);
    const smooth = smoothPath(route, rules);
    expectClean(smooth, rules);
    // The body never touches a room tile: it hugs the corners orthogonally.
    for (let i = 0; i + 1 < smooth.length; i++) {
      const a = smooth[i], b = smooth[i + 1];
      for (let k = 0; k <= 200; k++) {
        const x = a.x + ((b.x - a.x) * k) / 200, y = a.y + ((b.y - a.y) * k) / 200;
        for (const [cx, cy] of [[x - BODY_RADIUS, y - BODY_RADIUS], [x + BODY_RADIUS, y + BODY_RADIUS], [x - BODY_RADIUS, y + BODY_RADIUS], [x + BODY_RADIUS, y - BODY_RADIUS]]) {
          expect(rules.contextAt(cx, cy)).toBe('open');
        }
      }
    }
  });

  it('has no way at all when the only way crosses another private room', () => {
    load(roomInTheWay([6, 1, 13, 10]));
    const me = { x: 2.5, y: 3.5 };
    expect(findPath(me, walkRules({ me, target: { x: 17.5, y: 3.5 } }))).toBeNull();
  });

  it('leaves the private room I stand in', () => {
    load(roomInTheWay());
    const me = { x: 8.5, y: 4.5 }, target = { x: 17.5, y: 9.5 };
    const rules = walkRules({ me, target });
    expect(rules.meContext).toBe('area:room');
    const route = findPath(me, rules)!;
    expect(route).not.toBeNull();
    expect(rules.contextAt(last(route).x, last(route).y)).toBe('open');
    expectNoCornerCut(route, rules);
    expectClean(smoothPath(route, rules), rules);
  });

  it('stops at the door of the target\'s room, and goes in only after Go in', () => {
    load(walledRoom());
    const me = { x: 13.5, y: 9.5 }, target = { x: 5.5, y: 5.5 };
    const rules = walkRules({ me, target });
    expect(rules.targetContext).toBe('area:room');
    expect(rules.endReason).toBe('door');
    const route = findPath(me, rules)!;
    expect(tileKey(last(route))).toBe('9,5');
    for (const p of route) expect(rules.contextAt(p.x, p.y)).toBe('open');
    expectClean(smoothPath(route, rules), rules);

    const inRules = walkRules({ me, target, goIn: 'area:room' });
    expect(inRules.endReason).toBe('arrived');
    const inRoute = findPath(me, inRules)!;
    const end = last(inRoute);
    expect(inRules.contextAt(end.x, end.y)).toBe('area:room');
    expect(Math.hypot(end.x - target.x, end.y - target.y)).toBeLessThanOrEqual(ARRIVE_DIST);
    expect(tileKey(end)).not.toBe(tileKey(target));
    expectClean(smoothPath(inRoute, inRules), inRules);
  });
});

describe('Go in names one place', () => {
  /** Two unwalled private rooms, a (2..5 × 2..5) and b (12..15 × 2..5), on a 20×12 floor. */
  const twoRooms = () =>
    withRoom(withRoom(emptyLayout(20, 12), { id: 'a', private: true, rects: [[2, 2, 5, 5]] }), { id: 'b', private: true, rects: [[12, 2, 15, 5]] });
  const me = { x: 9.5, y: 9.5 };

  it('Go in for room a does not make room b passable, nor a once the target is in b', () => {
    load(twoRooms());
    const inB = { x: 13.5, y: 3.5 };
    const rules = walkRules({ me, target: inB, goIn: 'area:a' });
    expect(rules.targetContext).toBe('area:b');
    expect(rules.endReason).toBe('door');
    expect(rules.passable(13, 3)).toBe(false);
    expect(rules.passable(3, 3)).toBe(false);
    expect(rules.allows({ x: 11.5, y: 3.5 }, { x: 12.5, y: 3.5 })).toBe(false);
    const route = findPath(me, rules)!;
    for (const p of route) expect(rules.contextAt(p.x, p.y)).toBe('open');

    const forB = walkRules({ me, target: inB, goIn: 'area:b' });
    expect(forB.endReason).toBe('arrived');
    expect(forB.passable(13, 3)).toBe(true);
    expect(forB.passable(3, 3)).toBe(false);
  });

  it('Go in for a place the target has left gives an ordinary walk when they are in the open', () => {
    load(twoRooms());
    const rules = walkRules({ me, target: { x: 9.5, y: 3.5 }, goIn: 'area:a' });
    expect(rules.endReason).toBe('arrived');
    expect(rules.passable(3, 3)).toBe(false);
  });
});

describe('findPath and desks', () => {
  const office = (over: Partial<Record<'a' | 'b', { locked?: boolean; owner?: string }>> = {}, mode: 'ambient' | 'cubicle' = 'ambient'): WalkOffice => ({
    pods: [{ id: 'pod-a', mode }],
    desks: (['a', 'b'] as const).map((k) => ({
      id: `desk-${k}`,
      locked: !!over[k]?.locked,
      ...(over[k]?.owner ? { owner: { memberId: over[k]!.owner! } } : {}),
    })),
  });
  const deskTiles = (id: string) => new Set(DESKS.find((d) => d.id === id)!.tiles.map((t) => `${t.x},${t.y}`));
  const me = { x: 2.5, y: 4.5 }, across = { x: 14.5, y: 4.5 };

  it('treats someone else\'s locked desk as a wall, and my own as open', () => {
    load(smallOffice());
    const locked = office({ a: { locked: true, owner: 'm-ana' } });
    const rules = walkRules({ me, target: across, meMemberId: 'm-me', office: locked });
    expect(rules.passable(10, 4)).toBe(false);
    const route = findPath(me, rules)!;
    const a = deskTiles('desk-a');
    expect(route.some((p) => a.has(tileKey(p)))).toBe(false);
    expectNoCornerCut(route, rules);
    expectClean(smoothPath(route, rules), rules);

    const mine = walkRules({ me, target: across, meMemberId: 'm-ana', office: locked });
    expect(mine.passable(10, 4)).toBe(true);
  });

  it('stops beside a locked desk the target sits at, and goes in only after Go in', () => {
    load(smallOffice());
    const locked = office({ a: { locked: true, owner: 'm-ana' } });
    const seat = { x: 10.5, y: 4.5 };
    const rules = walkRules({ me, target: seat, meMemberId: 'm-me', office: locked });
    expect(rules.targetContext).toBe('desk:desk-a');
    expect(rules.endReason).toBe('door');
    const route = findPath(me, rules)!;
    const a = deskTiles('desk-a');
    expect(a.has(tileKey(last(route)))).toBe(false);
    expect(route.some((p) => a.has(tileKey(p)))).toBe(false);

    const inRules = walkRules({ me, target: seat, meMemberId: 'm-me', office: locked, goIn: 'desk:desk-a' });
    expect(inRules.endReason).toBe('arrived');
    expect(a.has(tileKey(last(findPath(me, inRules)!)))).toBe(true);
  });

  it('treats a cubicle desk that is not mine or the target\'s as a wall', () => {
    load(smallOffice());
    const cub = office({ a: { owner: 'm-me' } }, 'cubicle');
    const rules = walkRules({ me, target: across, meMemberId: 'm-me', office: cub });
    expect(rules.contextAt(10, 7)).toBe('desk:desk-b');
    expect(rules.passable(10, 7)).toBe(false);
    expect(rules.passable(10, 4)).toBe(true);
    const target = { x: 10.5, y: 7.5 };
    const atB = walkRules({ me, target, meMemberId: 'm-me', office: cub });
    expect(atB.endReason).toBe('door');
    expect(walkRules({ me, target, meMemberId: 'm-me', office: cub, goIn: 'desk:desk-b' }).endReason).toBe('arrived');
  });

  it('uses the pod mode from the layout when there is no office snapshot yet', () => {
    const l = smallOffice();
    l.pods[0].mode = 'cubicle';
    load(l);
    expect(walkRules({ me }).contextAt(10, 7)).toBe('desk:desk-b');
  });

  it('walks round an ambient desk space when an equal open way exists, though it may pass', () => {
    load(smallOffice());
    const rules = walkRules({ me, target: across, meMemberId: 'm-me', office: office() });
    expect(rules.passable(10, 4)).toBe(true);
    expect(rules.cost(10, 4)).toBeGreaterThan(0);
    const route = findPath(me, rules)!;
    const a = deskTiles('desk-a'), b = deskTiles('desk-b');
    expect(route.some((p) => a.has(tileKey(p)) || b.has(tileKey(p)))).toBe(false);
    const smooth = smoothPath(route, rules);
    expectClean(smooth, rules);
    for (let i = 0; i + 1 < smooth.length; i++) {
      for (let k = 0; k <= 100; k++) {
        const x = smooth[i].x + ((smooth[i + 1].x - smooth[i].x) * k) / 100, y = smooth[i].y + ((smooth[i + 1].y - smooth[i].y) * k) / 100;
        expect(a.has(`${Math.floor(x)},${Math.floor(y)}`) || b.has(`${Math.floor(x)},${Math.floor(y)}`)).toBe(false);
      }
    }
  });
});

describe('allows: the step guard', () => {
  it('refuses a step onto a context I may not enter, from this snapshot', () => {
    load(smallOffice());
    const me = { x: 8.5, y: 4.5 }, seat = { x: 10.5, y: 4.5 };
    const open: WalkOffice = { pods: [{ id: 'pod-a', mode: 'ambient' }], desks: [{ id: 'desk-a', locked: false }, { id: 'desk-b', locked: false }] };
    const locked: WalkOffice = { ...open, desks: [{ id: 'desk-a', locked: true }, { id: 'desk-b', locked: false }] };
    expect(walkRules({ me, office: open }).allows(me, { x: 9.5, y: 4.5 })).toBe(true);
    expect(walkRules({ me, office: locked }).allows(me, { x: 9.5, y: 4.5 })).toBe(false);
    expect(walkRules({ me, office: locked }).allows(me, { x: 8.9, y: 4.5 })).toBe(true);
    expect(walkRules({ me, target: seat, office: locked, goIn: 'desk:desk-a' }).allows(me, { x: 9.5, y: 4.5 })).toBe(true);
  });

  it('refuses a step into a private room, but lets me move about inside the one I stand in', () => {
    load(roomInTheWay());
    const outside = { x: 5.5, y: 3.5 };
    expect(walkRules({ me: outside }).allows(outside, { x: 6.1, y: 3.5 })).toBe(false);
    const inside = { x: 8.5, y: 3.5 };
    expect(walkRules({ me: inside }).allows(inside, { x: 9.5, y: 3.5 })).toBe(true);
    expect(walkRules({ me: inside }).allows(inside, { x: 5.5, y: 3.5 })).toBe(true);
  });
});

describe('isGoal: where a walk ends', () => {
  it('is within reach, in sight, in the target\'s context and never on the target\'s tile', () => {
    load(emptyLayout(16, 12));
    const target = { x: 8.5, y: 5.5 };
    const rules = walkRules({ me: { x: 2.5, y: 2.5 }, target });
    expect(rules.isGoal(9.5, 5.5)).toBe(true);
    expect(rules.isGoal(9.5, 6.5)).toBe(true);
    expect(rules.isGoal(8.5, 5.5)).toBe(false);
    expect(rules.isGoal(10.5, 5.5)).toBe(false);
    for (const g of rules.goalTiles()) {
      expect(Math.hypot(g.x + 0.5 - target.x, g.y + 0.5 - target.y)).toBeLessThanOrEqual(ARRIVE_DIST);
      expect(lineOfSight(g.x + 0.5, g.y + 0.5, target.x, target.y)).toBe(true);
    }
  });

  it('is not reached from the wrong side of a thin wall', () => {
    load(wallColumn(emptyLayout(16, 12), 8, 2, 10));
    const target = { x: 9.0, y: 5.5 };
    const rules = walkRules({ me: { x: 2.5, y: 5.5 }, target });
    expect(rules.isGoal(7.5, 5.5)).toBe(false);
    expect(rules.isGoal(10.0, 5.5)).toBe(true);
    const route = findPath({ x: 2.5, y: 5.5 }, rules)!;
    expect(last(route).x).toBeGreaterThan(8);
  });

  it('plans afresh to where the target is now', () => {
    load(emptyLayout(16, 12));
    const me = { x: 2.5, y: 2.5 }, a = { x: 8.5, y: 5.5 }, b = { x: 12.5, y: 5.5 };
    const toA = last(findPath(me, walkRules({ me, target: a }))!);
    const toB = last(findPath(me, walkRules({ me, target: b }))!);
    expect(Math.hypot(toA.x - a.x, toA.y - a.y)).toBeLessThanOrEqual(ARRIVE_DIST);
    expect(Math.hypot(toB.x - b.x, toB.y - b.y)).toBeLessThanOrEqual(ARRIVE_DIST);
  });

  it('returns just the start when I am already there', () => {
    load(emptyLayout(16, 12));
    const me = { x: 9.5, y: 5.5 };
    expect(findPath(me, walkRules({ me, target: { x: 8.5, y: 5.5 } }))).toEqual([me]);
  });
});
