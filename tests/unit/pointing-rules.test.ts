import { describe, expect, it } from 'vitest';
import {
  BUILTIN_TAGS,
  HOST_ONLY,
  type Column,
  type Participant,
  type PointingSession,
  type Task,
  TIMINGS,
  dropEmptyColumns,
  gapOrder,
  insertColumn,
  isHost,
  lastPlaced,
  mayEditReport,
  mayMove,
  moveRefusal,
  nextHost,
  nextTurn,
  openFloor,
  queue,
  renumber,
  rotation,
  stackTop,
} from '../../shared/pointing';

const person = (n: number, extra: Partial<Participant> = {}): Participant => ({
  pid: `p${n}`,
  member: `m${n}`,
  name: `Person ${n}`,
  guest: false,
  joinedAt: n * 10,
  skipped: false,
  ...extra,
});

const task = (n: number, extra: Partial<Task> = {}): Task => ({
  id: `t${n}`,
  key: `K-${n}`,
  title: `Task ${n}`,
  description: '',
  issueType: '',
  status: '',
  priority: '',
  extra: { estimate: '', project: '', assignee: '' },
  column: null,
  order: n,
  ...extra,
});

const session = (extra: Partial<PointingSession> = {}): PointingSession => ({
  v: 1,
  id: '0f8fad5b-d9cb-469f-a165-70867728950e',
  roomId: 'meet-b',
  roomName: 'Meeting Room B',
  host: 'p1',
  hostHome: 'p1',
  createdAt: 0,
  turn: null,
  stackMode: true,
  scale: 'fibonacci',
  jiraBase: '',
  next: 100,
  participants: [person(1), person(2), person(3), person(4)],
  tasks: [],
  columns: [],
  tags: BUILTIN_TAGS.map((t) => ({ ...t })),
  comments: [],
  ...extra,
});

describe('rotation and nextTurn', () => {
  const s = session({
    participants: [person(1), person(2, { skipped: true }), person(3, { awaySince: 5 }), person(4)],
  });

  it('is participants by join order minus skipped and away', () => {
    expect(rotation(s)).toEqual(['p1', 'p4']);
  });

  it('goes from #1 to #4 and wraps back to #1', () => {
    expect(nextTurn(s, 'p1')).toBe('p4');
    expect(nextTurn(s, 'p4')).toBe('p1');
  });

  it('moves on from someone who left the rotation to the next one after them', () => {
    expect(nextTurn(s, 'p2')).toBe('p4');
    expect(nextTurn(s, 'p3')).toBe('p4');
  });

  it('starts at the first in the rotation with no turn, and is null when nobody is active', () => {
    expect(nextTurn(s, null)).toBe('p1');
    const none = session({ participants: [person(1, { skipped: true }), person(2, { awaySince: 1 })] });
    expect(nextTurn(none, 'p1')).toBeNull();
    expect(rotation(none)).toEqual([]);
  });

  it('orders by joinedAt, not by list position', () => {
    const t = session({ participants: [person(5, { joinedAt: 50 }), person(6, { joinedAt: 1 })] });
    expect(rotation(t)).toEqual(['p6', 'p5']);
    expect(nextTurn(t, 'p6')).toBe('p5');
  });
});

describe('queue, stack top and open floor', () => {
  it('lists queue tasks by order, the top first', () => {
    const s = session({ tasks: [task(1, { order: 5 }), task(2, { order: 1 }), task(3, { column: 'c1' })] });
    expect(queue(s).map((t) => t.id)).toEqual(['t2', 't1']);
    expect(stackTop(s)?.id).toBe('t2');
  });

  it('opens the floor once started, not ended, with the queue empty', () => {
    const placed = [task(1, { column: 'c1' })];
    expect(openFloor(session({ tasks: placed }))).toBe(false);
    expect(openFloor(session({ tasks: placed, startedAt: 1 }))).toBe(true);
    expect(openFloor(session({ tasks: placed, startedAt: 1, endedAt: 2 }))).toBe(false);
    expect(openFloor(session({ tasks: [task(2)], startedAt: 1 }))).toBe(false);
    expect(stackTop(session())).toBeNull();
  });
});

describe('mayMove', () => {
  const live = (extra: Partial<PointingSession> = {}) =>
    session({
      startedAt: 1,
      turn: 'p2',
      columns: [{ id: 'c1', order: 0 }],
      tasks: [task(1), task(2), task(3, { column: 'c1' })],
      ...extra,
    });

  it('lets the turn holder move the stack top and placed cards', () => {
    expect(mayMove(live(), 'p2', 't1')).toBe(true);
    expect(mayMove(live(), 'p2', 't3')).toBe(true);
  });

  it('keeps everyone else off the board while tasks wait', () => {
    expect(moveRefusal(live(), 'p3', 't1')).toBe('not-your-turn');
  });

  it('lets a non-turn-holder move only on open floor', () => {
    const floor = live({ tasks: [task(3, { column: 'c1' })] });
    expect(mayMove(floor, 'p3', 't3')).toBe(true);
  });

  it('in stack mode only the top queue task is movable', () => {
    expect(moveRefusal(live(), 'p2', 't2')).toBe('not-top');
    expect(mayMove(live({ stackMode: false }), 'p2', 't2')).toBe(true);
  });

  it('refuses skipped and away people, before Start, after End and unknown tasks', () => {
    const floor = { tasks: [task(3, { column: 'c1' })] };
    expect(moveRefusal(live({ ...floor, participants: [person(1), person(2), person(3, { skipped: true })] }), 'p3', 't3')).toBe(
      'not-your-turn',
    );
    expect(moveRefusal(live({ ...floor, participants: [person(1), person(2), person(3, { awaySince: 1 })] }), 'p3', 't3')).toBe(
      'not-your-turn',
    );
    expect(moveRefusal(live({ startedAt: undefined }), 'p2', 't1')).toBe('not-started');
    expect(moveRefusal(live({ endedAt: 5 }), 'p2', 't1')).toBe('ended');
    expect(moveRefusal(live(), 'p2', 't99')).toBe('no-such-task');
    expect(moveRefusal(live(), 'p9', 't1')).toBe('not-listed');
  });
});

describe('host powers', () => {
  it('lists the host-only ops', () => {
    expect([...HOST_ONLY].sort()).toEqual(
      ['deleteTag', 'deleteTask', 'discard', 'end', 'host', 'jira', 'samples', 'skipPerson', 'skipTask', 'stack', 'start'].sort(),
    );
  });

  it('host means the current host pid, original or stand-in', () => {
    const s = session({ host: 'p2', hostHome: 'p1' });
    expect(isHost(s, 'm2')).toBe(true);
    expect(isHost(s, 'm1')).toBe(false);
    expect(isHost(s, 'nobody')).toBe(false);
  });

  it('lets the ended session host or original host edit the report within 12 h', () => {
    const s = session({ host: 'p2', hostHome: 'p1', startedAt: 1, endedAt: 1000 });
    expect(mayEditReport(s, 'm2', 2000)).toBe(true);
    expect(mayEditReport(s, 'm1', 2000)).toBe(true);
    expect(mayEditReport(s, 'm3', 2000)).toBe(false);
    expect(mayEditReport(s, 'm1', 1000 + TIMINGS.RETENTION_MS + 60_000)).toBe(false);
    expect(mayEditReport(session({ startedAt: 1 }), 'm1', 2000)).toBe(false);
  });
});

describe('nextHost', () => {
  it('turn holder a guest: the next non-guest in turn order', () => {
    const s = session({
      startedAt: 1,
      participants: [person(1, { awaySince: 1 }), person(2), person(3, { guest: true }), person(4)],
      turn: 'p3',
    });
    expect(nextHost(s)).toBe('p4');
  });

  it('gives it to the turn holder, not the earlier joiner', () => {
    const s = session({
      startedAt: 1,
      participants: [person(1, { awaySince: 1 }), person(4, { joinedAt: 11 }), person(2, { joinedAt: 12 })],
      turn: 'p2',
    });
    expect(nextHost(s)).toBe('p2');
  });

  it('before Start: the first in the rotation', () => {
    const s = session({
      participants: [person(1, { skipped: true, awaySince: 1 }), person(2), person(3)],
    });
    expect(nextHost(s)).toBe('p2');
  });

  it('with everyone else skipped: the first skipped non-guest by join order', () => {
    const s = session({
      startedAt: 1,
      participants: [
        person(1, { awaySince: 1 }),
        person(2, { skipped: true, guest: true }),
        person(3, { skipped: true }),
        person(4, { skipped: true }),
      ],
    });
    expect(nextHost(s)).toBe('p3');
  });

  it('is null when nobody can take it, never the leaving host or a guest or someone away', () => {
    const s = session({
      startedAt: 1,
      participants: [person(1, { awaySince: 1 }), person(2, { guest: true }), person(3, { awaySince: 2 })],
      turn: 'p1',
    });
    expect(nextHost(s)).toBeNull();
    const hostHasTurn = session({ startedAt: 1, participants: [person(1), person(2)], turn: 'p1' });
    expect(nextHost(hostHasTurn)).toBe('p2');
  });
});

describe('lastPlaced', () => {
  it('is the placed task with the latest time', () => {
    const s = session({
      tasks: [task(1, { column: 'c1', at: 5 }), task(2, { column: 'c1', at: 9 }), task(3, { at: 99 })],
    });
    expect(lastPlaced(s)).toBe('t2');
    expect(lastPlaced(session())).toBeNull();
  });
});

describe('columns and gaps', () => {
  const cols: Column[] = [
    { id: 'c1', order: 0 },
    { id: 'c2', order: 1 },
  ];

  it('puts gap 0 before the first, the last gap after the last, and others midway', () => {
    expect(gapOrder(cols, 0)).toBe(-1);
    expect(gapOrder(cols, 1)).toBe(0.5);
    expect(gapOrder(cols, 2)).toBe(2);
    expect(gapOrder(cols, 9)).toBe(2);
    expect(gapOrder([], 0)).toBe(0);
  });

  it('keeps 60 midpoint inserts in one gap strictly ordered', () => {
    let list: Column[] = [
      { id: 'c1', order: 1 },
      { id: 'c2', order: 2 },
    ];
    for (let i = 0; i < 60; i++) list = insertColumn(list, 1, `n${i}`);
    const orders = [...list].sort((a, b) => a.order - b.order);
    for (let i = 1; i < orders.length; i++) expect(orders[i].order).toBeGreaterThan(orders[i - 1].order);
    expect(orders[0].id).toBe('c1');
    expect(orders[1].id).toBe('n59');
    expect(orders.at(-1)?.id).toBe('c2');
    expect(list).toHaveLength(62);
  });

  it('renumbers keep the order and the host points', () => {
    expect(renumber([{ id: 'b', order: 3, points: 7 }, { id: 'a', order: -2 }])).toEqual([
      { id: 'a', order: 0 },
      { id: 'b', order: 1, points: 7 },
    ]);
  });

  it('drops columns left with no task', () => {
    const s = session({
      columns: [
        { id: 'c1', order: 0 },
        { id: 'c2', order: 1 },
      ],
      tasks: [task(1, { column: 'c2' })],
    });
    expect(dropEmptyColumns(s).map((c) => c.id)).toEqual(['c2']);
  });
});
