import { describe, expect, it } from 'vitest';
import {
  type Actor,
  LIMITS,
  type Participant,
  type PointingSession,
  REFUSAL_TEXT,
  type RefusalCode,
  type SessionOp,
  TIMINGS,
  addImported,
  applyOp,
  applyReportOp,
  createSession,
  displayNames,
  nextTurn,
  queue,
  stackTop,
} from '../../shared/pointing';

const SID = '0f8fad5b-d9cb-469f-a165-70867728950e';

function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
}

const A: Actor = { member: 'ana', isAdmin: false };
const B: Actor = { member: 'ben', isAdmin: false };
const C: Actor = { member: 'cy', isAdmin: false };
const OUT: Actor = { member: 'walt', isAdmin: false };
const ADMIN: Actor = { member: 'boss', isAdmin: true };

function fresh(now = 1000): PointingSession {
  const made = createSession({ id: SID, roomId: 'meet-b', roomName: 'Meeting Room B', member: 'ana', name: 'Ana', guest: false, now });
  if (!made.s) throw new Error('not made');
  return made.s;
}

/** Lists a person directly (presence() does this in the server). */
function join(s: PointingSession, member: string, name: string, extra: Partial<Participant> = {}): PointingSession {
  const pid = `p${s.next}`;
  return {
    ...s,
    next: s.next + 1,
    participants: [...s.participants, { pid, member, name, guest: false, joinedAt: s.next * 10, skipped: false, ...extra }],
  };
}

/** Applies an op that must succeed, checking the input is never mutated. */
function ok(s: PointingSession, actor: Actor, op: SessionOp, now = 2000): PointingSession {
  const r = applyOp(deepFreeze(s), actor, op, now);
  expect(r.refused, `${op.op} refused`).toBeUndefined();
  return r.s;
}

function no(s: PointingSession, actor: Actor, op: SessionOp, code: RefusalCode, now = 2000): void {
  const r = applyOp(deepFreeze(s), actor, op, now);
  expect(r.refused).toBe(code);
  expect(r.s).toBe(s);
}

const pidOf = (s: PointingSession, member: string) => s.participants.find((p) => p.member === member)!.pid;
const taskBy = (s: PointingSession, key: string) => s.tasks.find((t) => t.key === key)!;
const colIndex = (s: PointingSession, key: string) =>
  [...s.columns].sort((a, b) => a.order - b.order).findIndex((c) => c.id === taskBy(s, key).column);

/** Ana hosts (skipped, as the creator), Ben and Cy take turns, five tickets K1–K5 in the queue. */
function ready(): PointingSession {
  let s = join(join(fresh(), 'ben', 'Ben'), 'cy', 'Cy');
  for (const k of ['K1', 'K2', 'K3', 'K4', 'K5']) s = ok(s, B, { op: 'addTask', key: k, title: `Ticket ${k}` });
  return s;
}

describe('createSession', () => {
  it('makes the creator host and original host, skipped, with the built-in tags', () => {
    const s = fresh();
    expect(s.host).toBe('p1');
    expect(s.hostHome).toBe('p1');
    expect(s.participants).toEqual([{ pid: 'p1', member: 'ana', name: 'Ana', guest: false, joinedAt: 1000, skipped: true }]);
    expect(s.tags.map((t) => t.id)).toEqual(['ready-for-dev', 'needs-updates', 'blocked']);
    expect(s).toMatchObject({ v: 1, id: SID, roomId: 'meet-b', stackMode: true, scale: 'fibonacci', turn: null, createdAt: 1000 });
  });

  it('refuses a guest', () => {
    expect(createSession({ id: SID, roomId: 'r', roomName: 'R', member: 'eph-1', name: 'G', guest: true, now: 1 }).refused).toBe(
      'guest-host',
    );
  });
});

describe('a scripted session', () => {
  it('ends with the expected columns, attributions and turn sequence', () => {
    let s = ready();
    const [ben, cy] = [pidOf(s, 'ben'), pidOf(s, 'cy')];
    const turns: (string | null)[] = [];

    s = ok(s, A, { op: 'start' }, 3000);
    turns.push(s.turn);
    expect(s.turn).toBe(ben);
    // The top ticket moves into a new first column, credited to the turn holder.
    expect(taskBy(s, 'K1')).toMatchObject({ by: ben, at: 3000 });
    expect(s.columns).toHaveLength(1);

    s = ok(s, B, { op: 'endTurn' });
    turns.push(s.turn);
    s = ok(s, C, { op: 'move', task: taskBy(s, 'K2').id, to: { gap: 1 } }, 4000);
    s = ok(s, C, { op: 'endTurn' });
    turns.push(s.turn);
    s = ok(s, B, { op: 'move', task: taskBy(s, 'K3').id, to: { column: taskBy(s, 'K1').column! } }, 5000);
    s = ok(s, B, { op: 'endTurn' });
    turns.push(s.turn);

    // The host skips the top ticket: K4 goes to the bottom, K5 is on top.
    s = ok(s, A, { op: 'skipTask' });
    expect(queue(s).map((t) => t.key)).toEqual(['K5', 'K4']);
    s = ok(s, C, { op: 'move', task: taskBy(s, 'K5').id, to: { gap: 0 } }, 6000);
    s = ok(s, C, { op: 'endTurn' });
    turns.push(s.turn);
    s = ok(s, B, { op: 'move', task: taskBy(s, 'K4').id, to: { gap: 3 } }, 7000);

    // Queue empty: open floor, Cy may adjust although it is Ben's turn.
    expect(stackTop(s)).toBeNull();
    s = ok(s, C, { op: 'move', task: taskBy(s, 'K1').id, to: { column: taskBy(s, 'K2').column! } }, 8000);

    s = ok(s, A, { op: 'end' }, 9000);
    expect(s.endedAt).toBe(9000);
    expect(turns).toEqual([ben, cy, ben, cy, ben]);
    expect(s.columns).toHaveLength(4);
    expect(['K5', 'K3', 'K2', 'K1', 'K4'].map((k) => colIndex(s, k))).toEqual([0, 1, 2, 2, 3]);
    expect(['K1', 'K2', 'K3', 'K4', 'K5'].map((k) => taskBy(s, k).by)).toEqual([cy, cy, ben, ben, cy]);
  });

  it('reports `ended` as an effect of End', () => {
    const s = ok(ready(), A, { op: 'start' });
    expect(applyOp(s, A, { op: 'end' }, 5).effects.ended).toBe(true);
  });
});

describe('ops', () => {
  it('start needs someone in the rotation and happens once', () => {
    no(fresh(), A, { op: 'start' }, 'nobody-active');
    const s = ok(ready(), A, { op: 'start' });
    no(s, A, { op: 'start' }, 'already-started');
  });

  it('start with an empty queue makes no column', () => {
    const s = ok(join(fresh(), 'ben', 'Ben'), A, { op: 'start' });
    expect(s.columns).toEqual([]);
    expect(s.turn).toBe('p2');
  });

  it('end before Start is refused', () => {
    no(ready(), A, { op: 'end' }, 'not-started');
  });

  it('an admin may end any session; others may not', () => {
    const s = ok(ready(), A, { op: 'start' });
    expect(applyOp(s, ADMIN, { op: 'end' }, 7).s.endedAt).toBe(7);
    no(s, B, { op: 'end' }, 'not-host');
    no(s, ADMIN, { op: 'stack', on: false }, 'not-listed');
  });

  describe('discard (a session that never started)', () => {
    it('the host may discard before Start: the effect and a note, the input unchanged', () => {
      const s = deepFreeze(ready());
      const r = applyOp(s, A, { op: 'discard' }, 5);
      expect(r.refused).toBeUndefined();
      expect(r.effects.discarded).toBe(true);
      expect(r.effects.note).toBe('Ana discarded the session');
      expect(r.effects.ended).toBeUndefined();
    });

    it('a stand-in host may discard', () => {
      const s = { ...ready(), host: pidOf(ready(), 'ben') };
      const r = applyOp(deepFreeze(s), B, { op: 'discard' }, 5);
      expect(r.effects).toMatchObject({ discarded: true, note: 'Ben discarded the session' });
    });

    it('an office admin may discard even when not listed', () => {
      const r = applyOp(deepFreeze(ready()), { ...ADMIN, name: 'Boss' }, { op: 'discard' }, 5);
      expect(r.effects).toMatchObject({ discarded: true, note: 'Boss discarded the session' });
      const r2 = applyOp(deepFreeze(ready()), ADMIN, { op: 'discard' }, 5);
      expect(r2.effects).toMatchObject({ discarded: true, note: 'An office admin discarded the session' });
    });

    it('is refused after Start, for a non-host, for someone not listed, and once ended', () => {
      const started = ok(ready(), A, { op: 'start' });
      no(started, A, { op: 'discard' }, 'already-started');
      no(started, ADMIN, { op: 'discard' }, 'already-started');
      no(ready(), B, { op: 'discard' }, 'not-host');
      no(ready(), OUT, { op: 'discard' }, 'not-listed');
      no(ok(started, A, { op: 'end' }), A, { op: 'discard' }, 'ended');
    });
  });

  it('host hand-over by the original host moves host and original host; by a stand-in, host only', () => {
    const s = ready();
    const ben = pidOf(s, 'ben');
    const r = applyOp(s, A, { op: 'host', to: ben }, 5);
    expect(r.s).toMatchObject({ host: ben, hostHome: ben });
    expect(r.effects.note).toBe('Ana made Ben host');
    const standIn = { ...s, host: ben };
    const r2 = ok(standIn, B, { op: 'host', to: pidOf(s, 'cy') });
    expect(r2).toMatchObject({ host: pidOf(s, 'cy'), hostHome: 'p1' });
  });

  it('host may not go to oneself, someone unknown or away, or a guest', () => {
    const s = join(ready(), 'gil', 'Gil', { guest: true });
    no(s, A, { op: 'host', to: 'p1' }, 'no-such-person');
    no(s, A, { op: 'host', to: 'p99' }, 'no-such-person');
    no(join(s, 'dee', 'Dee', { awaySince: 1 }), A, { op: 'host', to: `p${s.next}` }, 'no-such-person');
    no(s, A, { op: 'host', to: pidOf(s, 'gil') }, 'guest-host');
    no(s, B, { op: 'host', to: pidOf(s, 'cy') }, 'not-host');
  });

  it('skipping the turn holder moves the turn; skipping everyone clears it; turning one back on restores it', () => {
    let s = ok(ready(), A, { op: 'start' });
    const [ben, cy] = [pidOf(s, 'ben'), pidOf(s, 'cy')];
    s = ok(s, A, { op: 'skipPerson', p: ben, skipped: true });
    expect(s.turn).toBe(cy);
    s = ok(s, A, { op: 'skipPerson', p: cy, skipped: true });
    expect(s.turn).toBeNull();
    no(s, A, { op: 'endTurn' }, 'nobody-active');
    s = ok(s, A, { op: 'skipPerson', p: cy, skipped: false });
    expect(s.turn).toBe(cy);
    no(s, A, { op: 'skipPerson', p: 'p77', skipped: true }, 'no-such-person');
  });

  it('end turn: the holder or the host, nobody else; one active person keeps the turn', () => {
    let s = ok(ready(), A, { op: 'start' });
    no(s, C, { op: 'endTurn' }, 'not-your-turn');
    s = ok(s, A, { op: 'endTurn' });
    expect(s.turn).toBe(pidOf(s, 'cy'));
    no(ready(), B, { op: 'endTurn' }, 'not-started');
    const solo = ok(ok(join(fresh(), 'ben', 'Ben'), A, { op: 'start' }), B, { op: 'endTurn' });
    expect(solo.turn).toBe('p2');
    expect(nextTurn(solo, 'p2')).toBe('p2');
  });

  it('skipTask with an empty queue is refused', () => {
    no(join(fresh(), 'ben', 'Ben'), A, { op: 'skipTask' }, 'no-such-task');
  });

  it('stack and jira are the host’s', () => {
    const s = ready();
    expect(ok(s, A, { op: 'stack', on: false }).stackMode).toBe(false);
    expect(ok(s, A, { op: 'jira', url: 'https://x.atlassian.net' }).jiraBase).toBe('https://x.atlassian.net');
    no(s, B, { op: 'stack', on: false }, 'not-host');
    no(s, B, { op: 'jira', url: '' }, 'not-host');
  });

  it('moves are refused off-turn, below the top, into a missing column and for a missing task', () => {
    const s = ok(ready(), A, { op: 'start' });
    no(s, C, { op: 'move', task: taskBy(s, 'K2').id, to: { gap: 0 } }, 'not-your-turn');
    no(s, B, { op: 'move', task: taskBy(s, 'K3').id, to: { gap: 0 } }, 'not-top');
    no(s, B, { op: 'move', task: taskBy(s, 'K2').id, to: { column: 'c999' } }, 'no-such-column');
    no(s, B, { op: 'move', task: 't999', to: { gap: 0 } }, 'no-such-task');
    no(ready(), B, { op: 'move', task: taskBy(ready(), 'K1').id, to: { gap: 0 } }, 'not-started');
  });

  it('a card sent back to the queue goes where asked and its empty column goes away', () => {
    let s = ok(ready(), A, { op: 'start' });
    s = ok(s, B, { op: 'move', task: taskBy(s, 'K1').id, to: { queue: true, index: 1 } });
    expect(s.columns).toEqual([]);
    expect(queue(s).map((t) => t.key)).toEqual(['K2', 'K1', 'K3', 'K4', 'K5']);
    expect(taskBy(s, 'K1').by).toBeUndefined();
    s = ok(s, B, { op: 'move', task: taskBy(s, 'K2').id, to: { gap: 0 } });
    s = ok(s, B, { op: 'move', task: taskBy(s, 'K2').id, to: { queue: true } });
    expect(queue(s).at(-1)?.key).toBe('K2');
  });

  it('addTask appends with the default tag and stops at the cap', () => {
    const s = ok(ready(), C, { op: 'addTask', key: 'N-1', title: 'New', description: 'Long text' });
    expect(queue(s).at(-1)).toMatchObject({ key: 'N-1', title: 'New', description: 'Long text', tag: 'ready-for-dev' });
    const full = { ...ready(), tasks: Array.from({ length: LIMITS.tasks }, (_, i) => ({ ...ready().tasks[0], id: `t${1000 + i}` })) };
    no(full, B, { op: 'addTask', key: 'X', title: 'X' }, 'task-cap');
    no(full, A, { op: 'samples' }, 'task-cap');
  });

  it('samples appends the 30 sample tickets for the host only', () => {
    const s = ok(ready(), A, { op: 'samples' });
    expect(s.tasks).toHaveLength(35);
    expect(queue(s)[5].key).toBe('PROJ-123');
    no(ready(), B, { op: 'samples' }, 'not-host');
  });

  it('deleteTask removes the ticket, its comments and an emptied column', () => {
    let s = ok(ready(), A, { op: 'start' });
    const k1 = taskBy(s, 'K1').id;
    s = ok(s, C, { op: 'comment', task: k1, text: 'hi' });
    s = ok(s, A, { op: 'deleteTask', task: k1 });
    expect(s.tasks.find((t) => t.id === k1)).toBeUndefined();
    expect(s.comments).toEqual([]);
    expect(s.columns).toEqual([]);
    no(s, A, { op: 'deleteTask', task: k1 }, 'no-such-task');
    no(s, B, { op: 'deleteTask', task: taskBy(s, 'K2').id }, 'not-host');
  });

  it('tags: one per task, null clears, custom tags up to 20, built-ins cannot be deleted', () => {
    let s = ready();
    const k1 = taskBy(s, 'K1').id;
    s = ok(s, B, { op: 'tag', task: k1, tag: 'blocked' });
    expect(taskBy(s, 'K1').tag).toBe('blocked');
    s = ok(s, B, { op: 'tag', task: k1, tag: null });
    expect(taskBy(s, 'K1').tag).toBeUndefined();
    no(s, B, { op: 'tag', task: k1, tag: 'nope' }, 'no-such-tag');
    no(s, B, { op: 'tag', task: 't999', tag: 'blocked' }, 'no-such-task');

    s = ok(s, C, { op: 'newTag', name: 'Spike', color: 'blue', task: k1 });
    const spike = s.tags.at(-1)!;
    expect(spike).toMatchObject({ name: 'Spike', color: 'blue', builtin: false });
    expect(taskBy(s, 'K1').tag).toBe(spike.id);
    no(s, C, { op: 'newTag', name: 'X', color: 'red', task: 't999' }, 'no-such-task');

    no(s, B, { op: 'deleteTag', tag: spike.id }, 'not-host');
    no(s, A, { op: 'deleteTag', tag: 'blocked' }, 'builtin-tag');
    no(s, A, { op: 'deleteTag', tag: 'gone' }, 'no-such-tag');
    s = ok(s, A, { op: 'deleteTag', tag: spike.id });
    expect(taskBy(s, 'K1').tag).toBeUndefined();

    for (let i = 0; i < LIMITS.customTags; i++) s = ok(s, B, { op: 'newTag', name: `T${i}`, color: 'pink' });
    no(s, B, { op: 'newTag', name: 'one more', color: 'pink' }, 'tag-cap');
  });

  it('comments carry the server name and stop at 50 per ticket', () => {
    let s = ready();
    const k1 = taskBy(s, 'K1').id;
    const r = applyOp(s, C, { op: 'comment', task: k1, text: 'needs API' }, 42);
    expect(r.effects.comment).toMatchObject({ task: k1, by: pidOf(s, 'cy'), name: 'Cy', text: 'needs API', at: 42 });
    s = r.s;
    for (let i = 1; i < LIMITS.commentsPerTask; i++) s = ok(s, B, { op: 'comment', task: k1, text: `c${i}` });
    no(s, B, { op: 'comment', task: k1, text: 'too many' }, 'comment-cap');
    no(s, B, { op: 'comment', task: 't999', text: 'x' }, 'no-such-task');
  });

  it('a session holds at most 1000 comments in all, spread over tickets', () => {
    let s = ready();
    for (let i = 6; i <= 25; i++) s = ok(s, B, { op: 'addTask', key: `K${i}`, title: `Ticket K${i}` });
    const by = pidOf(s, 'ben');
    const comments = s.tasks.flatMap((t) =>
      Array.from({ length: 40 }, (_, i) => ({ id: `m-${t.id}-${i}`, task: t.id, by, name: 'Ben', text: `c${i}`, at: 1 })),
    );
    expect(comments.length).toBe(LIMITS.commentsPerSession);
    const full: PointingSession = { ...s, comments };
    const k1 = taskBy(full, 'K1').id;
    no(full, B, { op: 'comment', task: k1, text: 'one more' }, 'session-comment-cap');
    expect(REFUSAL_TEXT['session-comment-cap']).toBe('This session holds at most 1000 comments.');

    const almost: PointingSession = { ...s, comments: comments.slice(1) };
    const after = ok(almost, B, { op: 'comment', task: k1, text: 'fits' });
    expect(after.comments.length).toBe(LIMITS.commentsPerSession);
  });

  it('detail and sync work for anyone, listed or not, and change nothing', () => {
    let s = ready();
    const k1 = taskBy(s, 'K1').id;
    s = ok(s, C, { op: 'comment', task: k1, text: 'one' });
    const r = applyOp(s, OUT, { op: 'detail', task: k1 }, 5);
    expect(r.s).toBe(s);
    expect(r.effects.detail).toMatchObject({ task: k1, description: '', extra: { estimate: '', project: '', assignee: '' }, comments: [{ text: 'one', name: 'Cy' }] });
    expect(JSON.stringify(r.effects.detail)).not.toContain('cy"');
    expect(applyOp(s, OUT, { op: 'detail', task: 't999' }, 5).refused).toBe('no-such-task');
    expect(applyOp(s, OUT, { op: 'sync' }, 5)).toEqual({ s, effects: {} });
  });

  it('refuses live ops from someone not listed, and anything but reading after End', () => {
    no(ready(), OUT, { op: 'addTask', key: 'X', title: 'X' }, 'not-listed');
    const ended = ok(ok(ready(), A, { op: 'start' }), A, { op: 'end' });
    no(ended, B, { op: 'addTask', key: 'X', title: 'X' }, 'ended');
    no(ended, A, { op: 'end' }, 'ended');
  });
});

describe('report edits', () => {
  /** Ended with Ben standing in as host; Ana the original host; Cy a third participant. */
  function ended(): PointingSession {
    let s = ok(ready(), A, { op: 'start' }, 3000);
    s = { ...s, host: pidOf(s, 'ben') };
    return ok(s, B, { op: 'end' }, 10_000);
  }
  const end = 10_000;

  it('the stand-in host and the original host may change the scale and a column’s points', () => {
    const s = deepFreeze(ended());
    const col = s.columns[0].id;
    const r1 = applyReportOp(s, 'ben', { op: 'columnPoints', session: SID, column: col, points: 20 }, end + 1);
    expect(r1.refused).toBeUndefined();
    expect(r1.s.columns[0].points).toBe(20);
    const r2 = applyReportOp(r1.s, 'ana', { op: 'scale', session: SID, scale: 'powers_of_2' }, end + 2);
    expect(r2.refused).toBeUndefined();
    expect(r2.s.scale).toBe('powers_of_2');
    expect(r2.s.columns[0].points).toBeUndefined();
    const r3 = applyReportOp(r1.s, 'ana', { op: 'columnPoints', session: SID, column: col, points: null }, end + 3);
    expect(r3.s.columns[0].points).toBeUndefined();
  });

  it('a third participant is refused not-host; a missing column no-such-column', () => {
    const s = ended();
    expect(applyReportOp(s, 'cy', { op: 'scale', session: SID, scale: 'linear' }, end + 1).refused).toBe('not-host');
    expect(applyReportOp(s, 'ana', { op: 'columnPoints', session: SID, column: 'c999', points: 1 }, end + 1).refused).toBe(
      'no-such-column',
    );
  });

  it('at End + 12 h 1 min both are refused report-expired', () => {
    const s = ended();
    const late = end + TIMINGS.RETENTION_MS + 60_000;
    expect(applyReportOp(s, 'ben', { op: 'scale', session: SID, scale: 'linear' }, late).refused).toBe('report-expired');
    expect(applyReportOp(s, 'ana', { op: 'scale', session: SID, scale: 'linear' }, late).refused).toBe('report-expired');
  });

  it('a live session is refused not-ended', () => {
    expect(applyReportOp(ready(), 'ana', { op: 'scale', session: SID, scale: 'linear' }, 1).refused).toBe('not-ended');
  });
});

describe('addImported', () => {
  it('lets the host append clamped rows up to the cap and drops bad rows', () => {
    const s = ready();
    const r = addImported(deepFreeze(s), 'ana', [{ key: 'I-1', title: 'Imported', description: 'd' }, { key: '', title: 'x' }, 5]);
    expect(r.refused).toBeUndefined();
    expect(r).toMatchObject({ added: 1, skipped: 2, truncated: 0 });
    expect(queue(r.s).at(-1)).toMatchObject({ key: 'I-1', title: 'Imported', description: 'd', tag: 'ready-for-dev' });
    expect(addImported(s, 'ben', [{ key: 'I', title: 'T' }]).refused).toBe('not-host');
    expect(addImported(s, 'walt', [{ key: 'I', title: 'T' }]).refused).toBe('not-listed');
    const many = Array.from({ length: 600 }, (_, i) => ({ key: `I-${i}`, title: `T${i}` }));
    const big = addImported(s, 'ana', many);
    expect(big.s.tasks).toHaveLength(LIMITS.tasks);
    expect(big).toMatchObject({ added: LIMITS.tasks - 5, skipped: 0, truncated: 600 - (LIMITS.tasks - 5) });
    const full = addImported(big.s, 'ana', [...many.slice(0, 3), { key: '', title: '' }]);
    expect(full).toMatchObject({ added: 0, skipped: 1, truncated: 3 });
    expect(full.refused).toBeUndefined();
    expect(full.s).toBe(big.s);
  });
});

describe('displayNames and refusal texts', () => {
  it('numbers repeated names by join order', () => {
    const names = displayNames([
      { pid: 'p3', name: 'Sam', joinedAt: 30 },
      { pid: 'p1', name: 'Sam', joinedAt: 10 },
      { pid: 'p2', name: 'Kim', joinedAt: 20 },
      { pid: 'p4', name: 'sam', joinedAt: 40 },
    ]);
    expect(Object.fromEntries(names)).toEqual({ p1: 'Sam', p2: 'Kim', p3: 'Sam (2)', p4: 'sam (3)' });
  });

  it('has a plain-words line for every refusal', () => {
    for (const text of Object.values(REFUSAL_TEXT)) expect(text.length).toBeGreaterThan(5);
    expect(REFUSAL_TEXT['not-listed']).toBe(`You join the session after ${TIMINGS.JOIN_DWELL_MS / 1000} seconds in the room.`);
  });
});
