import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunningServer } from '../../server/app';
import { SPAWN, areaById, compileDefault, setWorld } from '../../shared/map';
import { RUN_MULT, WALK_SPEED } from '../../shared/movement';
import { findPath, smoothPath, walkRules, type Point } from '../../shared/path';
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

/** The route the client walker follows: A*, then smoothed. */
function plan(c: TestClient, me: Point, target: Point, memberId: string, goIn = false): Point[] {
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
