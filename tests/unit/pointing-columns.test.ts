import { describe, expect, it } from 'vitest';
import { apply, ana, ben, idOf, started, view, withTickets } from './pointing-board-fixture';
import { columnPlan, ticketsText } from '../../src/pointing/columns';
import { queueHeader, queuePlan } from '../../src/pointing/queue';

describe('ticketsText', () => {
  it('counts in plain words', () => {
    expect(ticketsText(0)).toBe('0 tickets');
    expect(ticketsText(1)).toBe('1 ticket');
    expect(ticketsText(12)).toBe('12 tickets');
  });
});

describe('columnPlan', () => {
  it('no columns before the first drop', () => {
    expect(columnPlan(view(withTickets()))).toEqual([]);
  });

  it('labels the columns in board order and lists the oldest drop first', () => {
    let s = started(); // A-1 sits in the first column
    s = apply(s, ben, { op: 'move', task: idOf(s, 'A-2'), to: { column: view(s).tasks.find((t) => t.key === 'A-1')!.column! } }, 300);
    const plan = columnPlan(view(s));
    expect(plan).toHaveLength(1);
    expect(plan[0].label).toBe('1');
    expect(plan[0].tasks.map((t) => t.key)).toEqual(['A-1', 'A-2']); // dropped at 200, then 300
    expect(plan[0].countText).toBe('2 tickets');
  });

  it('a new column in a gap takes its place by board order, not by id', () => {
    let s = started();
    s = apply(s, ben, { op: 'move', task: idOf(s, 'A-2'), to: { gap: 0 } }, 300); // left of the first
    const plan = columnPlan(view(s));
    expect(plan.map((c) => c.tasks.map((t) => t.key))).toEqual([['A-2'], ['A-1']]);
    expect(plan.map((c) => c.label)).toEqual(['1', '2']); // the heading is the column's place on the Fibonacci scale
  });
});

describe('queuePlan', () => {
  it('the header says how many wait and whether stack mode is on', () => {
    expect(queueHeader(3, true)).toBe('Queue [3] · Stack mode on');
    expect(queueHeader(0, false)).toBe('Queue [0] · Stack mode off');
    const p = queuePlan(view(withTickets()));
    expect(p.header).toBe('Queue [3] · Stack mode on');
    expect(p.tasks.map((t) => t.key)).toEqual(['A-1', 'A-2', 'A-3']);
    expect(p.empty).toBe(false);
  });

  it('after Start the placed ticket has left the queue', () => {
    const p = queuePlan(view(started()));
    expect(p.tasks.map((t) => t.key)).toEqual(['A-2', 'A-3']);
    expect(p.header).toBe('Queue [2] · Stack mode on');
  });

  it('stack mode off; an empty session offers samples', () => {
    const off = queuePlan(view(apply(withTickets(), ana, { op: 'stack', on: false })));
    expect(off.header).toBe('Queue [3] · Stack mode off');
    const three = withTickets();
    const empty = queuePlan(view(['A-1', 'A-2', 'A-3'].reduce((acc, k) => apply(acc, ana, { op: 'deleteTask', task: idOf(three, k) }), three)));
    expect(empty.empty).toBe(true);
    expect(empty.noTickets).toBe(true);
  });
});
