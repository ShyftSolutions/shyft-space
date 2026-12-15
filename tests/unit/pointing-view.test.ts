import { describe, expect, it } from 'vitest';
import {
  type Actor,
  type PointingSession,
  type Presence,
  type SessionOp,
  TAG_COLORS,
  TIMINGS,
  applyOp,
  createSession,
  presence,
  tick,
} from '../../shared/pointing';
import { applyPatch, diffView, displayNames, viewOf } from '../../shared/pointing-view';

const SID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const MEMBERS = ['member-ana-7f3a', 'member-ben-91c2', 'member-cy-0d4e', 'eph-guest-55'];
const NAME: Record<string, string> = {
  'member-ana-7f3a': 'Ana',
  'member-ben-91c2': 'Sam',
  'member-cy-0d4e': 'Sam',
  'eph-guest-55': 'Guest',
};

/** A small seeded random source, so a failure repeats. */
function rng(seed: number) {
  let x = seed >>> 0;
  return () => {
    x = (x * 1664525 + 1013904223) >>> 0;
    return x / 2 ** 32;
  };
}

function base(): { s: PointingSession; inside: Map<string, Presence> } {
  const inside = new Map<string, Presence>(MEMBERS.map((m) => [m, { name: NAME[m], guest: m.startsWith('eph'), since: 0 }]));
  let s = createSession({ id: SID, roomId: 'r', roomName: 'Room', member: MEMBERS[0], name: 'Ana', guest: false, now: 0 }).s!;
  s = presence(s, inside, TIMINGS.JOIN_DWELL_MS).s;
  return { s, inside };
}

describe('viewOf', () => {
  it('carries pids, office names and counts, never a member id or a description', () => {
    let { s } = base();
    const actor: Actor = { member: MEMBERS[1], isAdmin: false };
    s = applyOp(s, actor, { op: 'addTask', key: 'K-1', title: 'One', description: 'secret words' }, 5).s;
    s = applyOp(s, actor, { op: 'comment', task: s.tasks[0].id, text: 'hello' }, 6).s;
    const v = viewOf(s, new Map([['p2', 'player-42']]));
    const text = JSON.stringify(v);
    for (const m of MEMBERS) expect(text).not.toContain(m);
    expect(text).not.toContain('secret words');
    expect(v.tasks[0]).toMatchObject({ key: 'K-1', title: 'One', comments: 1, tag: 'ready-for-dev' });
    expect(v.tasks[0]).not.toHaveProperty('description');
    expect(v.tasks[0]).not.toHaveProperty('extra');
    expect(v.head).toMatchObject({ host: 'p1', hostHome: 'p1', turn: null, lastPlaced: null, stackMode: true });
    expect(v.participants.map((p) => [p.pid, p.name])).toEqual([
      ['p1', 'Ana'],
      ['p2', 'Sam'],
      ['p3', 'Sam (2)'],
      ['p4', 'Guest'],
    ]);
    expect(v.participants[1]).toEqual({ pid: 'p2', name: 'Sam', guest: false, skipped: false, away: false, player: 'player-42' });
    expect(v.participants[3].guest).toBe(true);
  });

  it('fills head.turnSince while a turn runs and turnMs per person, omitting both when unset or 0', () => {
    let { s } = base();
    const v0 = viewOf(s);
    expect(v0.head).not.toHaveProperty('turnSince');
    for (const p of v0.participants) expect(p).not.toHaveProperty('turnMs');
    s = { ...s, turnSince: 42_000, participants: s.participants.map((p, i) => ({ ...p, turnMs: i === 1 ? 30_000 : 0 })) };
    const v = viewOf(s);
    expect(v.head.turnSince).toBe(42_000);
    expect(v.participants[1].turnMs).toBe(30_000);
    expect(v.participants[0]).not.toHaveProperty('turnMs');
    expect(v.participants[2]).not.toHaveProperty('turnMs');
  });

  it('views a v1 session saved without the turn-time fields with no turnMs and no turnSince', () => {
    const { s } = base();
    const old = JSON.parse(JSON.stringify(s)) as PointingSession;
    expect(old).not.toHaveProperty('turnSince');
    const text = JSON.stringify(viewOf(old));
    expect(text).not.toContain('turnMs');
    expect(text).not.toContain('turnSince');
  });

  it('re-exports displayNames', () => {
    expect(displayNames([{ pid: 'p1', name: 'A', joinedAt: 1 }]).get('p1')).toBe('A');
  });
});

describe('diffView and applyPatch', () => {
  it('an unchanged view diffs to null', () => {
    const { s } = base();
    expect(diffView(viewOf(s), viewOf(s))).toBeNull();
  });

  it('sends only the changed slices and tasks', () => {
    let { s } = base();
    const a: Actor = { member: MEMBERS[0], isAdmin: false };
    s = applyOp(s, a, { op: 'addTask', key: 'A', title: 'A' }, 1).s;
    s = applyOp(s, a, { op: 'addTask', key: 'B', title: 'B' }, 1).s;
    const prev = viewOf(s);
    s = applyOp(s, a, { op: 'tag', task: s.tasks[1].id, tag: 'blocked' }, 2).s;
    const patch = diffView(prev, viewOf(s))!;
    expect(Object.keys(patch)).toEqual(['tasks']);
    expect(patch.tasks?.map((t) => t.key)).toEqual(['B']);
    s = applyOp(s, a, { op: 'deleteTask', task: s.tasks[0].id }, 3).s;
    const p2 = diffView(viewOf(applyOp(s, a, { op: 'sync' }, 3).s), viewOf(s));
    expect(p2).toBeNull();
  });

  it('for 200 random reducer steps, applyPatch(prev, diffView(prev, next)) equals next', () => {
    const rand = rng(12345);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
    let { s, inside } = base();
    let now = TIMINGS.JOIN_DWELL_MS;
    let view = viewOf(s);
    let seen = view;
    let changes = 0;

    for (let step = 0; step < 200; step++) {
      now += Math.floor(rand() * 15_000);
      const member = pick(MEMBERS);
      const actor: Actor = { member, isAdmin: rand() < 0.05 };
      const taskId = s.tasks.length && rand() < 0.95 ? pick(s.tasks).id : 't999';
      const colId = s.columns.length ? pick(s.columns).id : 'c999';
      const tagId = pick(s.tags).id;
      const pid = pick(s.participants).pid;
      const roll = rand();
      if (roll < 0.08) {
        if (inside.has(member)) inside.delete(member);
        else inside.set(member, { name: NAME[member], guest: member.startsWith('eph'), since: now });
        s = presence(s, inside, now).s;
      } else if (roll < 0.12) {
        s = tick(s, now).s;
      } else {
        const ops: SessionOp[] = [
          { op: 'addTask', key: `K-${step}`, title: `Task ${step}`, description: 'd' },
          { op: 'addTask', key: `K-${step}`, title: `Task ${step}` },
          { op: 'start' },
          { op: 'endTurn' },
          { op: 'skipTask' },
          { op: 'stack', on: rand() < 0.5 },
          { op: 'move', task: taskId, to: { gap: Math.floor(rand() * (s.columns.length + 1)) } },
          { op: 'move', task: taskId, to: { column: colId } },
          { op: 'move', task: taskId, to: { queue: true, index: Math.floor(rand() * 3) } },
          { op: 'tag', task: taskId, tag: rand() < 0.2 ? null : tagId },
          { op: 'newTag', name: `tag ${step}`, color: pick(TAG_COLORS), task: taskId },
          { op: 'deleteTag', tag: tagId },
          { op: 'comment', task: taskId, text: `c${step}` },
          { op: 'skipPerson', p: pid, skipped: rand() < 0.5 },
          { op: 'host', to: pid },
          { op: 'jira', url: rand() < 0.5 ? '' : 'https://x.atlassian.net' },
          { op: 'deleteTask', task: taskId },
          { op: 'samples' },
          ...(step > 180 ? [{ op: 'end' } as SessionOp] : []),
        ];
        // The host acts more often so host-only ops get through.
        const who = rand() < 0.4 ? (s.participants.find((p) => p.pid === s.host)?.member ?? member) : member;
        s = applyOp(s, { ...actor, member: who }, pick(ops), now).s;
      }
      const next = viewOf(s);
      const patch = diffView(view, next);
      if (patch) {
        changes++;
        seen = applyPatch(seen, patch);
        expect(JSON.parse(JSON.stringify(patch))).toEqual(patch);
      }
      expect(seen).toEqual(next);
      const text = JSON.stringify(next);
      for (const m of MEMBERS) expect(text).not.toContain(m);
      view = next;
    }
    expect(changes).toBeGreaterThan(60);
    expect(s.startedAt).toBeDefined();
  });
});
