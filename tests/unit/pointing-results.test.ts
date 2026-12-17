import { describe, expect, it } from 'vitest';
import type { PastSummary, PointingReport } from '../../shared/pointing-report';
import { pointsEdit, resultsPlan, statBlocks, type ResultsContext } from '../../src/pointing/results';

const END = Date.UTC(2026, 11, 14, 10, 0);

function report(extra: Partial<PointingReport> = {}): PointingReport {
  return {
    id: 'r1',
    roomName: 'Meeting Room B',
    createdAt: END - 40 * 60_000,
    endedAt: END,
    deleteAt: END + 12 * 3_600_000,
    scale: 'fibonacci',
    stats: { durationMs: 38 * 60_000, totalPoints: 7, tasksPointed: 3, participants: 3 },
    columns: [
      { id: 'c1', label: '1', points: 1, tasks: 1 },
      { id: 'c2', label: '2', points: 2, tasks: 0 },
      { id: 'c3', label: '3', points: 3, tasks: 2 },
    ],
    tasks: [
      { id: 't1', key: 'A-1', title: 'First', column: 'c1', label: '1', points: 1, tag: { name: 'Bug', color: 'red' }, comments: [], jira: null },
      { id: 't2', key: 'A-2', title: 'Second', column: 'c3', label: '3', points: 3, tag: null, comments: [], jira: null },
      { id: 't3', key: 'A-3', title: 'Third', column: 'c3', label: '3', points: 3, tag: null, comments: [], jira: null },
    ],
    queue: [],
    people: [
      { pid: 'p1', name: 'Ana', turnMs: 30_000, placed: 1 },
      { pid: 'p2', name: 'Ben', turnMs: 95_000, placed: 2 },
      { pid: 'p3', name: 'Cara', turnMs: 30_000, placed: 0 },
    ],
    ...extra,
  };
}

const left = (n: number): PointingReport['queue'] => Array.from({ length: n }, (_, i) => ({ id: `q${i}`, key: `Q-${i}`, title: `Left ${i}`, jira: null }));
const line = (id: string, endedAt: number): PastSummary => ({ id, endedAt, deleteAt: endedAt + 1, tasks: 1, points: 1 });
const ctx = (over: Partial<ResultsContext> = {}): ResultsContext => ({ live: false, past: [line('r1', END)], canNew: true, note: null, ...over });

describe('resultsPlan content', () => {
  it('totals, then only the columns that hold tickets, with label, points and the tickets', () => {
    const p = resultsPlan(report(), 'ended-here', false, ctx());
    expect(p.totals).toBe('3 tickets, 7 points, 38 minutes, 3 people');
    expect(p.columns.map((c) => [c.label, c.points, c.tickets.map((t) => t.key)])).toEqual([
      ['1', 1, ['A-1']],
      ['3', 3, ['A-2', 'A-3']],
    ]);
    expect(p.columns[0].tickets[0]).toEqual({ id: 't1', key: 'A-1', title: 'First', tag: { name: 'Bug', color: 'red' } });
    expect(p.columns[1].tickets[0].tag).toBeNull();
  });

  it('ranks people by turn time, most first, ties by name', () => {
    const p = resultsPlan(report(), 'ended-here', false, ctx());
    expect(p.people.map((x) => [x.name, x.time, x.placed])).toEqual([
      ['Ben', '1:35', '2 placed'],
      ['Ana', '0:30', '1 placed'],
      ['Cara', '0:30', '0 placed'],
    ]);
  });

  it('hides the ranking when nobody has any turn time (old sessions, open floor throughout)', () => {
    const people = report().people.map((x) => ({ ...x, turnMs: 0 }));
    expect(resultsPlan(report({ people }), 'ended-here', false, ctx()).people).toEqual([]);
  });

  it('counts the tickets left in the queue and lists them', () => {
    const p = resultsPlan(report({ queue: left(4) }), 'ended-here', false, ctx());
    expect(p.leftover.count).toBe(4);
    expect(p.leftover.text).toBe('4 tickets left in the queue');
    expect(p.leftover.tickets.map((t) => t.key)).toEqual(['Q-0', 'Q-1', 'Q-2', 'Q-3']);
    expect(resultsPlan(report({ queue: left(1) }), 'ended-here', false, ctx()).leftover.text).toBe('1 ticket left in the queue');
    expect(resultsPlan(report(), 'ended-here', false, ctx()).leftover.count).toBe(0);
  });

  it('always offers Export and Copy', () => {
    const p = resultsPlan(report(), 'ended-here', false, ctx());
    expect([p.export, p.copy]).toEqual([true, true]);
  });
});

describe('resultsPlan edit controls (host only)', () => {
  it('a person who may not edit gets no scale or points fields', () => {
    expect(resultsPlan(report(), 'ended-here', false, ctx()).edit).toBeNull();
    expect(resultsPlan(report(), 'past', false, ctx()).edit).toBeNull();
  });
  it('the host gets the scale (all four) and points fields, also on an opened past report', () => {
    for (const mode of ['ended-here', 'past'] as const) {
      const e = resultsPlan(report(), mode, true, ctx()).edit;
      expect(e?.scale).toBe('fibonacci');
      expect(e?.scales.map((s) => s.id)).toEqual(['fibonacci', 'powers_of_2', 'tshirt', 'linear']);
    }
  });
  it('the read-only copy after the room closed never edits, even if the report said mayEdit', () => {
    expect(resultsPlan(report(), 'left', true, ctx()).edit).toBeNull();
  });
});

describe('resultsPlan buttons', () => {
  it('Close: shown for an opened past report and the read-only copy, not for the results that are the board', () => {
    expect(resultsPlan(report(), 'ended-here', false, ctx()).close).toBe(false);
    expect(resultsPlan(report(), 'past', false, ctx()).close).toBe(true);
    expect(resultsPlan(report(), 'left', false, ctx()).close).toBe(true);
  });

  it('the host with tickets left, no live session and the newest report: "New session with 4 tickets left" carrying this report', () => {
    const p = resultsPlan(report({ queue: left(4) }), 'ended-here', true, ctx());
    expect(p.newSession).toEqual({ label: 'New session with 4 tickets left', carry: 'r1' });
    expect(resultsPlan(report({ queue: left(1) }), 'ended-here', true, ctx()).newSession?.label).toBe('New session with 1 ticket left');
  });

  it('an older ended session (opened from Recent) offers no carry button (C5b)', () => {
    const past = [line('r2', END + 3_600_000), line('r1', END)];
    expect(resultsPlan(report({ queue: left(4) }), 'past', true, ctx({ past })).newSession).toBeNull();
  });

  it('the newest one opened from Recent does offer it; a report the list does not know does not', () => {
    const past = [line('r1', END), line('r0', END - 3_600_000)];
    expect(resultsPlan(report({ queue: left(2) }), 'past', true, ctx({ past })).newSession?.carry).toBe('r1');
    expect(resultsPlan(report({ queue: left(2) }), 'past', true, ctx({ past: [] })).newSession).toBeNull();
  });

  it('a live session, a non-host, or nothing left: no carry button', () => {
    expect(resultsPlan(report({ queue: left(4) }), 'past', true, ctx({ live: true })).newSession).toBeNull();
    expect(resultsPlan(report({ queue: left(4) }), 'past', false, ctx()).newSession).toBeNull();
    expect(resultsPlan(report(), 'past', true, ctx()).newSession).toBeNull();
  });

  it('the host with nothing left, and a member, get a plain "New session" right after End; a guest none', () => {
    expect(resultsPlan(report(), 'ended-here', true, ctx()).newSession).toEqual({ label: 'New session', carry: null });
    expect(resultsPlan(report({ queue: left(3) }), 'ended-here', false, ctx()).newSession).toEqual({ label: 'New session', carry: null });
    expect(resultsPlan(report(), 'ended-here', false, ctx({ canNew: false })).newSession).toBeNull();
  });

  it('the read-only copy offers no new session and carries the server note', () => {
    const p = resultsPlan(report({ queue: left(2) }), 'left', false, ctx({ note: 'This room is no longer a Pointing Room.' }));
    expect(p.newSession).toBeNull();
    expect(p.note).toBe('This room is no longer a Pointing Room.');
    expect(resultsPlan(report(), 'ended-here', false, ctx({ note: 'x' })).note).toBeNull();
  });
});

describe('pointsEdit (Enter or blur in a points field)', () => {
  it('sends nothing when the text is what was drawn (tabbing through)', () => {
    expect(pointsEdit('8', '8')).toEqual({ send: false, revert: false });
    expect(pointsEdit(' 8 ', '8')).toEqual({ send: false, revert: false });
  });
  it('sends the new number', () => {
    expect(pointsEdit('10', '8')).toEqual({ send: true, points: 10 });
    expect(pointsEdit('0', '8')).toEqual({ send: true, points: 0 });
  });
  it('empty means back to the scale', () => {
    expect(pointsEdit('', '8')).toEqual({ send: true, points: null });
    expect(pointsEdit('  ', '8')).toEqual({ send: true, points: null });
  });
  it('puts the old number back for anything that is not a whole number in range', () => {
    for (const raw of ['-1', '2.5', 'abc', '1e3', '10000', '08']) expect(pointsEdit(raw, '8')).toEqual({ send: false, revert: true });
  });
});

describe('statBlocks (the header of the results)', () => {
  const stats = { tasksPointed: 3, totalPoints: 7, participants: 3, durationMs: 38 * 60_000 };
  it('tickets, points, people and the time, each a number and a word', () => {
    expect(statBlocks(stats)).toEqual([
      { value: '3', label: 'tickets' },
      { value: '7', label: 'points' },
      { value: '3', label: 'people' },
      { value: '38', label: 'minutes' },
    ]);
  });
  it('singular words for one, "<1 minute" for a very short session, hours as h:mm', () => {
    const one = statBlocks({ tasksPointed: 1, totalPoints: 1, participants: 1, durationMs: 60_000 });
    expect(one.map((b) => b.label)).toEqual(['ticket', 'point', 'person', 'minute']);
    expect(statBlocks({ ...stats, durationMs: 20_000 })[3]).toEqual({ value: '<1', label: 'minute' });
    expect(statBlocks({ ...stats, durationMs: 65 * 60_000 })[3]).toEqual({ value: '1:05', label: 'hours' });
  });
  it('the plan carries them next to the full sentence', () => {
    const plan = resultsPlan(report(), 'ended-here', false, ctx());
    expect(plan.stats).toHaveLength(4);
    expect(plan.totals).toBe('3 tickets, 7 points, 38 minutes, 3 people');
  });
});
