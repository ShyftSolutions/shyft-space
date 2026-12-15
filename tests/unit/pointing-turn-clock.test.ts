import { describe, expect, it } from 'vitest';
import {
  type Actor,
  type PointingSession,
  type Presence,
  type SessionOp,
  TIMINGS,
  addImported,
  applyOp,
  createSession,
  presence,
  restored,
  tick,
  turnClock,
  turnCounting,
} from '../../shared/pointing';

// Turn time (ruling Q4): the clock runs for the turn holder while the session runs, they are inside the room and the
// queue still holds tickets. Each step below goes through `turnClock` the way the server's commit points do.

const SID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const ANA = 'member-ana';
const BEN = 'member-ben';
const CY = 'member-cy';
const NAMES: Record<string, string> = { [ANA]: 'Ana', [BEN]: 'Ben', [CY]: 'Cy' };
const T0 = 1_000_000;

interface World {
  s: PointingSession;
  now: number;
  inside: Map<string, Presence>;
}

const actor = (member: string): Actor => ({ member, isAdmin: false });
const ms = (w: World, pid: string) => w.s.participants.find((p) => p.pid === pid)!.turnMs ?? 0;

/** Moves the session to `next` through the clock, as `PointingEngine.update` does. */
function commit(w: World, next: PointingSession) {
  w.s = turnClock(w.s, next, w.now);
}

function op(w: World, member: string, o: SessionOp) {
  const r = applyOp(w.s, actor(member), o, w.now);
  expect(r.refused).toBeUndefined();
  commit(w, r.s);
}

/** The 1 s clock: presence, then tick, as `PointingEngine.tick` does. */
function clock(w: World, dt: number) {
  w.now += dt;
  const p = presence(w.s, w.inside, w.now);
  const t = tick(p.s, w.now);
  commit(w, t.s);
  return t;
}

function walk(w: World, member: string, inside: boolean) {
  if (inside) w.inside.set(member, { name: NAMES[member], guest: false, since: w.now });
  else w.inside.delete(member);
  commit(w, presence(w.s, w.inside, w.now).s);
}

/** Ana hosts (p1, skipped), Ben is p2 and Cy p3; `tasks` tickets in the queue; not started. */
function world(tasks = 3): World {
  const inside = new Map<string, Presence>([ANA, BEN, CY].map((m) => [m, { name: NAMES[m], guest: false, since: T0 }]));
  const w: World = { s: createSession({ id: SID, roomId: 'r', roomName: 'Room', member: ANA, name: 'Ana', guest: false, now: T0 }).s!, now: T0, inside };
  w.now += TIMINGS.JOIN_DWELL_MS;
  commit(w, presence(w.s, inside, w.now).s);
  for (let i = 0; i < tasks; i++) op(w, ANA, { op: 'addTask', key: `K-${i}`, title: `T${i}` });
  return w;
}

function startedWorld(tasks = 3): World {
  const w = world(tasks);
  op(w, ANA, { op: 'start' });
  return w;
}

describe('turnCounting', () => {
  it('is null before Start, the holder while a turn runs, null after End', () => {
    const w = world();
    expect(turnCounting(w.s)).toBeNull();
    expect(w.s.turnSince).toBeUndefined();
    op(w, ANA, { op: 'start' });
    expect(turnCounting(w.s)).toBe('p2');
    op(w, ANA, { op: 'end' });
    expect(turnCounting(w.s)).toBeNull();
  });
});

describe('turnClock at each commit point', () => {
  const cases: { name: string; run: (w: World) => void; expect: Record<string, number>; since: 'now' | 'none' | number }[] = [
    {
      name: 'Start: the first holder’s clock starts at Start',
      run: () => {},
      expect: { p1: 0, p2: 0, p3: 0 },
      since: T0 + TIMINGS.JOIN_DWELL_MS,
    },
    {
      name: 'End turn after 30 s: the holder gets 30 s, the next one starts now',
      run: (w) => {
        w.now += 30_000;
        op(w, BEN, { op: 'endTurn' });
      },
      expect: { p2: 30_000, p3: 0 },
      since: 'now',
    },
    {
      name: 'the host skips the turn',
      run: (w) => {
        w.now += 12_000;
        op(w, ANA, { op: 'endTurn' });
      },
      expect: { p2: 12_000 },
      since: 'now',
    },
    {
      name: 'the holder is turned off',
      run: (w) => {
        w.now += 7_000;
        op(w, ANA, { op: 'skipPerson', p: 'p2', skipped: true });
      },
      expect: { p2: 7_000, p3: 0 },
      since: 'now',
    },
    {
      name: 'End adds the open segment and drops turnSince',
      run: (w) => {
        w.now += 9_000;
        op(w, ANA, { op: 'end' });
      },
      expect: { p2: 9_000 },
      since: 'none',
    },
    {
      name: 'an untick (the server ends a copy with endedAt) adds the open segment',
      run: (w) => {
        w.now += 4_000;
        commit(w, { ...w.s, endedAt: w.now });
      },
      expect: { p2: 4_000 },
      since: 'none',
    },
  ];

  for (const c of cases) {
    it(c.name, () => {
      const w = startedWorld();
      c.run(w);
      for (const [pid, total] of Object.entries(c.expect)) expect(ms(w, pid)).toBe(total);
      if (c.since === 'none') expect(w.s).not.toHaveProperty('turnSince');
      else expect(w.s.turnSince).toBe(c.since === 'now' ? w.now : c.since);
    });
  }

  it('the holder walks out: the clock stops at once, not when the turn passes 10 s later', () => {
    const w = startedWorld();
    w.now += 5_000;
    walk(w, BEN, false);
    expect(w.s.turn).toBe('p2');
    expect(ms(w, 'p2')).toBe(5_000);
    expect(w.s).not.toHaveProperty('turnSince');
    for (let i = 0; i < 9; i++) clock(w, 1_000);
    expect(w.s.turn).toBe('p2');
    clock(w, 1_000); // 10 s away: the turn passes to Cy
    expect(w.s.turn).toBe('p3');
    expect(ms(w, 'p2')).toBe(5_000);
    expect(w.s.turnSince).toBe(w.now);
    w.now += 3_000;
    op(w, ANA, { op: 'end' });
    expect(ms(w, 'p3')).toBe(3_000);
    expect(ms(w, 'p2')).toBe(5_000);
  });

  it('the holder walks out and back before the turn passes: a new segment starts on return', () => {
    const w = startedWorld();
    w.now += 2_000;
    walk(w, BEN, false);
    w.now += 4_000;
    walk(w, BEN, true);
    expect(w.s.turnSince).toBe(w.now);
    w.now += 1_000;
    op(w, BEN, { op: 'endTurn' });
    expect(ms(w, 'p2')).toBe(3_000);
  });

  it('wrap-around with one active person: the clock keeps running, nothing counted twice', () => {
    const w = startedWorld();
    op(w, ANA, { op: 'skipPerson', p: 'p3', skipped: true });
    const since = w.s.turnSince;
    w.now += 10_000;
    op(w, BEN, { op: 'endTurn' }); // back to Ben
    expect(w.s.turn).toBe('p2');
    expect(w.s.turnSince).toBe(since);
    expect(ms(w, 'p2')).toBe(0);
    w.now += 5_000;
    op(w, ANA, { op: 'end' });
    expect(ms(w, 'p2')).toBe(15_000);
  });

  it('open floor stops the clock; an import that refills the queue starts it again', () => {
    const w = startedWorld(2); // Start places the first ticket; one waits
    w.now += 6_000;
    op(w, BEN, { op: 'move', task: w.s.tasks[1].id, to: { gap: 1 } }); // the queue is empty: open floor
    expect(turnCounting(w.s)).toBeNull();
    expect(ms(w, 'p2')).toBe(6_000);
    expect(w.s).not.toHaveProperty('turnSince');
    w.now += 20_000;
    const r = addImported(w.s, ANA, [{ key: 'N-1', title: 'New' }]);
    expect(r.added).toBe(1);
    commit(w, r.s);
    expect(turnCounting(w.s)).toBe('p2');
    expect(w.s.turnSince).toBe(w.now);
    w.now += 1_000;
    op(w, BEN, { op: 'endTurn' });
    expect(ms(w, 'p2')).toBe(7_000);
  });

  it('an empty room ends the session: the clock stopped when the room emptied, End adds nothing more', () => {
    const w = startedWorld();
    w.now += 8_000;
    for (const m of [ANA, BEN, CY]) walk(w, m, false);
    expect(ms(w, 'p2')).toBe(8_000);
    const t = clock(w, TIMINGS.IDLE_END_MS);
    expect(t.end).toBe(true);
    expect(ms(w, 'p2')).toBe(8_000);
    expect(w.s).not.toHaveProperty('turnSince');
  });

  it('a 1 s tick while a turn just runs changes nothing (same reference)', () => {
    const w = startedWorld();
    const before = w.s;
    for (let i = 0; i < 29; i++) clock(w, 1_000);
    expect(w.s).toBe(before);
  });

  it('returns `next` itself when nothing changed', () => {
    const w = startedWorld();
    expect(turnClock(w.s, w.s, w.now + 5_000)).toBe(w.s);
    const next = { ...w.s, jiraBase: 'https://x.atlassian.net' };
    expect(turnClock(w.s, next, w.now + 5_000)).toBe(next);
    const idle = world();
    expect(turnClock(idle.s, idle.s, idle.now)).toBe(idle.s);
  });

  it('never counts a negative segment when the clock steps back', () => {
    const w = startedWorld();
    const next = applyOp(w.s, actor(BEN), { op: 'endTurn' }, w.now - 5_000).s;
    expect(turnClock(w.s, next, w.now - 5_000).participants.find((p) => p.pid === 'p2')!.turnMs ?? 0).toBe(0);
  });

  it('a restart drops the open segment; the clock starts again when the holder is back', () => {
    const w = startedWorld();
    w.now += 4_000;
    op(w, BEN, { op: 'endTurn' }); // Ben 4 s, Cy's turn runs
    w.now += 50_000; // crash during Cy's turn
    w.s = restored(JSON.parse(JSON.stringify(w.s)), w.now);
    expect(w.s).not.toHaveProperty('turnSince');
    expect(ms(w, 'p2')).toBe(4_000);
    expect(turnCounting(w.s)).toBeNull(); // everyone counts as away
    w.now += 2_000;
    for (const m of [ANA, BEN, CY]) walk(w, m, true);
    expect(w.s.turnSince).toBe(w.now);
    w.now += 1_000;
    op(w, CY, { op: 'endTurn' });
    expect(ms(w, 'p3')).toBe(1_000); // the 50 s before the crash are not counted
  });

  it('a v1 session saved without the fields loads and counts from zero', () => {
    const w = startedWorld();
    const old = JSON.parse(JSON.stringify(w.s)) as PointingSession;
    delete old.turnSince;
    for (const p of old.participants) delete p.turnMs;
    w.s = restored(old, w.now);
    expect(w.s.participants.every((p) => p.turnMs === undefined)).toBe(true);
  });
});
