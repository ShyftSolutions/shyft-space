import { describe, expect, it } from 'vitest';
import {
  type Actor,
  type PointingSession,
  type Presence,
  type SessionOp,
  TIMINGS,
  applyOp,
  createSession,
  isHost,
  moveRefusal,
  openFloor,
  presence,
  queue,
  rotation,
  stackTop,
  tick,
} from '../../shared/pointing';
import {
  type PointingView,
  viewIsHost,
  viewMoveRefusal,
  viewOf,
  viewOpenFloor,
  viewQueue,
  viewRotation,
  viewStackTop,
} from '../../shared/pointing-view';

// The view-side rules a browser uses to show buttons must agree with the session rules the server decides with.
// 300 random sessions, each built through createSession, presence, tick and applyOp; checked as JSON (what travels).

const SID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const MEMBERS = ['m-ana', 'm-ben', 'm-cy', 'm-dee', 'eph-guest'];

/** A small seeded random source, so a failure repeats. */
function rng(seed: number) {
  let x = seed >>> 0;
  return () => {
    x = (x * 1664525 + 1013904223) >>> 0;
    return x / 2 ** 32;
  };
}

function randomSession(rand: () => number): PointingSession {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const inside = new Map<string, Presence>();
  for (const m of MEMBERS) if (m === MEMBERS[0] || rand() < 0.7) inside.set(m, { name: m.slice(2), guest: m.startsWith('eph'), since: 0 });
  let s = createSession({ id: SID, roomId: 'r', roomName: 'Room', member: MEMBERS[0], name: 'ana', guest: false, now: 0 }).s!;
  let now = TIMINGS.JOIN_DWELL_MS;
  s = presence(s, inside, now).s;
  const steps = Math.floor(rand() * 60);
  for (let step = 0; step < steps; step++) {
    now += Math.floor(rand() * 8_000);
    const member = pick(MEMBERS);
    const roll = rand();
    if (roll < 0.1) {
      if (inside.has(member)) inside.delete(member);
      else inside.set(member, { name: member.slice(2), guest: member.startsWith('eph'), since: now });
      s = presence(s, inside, now).s;
      continue;
    }
    if (roll < 0.15) {
      s = tick(presence(s, inside, now).s, now).s;
      continue;
    }
    const taskId = s.tasks.length && rand() < 0.95 ? pick(s.tasks).id : 't999';
    const colId = s.columns.length ? pick(s.columns).id : 'c999';
    const pid = s.participants.length ? pick(s.participants).pid : 'p1';
    const ops: SessionOp[] = [
      { op: 'addTask', key: `K-${step}`, title: `Task ${step}` },
      { op: 'addTask', key: `K-${step}`, title: `Task ${step}` },
      { op: 'start' },
      { op: 'start' },
      { op: 'endTurn' },
      { op: 'skipTask' },
      { op: 'stack', on: rand() < 0.5 },
      { op: 'move', task: taskId, to: { gap: Math.floor(rand() * (s.columns.length + 1)) } },
      { op: 'move', task: taskId, to: { gap: Math.floor(rand() * (s.columns.length + 1)) } },
      { op: 'move', task: taskId, to: { column: colId } },
      { op: 'move', task: taskId, to: { queue: true, index: Math.floor(rand() * 3) } },
      { op: 'skipPerson', p: pid, skipped: rand() < 0.4 },
      { op: 'host', to: pid },
      { op: 'deleteTask', task: taskId },
      ...(rand() < 0.1 ? [{ op: 'samples' } as SessionOp] : []),
      ...(rand() < 0.03 ? [{ op: 'end' } as SessionOp] : []),
    ];
    // The host and the turn holder act more often, so host-only ops and moves get through.
    const r = rand();
    const who =
      r < 0.35
        ? (s.participants.find((p) => p.pid === s.host)?.member ?? member)
        : r < 0.7
          ? (s.participants.find((p) => p.pid === s.turn)?.member ?? member)
          : member;
    const actor: Actor = { member: who, isAdmin: rand() < 0.03 };
    s = applyOp(s, actor, pick(ops), now).s;
  }
  return s;
}

describe('view-side rules agree with the session rules', () => {
  it('on 300 random sessions (fixed seed): rotation, queue, stack top, open floor, host, and every move refusal', () => {
    const rand = rng(20261214);
    const seen = { started: 0, ended: 0, openFloor: 0, allowed: 0, codes: new Set<string>() };
    for (let i = 0; i < 300; i++) {
      const s = randomSession(rand);
      const v = JSON.parse(JSON.stringify(viewOf(s))) as PointingView;
      expect(viewRotation(v)).toEqual(rotation(s));
      expect(viewQueue(v).map((t) => t.id)).toEqual(queue(s).map((t) => t.id));
      expect(viewStackTop(v)?.id ?? null).toBe(stackTop(s)?.id ?? null);
      expect(viewOpenFloor(v)).toBe(openFloor(s));
      const pids = [...s.participants.map((p) => p.pid), 'p99', null];
      for (const pid of pids) {
        const member = s.participants.find((p) => p.pid === pid)?.member;
        expect(viewIsHost(v, pid), `host ${pid}`).toBe(member !== undefined && isHost(s, member));
        for (const t of [...s.tasks.map((x) => x.id), 't999']) {
          const want = pid === null ? 'not-listed' : moveRefusal(s, pid, t);
          expect(viewMoveRefusal(v, pid, t), `session ${i}, ${pid} moves ${t}`).toBe(want);
          if (want === null) seen.allowed++;
          else seen.codes.add(want);
        }
      }
      if (s.startedAt !== undefined) seen.started++;
      if (s.endedAt !== undefined) seen.ended++;
      if (openFloor(s)) seen.openFloor++;
    }
    // The random sessions reach every branch of the rule.
    expect(seen.started).toBeGreaterThan(30);
    expect(seen.ended).toBeGreaterThan(3);
    expect(seen.openFloor).toBeGreaterThan(3);
    expect(seen.allowed).toBeGreaterThan(30);
    expect([...seen.codes].sort()).toEqual(['ended', 'no-such-task', 'not-listed', 'not-started', 'not-top', 'not-your-turn']);
  });
});
