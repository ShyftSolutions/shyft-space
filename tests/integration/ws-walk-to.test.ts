import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunningServer } from '../../server/app';
import { SPAWN, areaAt, areaById, compileDefault, setWorld } from '../../shared/map';
import { RUN_MULT, WALK_SPEED } from '../../shared/movement';
import { findPath, smoothPath, walkRules, type Point, type WalkContext } from '../../shared/path';
import type { OfficeSnapshot } from '../../shared/protocol';
import { connectClient, newMemberId, startTestServer, type TestClient } from './helpers';

// "Go to" walks a planned route (shared/path.ts) with ordinary state messages. These prove the server takes such a walk
// as an honest one (speed check on, as production runs), that arriving opens the call, and that a planned route never
// takes anyone into a private room they may not be in (Principle III).

vi.setConfig({ testTimeout: 15_000 });

let server: RunningServer | undefined;
let clients: TestClient[] = [];
afterEach(async () => {
  clients.forEach((c) => c.close());
  clients = [];
  await server?.close();
  server = undefined;
  for (const id of ['meet-a', 'meet-b']) Object.assign(areaById(id)!, { capacity: undefined, restricted: false, allowed: [] });
  setWorld(compileDefault());
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const boot = async () => {
  server = await startTestServer({ moveSpeedCheck: true });
  return server;
};
const join = async (name: string, memberId = newMemberId()) => {
  const c = await connectClient(server!.port, name, { memberId });
  clients.push(c);
  return c;
};
const office = (c: TestClient): OfficeSnapshot | null => {
  const m = c.all('office').at(-1);
  return m ?? null;
};
const insideRoom = (p: Point, id: string) => areaAt(p.x, p.y)?.id === id;

/** The route the client walker follows: A*, then smoothed. */
function plan(c: TestClient, me: Point, target: Point, memberId: string, goIn: WalkContext | null = null): Point[] {
  const rules = walkRules({ me, target, meMemberId: memberId, office: office(c), goIn });
  const route = findPath(me, rules);
  expect(route).not.toBeNull();
  return smoothPath(route!, rules);
}

/** Every position a walk along `route` sends, `speed / 15` tiles apart (the client sends ~15 states a second). */
function steps(route: Point[], speed: number): Point[] {
  const len = speed / 15;
  const out: Point[] = [];
  let at = { ...route[0] };
  for (const to of route.slice(1)) {
    for (;;) {
      const d = Math.hypot(to.x - at.x, to.y - at.y);
      if (d <= len) {
        at = { ...to };
        out.push(at);
        break;
      }
      at = { x: at.x + ((to.x - at.x) * len) / d, y: at.y + ((to.y - at.y) * len) / d };
      out.push(at);
    }
  }
  return out;
}

/** Sends the positions one every ~66 ms; stops before the first one `stopBefore` says no to. Returns how many went. */
async function walk(c: TestClient, positions: Point[], stopBefore?: (p: Point) => boolean): Promise<number> {
  let prev = positions[0];
  let sent = 0;
  for (const p of positions) {
    if (stopBefore?.(p)) break;
    c.send({ t: 'state', x: p.x, y: p.y, a: Math.atan2(p.y - prev.y, p.x - prev.x), mode: '2d', moving: true });
    prev = p;
    sent++;
    await sleep(66);
  }
  return sent;
}

const refusalsOf = (c: TestClient) => ({
  correct: c.all('correct').length,
  layout: c.all('teleport').filter((t) => t.reason === 'layout').length,
});

describe('a planned walk', () => {
  // A stands in the open office, east of the desk rows; B comes from the lobby (the spawn point).
  const A_SPOT = { x: 26.5, y: 13.5 };

  for (const [label, speed] of [
    ['walking', WALK_SPEED],
    ['running', WALK_SPEED * RUN_MULT],
  ] as const) {
    it(`is never refused when ${label}, and arriving opens the call`, async () => {
      await boot();
      const a = await join('Ana');
      a.at(A_SPOT.x, A_SPOT.y);
      await sleep(150);
      const idB = newMemberId();
      const b = await join('Ben', idB);
      await sleep(150);
      expect(b.links().some((l) => l.peer === a.id)).toBe(false);

      const route = plan(b, SPAWN, A_SPOT, idB);
      const stats = server!.moveStats();
      const t0 = Date.now();
      await walk(b, steps(route, speed));
      const lastStep = Date.now();
      expect(lastStep - t0).toBeLessThan(5000);

      await Promise.all([
        a.untilLinks((l) => l.some((x) => x.peer === b.id), 2000),
        b.untilLinks((l) => l.some((x) => x.peer === a.id), 2000),
      ]);
      expect(Date.now() - lastStep).toBeLessThan(2000);
      expect(refusalsOf(b)).toEqual({ correct: 0, layout: 0 });
      expect(server!.moveStats()).toEqual(stats);
      // B is next to A, not on A's tile.
      const end = route.at(-1)!;
      expect(Math.hypot(end.x - A_SPOT.x, end.y - A_SPOT.y)).toBeLessThanOrEqual(1.5);
    });
  }
});

describe('a planned walk keeps out of private rooms', () => {
  it('stops at the door of a restricted room; with Go in the first step inside is turned away and nobody sees it', async () => {
    await boot();
    const room = areaById('meet-b')!;
    const idA = newMemberId();
    const idB = newMemberId();
    room.restricted = true;
    room.allowed = [idA];

    const A_SPOT = { x: 30.5, y: 3.5 };
    const a = await join('Ana', idA);
    a.at(A_SPOT.x, A_SPOT.y);
    await a.next('office', (m) => m.areas.find((x) => x.id === 'meet-b')?.occupants === 1);
    const b = await join('Ben', idB);
    const START = { x: 36.5, y: 11.5 }; // the open office, below Meeting Room B
    b.at(START.x, START.y);
    await sleep(150);

    // Without Go in: the route ends at the door and never enters a private room; walking it is never refused.
    const toDoor = plan(b, START, A_SPOT, idB);
    const doorSteps = steps(toDoor, WALK_SPEED);
    for (const p of [...toDoor, ...doorSteps]) expect(areaAt(p.x, p.y)?.private ?? false).toBe(false);
    const end = toDoor.at(-1)!;
    expect(areaAt(end.x, end.y - 1)?.id).toBe('meet-b'); // the door tile: the room is the next tile north
    await walk(b, doorSteps);
    await sleep(150);
    expect(refusalsOf(b)).toEqual({ correct: 0, layout: 0 });

    // With Go in the planner leads inside; the server turns B away on the first step in.
    const goIn = plan(b, end, A_SPOT, idB, 'area:meet-b');
    const inSteps = steps(goIn, WALK_SPEED);
    expect(inSteps.some((p) => insideRoom(p, 'meet-b'))).toBe(true);
    await walk(b, inSteps, (p) => insideRoom(p, 'meet-b'));
    const firstIn = inSteps.find((p) => insideRoom(p, 'meet-b'))!;
    b.send({ t: 'state', x: firstIn.x, y: firstIn.y, a: 0, mode: '2d', moving: true });
    expect(await b.next('correct')).toMatchObject({ reason: 'restricted', areaId: 'meet-b' });
    await sleep(200);

    expect(b.all('correct')).toHaveLength(1);
    expect(a.all('state').filter((m) => m.id === b.id && insideRoom(m, 'meet-b'))).toEqual([]);
  });

  it('walks past an occupied open meeting room without entering it or joining its call', async () => {
    await boot();
    const A_SPOT = { x: 2.5, y: 2.5 }; // inside Meeting Room A (private, not restricted)
    const a = await join('Ana');
    a.at(A_SPOT.x, A_SPOT.y);
    await a.next('office', (m) => m.areas.find((x) => x.id === 'meet-a')?.occupants === 1);
    const idB = newMemberId();
    const b = await join('Ben', idB);
    const START = { x: 2.5, y: 11.5 }; // the open office, below Meeting Room A
    b.at(START.x, START.y);
    await sleep(150);
    const linksSeen = a.all('links').length;

    // The goal is in the open office east of the room: the shortest line would cut through it.
    const GOAL = { x: 15.5, y: 4.5 };
    const route = plan(b, START, GOAL, idB);
    const all = steps(route, WALK_SPEED * RUN_MULT);
    for (const p of [...route, ...all]) expect(insideRoom(p, 'meet-a')).toBe(false);
    await walk(b, all);
    await sleep(300);

    expect(refusalsOf(b)).toEqual({ correct: 0, layout: 0 });
    for (const m of a.all('links').slice(linksSeen)) {
      expect(m.links.map((l) => l.peer)).not.toContain(b.id);
      expect(m.conversation?.members ?? []).not.toContain(b.id);
    }
    expect(a.links().some((l) => l.peer === b.id)).toBe(false);
    expect(a.all('state').filter((m) => m.id === b.id && insideRoom(m, 'meet-a'))).toEqual([]);
    // B did get there.
    const end = route.at(-1)!;
    expect(Math.hypot(end.x - GOAL.x, end.y - GOAL.y)).toBeLessThanOrEqual(1.5);
  });
});
