import { describe, expect, it } from 'vitest';
import { BUILTIN_TAGS, type PointingSession, type Task, TIMINGS } from '../../shared/pointing';
import { parseCsv } from '../../shared/pointing-csv';
import {
  deleteAt,
  mayOpenReport,
  pastSummary,
  reportCsv,
  reportFileName,
  reportOf,
  reportText,
  reportTotals,
} from '../../shared/pointing-report';

const task = (n: number, column: string | null, at: number, extra: Partial<Task> = {}): Task => ({
  id: `t${n}`,
  key: `K-${n}`,
  title: `Task ${n}`,
  description: '',
  issueType: '',
  status: '',
  priority: '',
  extra: { estimate: '', project: '', assignee: '' },
  column,
  order: n,
  ...(column ? { by: 'p2', at } : {}),
  ...extra,
});

const END = Date.UTC(2026, 11, 13, 17, 30);

/** Three columns holding 2, 1 and 3 cards, one ticket left in the queue. */
function ended(extra: Partial<PointingSession> = {}): PointingSession {
  return {
    v: 1,
    id: '0f8fad5b-d9cb-469f-a165-70867728950e',
    roomId: 'meet-b',
    roomName: 'Meeting Room B',
    host: 'p1',
    hostHome: 'p1',
    createdAt: END - 3_600_000,
    startedAt: END - 3_000_000,
    endedAt: END,
    turn: 'p2',
    stackMode: true,
    scale: 'fibonacci',
    jiraBase: 'https://x.atlassian.net',
    next: 50,
    participants: [
      { pid: 'p1', member: 'ana', name: 'Ana', guest: false, joinedAt: 1, skipped: true },
      { pid: 'p2', member: 'ben', name: 'Ben', guest: false, joinedAt: 2, skipped: false },
      { pid: 'p3', member: 'cy', name: 'Cy', guest: false, joinedAt: 3, skipped: false },
    ],
    columns: [
      { id: 'c20', order: 5 },
      { id: 'c10', order: -1 },
      { id: 'c30', order: 2 },
    ],
    tasks: [
      task(1, 'c10', 10, { tag: 'blocked', title: 'Comma, in title' }),
      task(2, 'c10', 5),
      task(3, 'c30', 7),
      task(4, 'c20', 1),
      task(5, 'c20', 2),
      task(6, 'c20', 3),
      task(7, null, 0),
    ],
    tags: BUILTIN_TAGS.map((t) => ({ ...t })),
    comments: [{ id: 'm40', task: 't1', by: 'p3', name: 'Cy', text: 'needs API', at: 9 }],
    ...extra,
  };
}

describe('reportOf', () => {
  it('lists columns in board order with labels and points by position', () => {
    const r = reportOf(ended());
    expect(r.columns.map((c) => [c.id, c.label, c.points, c.tasks])).toEqual([
      ['c10', '1', 1, 2],
      ['c30', '2', 2, 1],
      ['c20', '3', 3, 3],
    ]);
  });

  it('totals 2·1 + 1·2 + 3·3 = 13 under Fibonacci, with stats', () => {
    const r = reportOf(ended());
    expect(r.stats).toEqual({ durationMs: 3_000_000, totalPoints: 13, tasksPointed: 6, participants: 3 });
    expect(r.deleteAt).toBe(END + TIMINGS.RETENTION_MS);
    expect(deleteAt(ended())).toBe(END + TIMINGS.RETENTION_MS);
  });

  it('gives a past-sessions line with its id, times, tickets pointed and points; none before End', () => {
    const s = ended();
    expect(pastSummary(reportOf(s))).toEqual({ id: s.id, endedAt: END, deleteAt: END + TIMINGS.RETENTION_MS, tasks: 6, points: 13 });
    const live = { ...s };
    delete live.endedAt;
    expect(pastSummary(reportOf(live))).toBeNull();
  });

  it('tasks carry column, points, tag, comments and the Jira link; leftovers are listed', () => {
    const r = reportOf(ended());
    expect(r.tasks.map((t) => t.id)).toEqual(['t2', 't1', 't3', 't4', 't5', 't6']);
    expect(r.tasks[1]).toMatchObject({
      key: 'K-1',
      column: 'c10',
      label: '1',
      points: 1,
      tag: { name: 'Blocked', color: 'red' },
      jira: 'https://x.atlassian.net/browse/K-1',
    });
    expect(r.tasks[1].comments).toEqual([{ id: 'm40', task: 't1', by: 'p3', name: 'Cy', text: 'needs API', at: 9 }]);
    expect(r.queue.map((t) => t.key)).toEqual(['K-7']);
    expect(JSON.stringify(r)).not.toMatch(/"(ana|ben|cy)"/);
  });

  it('follows the scale and the host’s column points', () => {
    expect(reportOf(ended({ scale: 'powers_of_2' })).stats.totalPoints).toBe(2 * 1 + 1 * 2 + 3 * 4);
    const over = ended({
      columns: [
        { id: 'c20', order: 5, points: 20 },
        { id: 'c10', order: -1 },
        { id: 'c30', order: 2 },
      ],
    });
    expect(reportOf(over).stats.totalPoints).toBe(64);
  });
});

describe('reportOf people and length', () => {
  it('lists each person with their display name, turn time and tickets placed, pids only', () => {
    const s = ended();
    s.participants[1] = { ...s.participants[1], turnMs: 95_000 };
    s.participants[2] = { ...s.participants[2], name: 'ben', turnMs: 4_000 };
    s.tasks[2] = { ...s.tasks[2], by: 'p3' };
    const r = reportOf(s);
    expect(r.people).toEqual([
      { pid: 'p1', name: 'Ana', turnMs: 0, placed: 0 },
      { pid: 'p2', name: 'Ben', turnMs: 95_000, placed: 5 },
      { pid: 'p3', name: 'ben (2)', turnMs: 4_000, placed: 1 },
    ]);
    expect(JSON.stringify(r.people)).not.toMatch(/"(ana|cy)"/);
  });

  it('a ticket moved back to the queue counts for nobody', () => {
    const s = ended();
    s.tasks[6] = { ...s.tasks[6], by: 'p3', at: 4 };
    expect(reportOf(s).people.find((p) => p.pid === 'p3')?.placed).toBe(0);
  });

  it('measures the length from Start, so time before Start is left out; never started = from creation', () => {
    expect(reportOf(ended()).stats.durationMs).toBe(3_000_000);
    const unstarted = ended();
    delete unstarted.startedAt;
    expect(reportOf(unstarted).stats.durationMs).toBe(3_600_000);
    const live = ended();
    delete live.endedAt;
    expect(reportOf(live).stats.durationMs).toBe(0);
  });

  it('an old saved session without turn times rebuilds with 0 for everyone', () => {
    const old = JSON.parse(JSON.stringify(ended())) as PointingSession;
    for (const p of old.participants) expect(p.turnMs).toBeUndefined();
    expect(reportOf(old).people.map((p) => p.turnMs)).toEqual([0, 0, 0]);
  });
});

describe('reportText', () => {
  it('has one line per sized ticket in report order, then the totals, and no turn time', () => {
    const s = ended();
    s.participants[1] = { ...s.participants[1], turnMs: 95_000 };
    const text = reportText(reportOf(s));
    expect(text.split('\n')).toEqual([
      'K-2  Task 2  1',
      'K-1  Comma, in title  1',
      'K-3  Task 3  2',
      'K-4  Task 4  3',
      'K-5  Task 5  3',
      'K-6  Task 6  3',
      'Total  6 tickets  13 points',
    ]);
    expect(text).not.toContain('K-7');
    expect(text).not.toMatch(/1:35|95/);
  });

  it('leaves hidden rows out of the lines and the totals; one ticket reads singular', () => {
    const r = reportOf(ended());
    expect(reportText(r, { columns: ['c10', 'c20'] }).split('\n')).toEqual(['K-3  Task 3  2', 'Total  1 ticket  2 points']);
  });

  it('an empty report is only the totals line', () => {
    const s = ended({ tasks: [], columns: [] });
    expect(reportText(reportOf(s))).toBe('Total  0 tickets  0 points');
  });
});

describe('reportTotals', () => {
  it('hiding the middle column gives 11; hiding a task takes it out too', () => {
    const r = reportOf(ended());
    expect(reportTotals(r, { columns: ['c30'], tasks: [] })).toEqual({ totalPoints: 11, tasksPointed: 5 });
    expect(reportTotals(r, { columns: [], tasks: ['t4'] })).toEqual({ totalPoints: 10, tasksPointed: 5 });
    expect(reportTotals(r, { columns: [], tasks: [] })).toEqual({ totalPoints: 13, tasksPointed: 6 });
  });
});

describe('reportCsv', () => {
  it('has the five headers, quotes a title with a comma and leaves hidden rows out', () => {
    const r = reportOf(ended());
    const text = reportCsv(r, { columns: ['c30'], tasks: ['t5'] });
    expect(text).toContain('"Comma, in title"');
    expect(parseCsv(text)).toEqual([
      ['ID', 'Title', 'Column', 'Points', 'Tag'],
      ['K-2', 'Task 2', '1', '1', ''],
      ['K-1', 'Comma, in title', '1', '1', 'Blocked'],
      ['K-4', 'Task 4', '3', '3', ''],
      ['K-6', 'Task 6', '3', '3', ''],
    ]);
  });
});

describe('reportFileName and access', () => {
  it('is <room-slug>-<date>-report.csv', () => {
    expect(reportFileName('Meeting Room B', END)).toBe('meeting-room-b-2026-12-13-report.csv');
    expect(reportFileName('  ✨ ', END)).toBe('pointing-2026-12-13-report.csv');
  });

  it('opens to participants and admins only', () => {
    const s = ended();
    expect(mayOpenReport(s, 'cy', false)).toBe(true);
    expect(mayOpenReport(s, 'walt', false)).toBe(false);
    expect(mayOpenReport(s, 'walt', true)).toBe(true);
  });
});
