import { describe, expect, it } from 'vitest';
import { apply, ana, ben, started, view, withTickets } from './pointing-board-fixture';
import { cardState, signature } from '../../src/pointing/task-card';

const task = (v: ReturnType<typeof view>, key: string) => v.tasks.find((t) => t.key === key)!;
const on = { enabled: true, pending: false };

describe('cardState', () => {
  it('the top of the queue in stack mode is "top"; the others are dimmed and cannot be dragged', () => {
    const v = view(withTickets());
    const a = cardState(v, 'p1', task(v, 'A-1'), on);
    expect(a.top).toBe(true);
    expect(a.dimmed).toBe(false);
    const b = cardState(v, 'p1', task(v, 'A-2'), on);
    expect(b.top).toBe(false);
    expect(b.dimmed).toBe(true);
    expect(b.draggable).toBe(false);
  });

  it('with stack mode off nothing is top or dimmed', () => {
    const v = view(apply(withTickets(), ana, { op: 'stack', on: false }));
    for (const k of ['A-1', 'A-2', 'A-3']) {
      const c = cardState(v, 'p1', task(v, k), on);
      expect(c.top).toBe(false);
      expect(c.dimmed).toBe(false);
    }
  });

  it('only the turn holder can pick a card up, and only while the board is live', () => {
    const v = view(started());
    expect(v.head.turn).toBe('p2');
    const a2 = task(v, 'A-2');
    expect(cardState(v, 'p2', a2, on).draggable).toBe(true); // A-2 is the top of the queue now
    expect(cardState(v, 'p3', a2, on).draggable).toBe(false);
    expect(cardState(v, 'p2', a2, { enabled: false, pending: false }).draggable).toBe(false);
  });

  it('a card whose drop is still being placed shows it and cannot be picked up again', () => {
    const v = view(started());
    const c = cardState(v, 'p2', task(v, 'A-2'), { enabled: true, pending: true });
    expect(c.pending).toBe(true);
    expect(c.draggable).toBe(false);
  });

  it('only the last placed ticket carries the last-placed mark; it is never the top', () => {
    const v = view(started());
    const placed = cardState(v, 'p2', task(v, 'A-1'), on);
    expect(placed.lastPlaced).toBe(true);
    expect(placed.top).toBe(false);
    expect(cardState(v, 'p2', task(v, 'A-2'), on).lastPlaced).toBe(false);
  });

  it('carries the tag and the comment count', () => {
    const v = view(withTickets());
    const c = cardState(v, 'p1', task(v, 'A-1'), on);
    expect(c.tag?.id).toBe('ready-for-dev');
    expect(c.comments).toBe(0);
  });

  it('a person who is not listed sees every card read-only', () => {
    const v = view(started());
    for (const t of v.tasks) expect(cardState(v, null, t, on).draggable).toBe(false);
  });
});

describe('signature', () => {
  it('changes with the ticket and with what the person may do, not with other tickets', () => {
    const v = view(started());
    const a2 = task(v, 'A-2');
    const mine = signature(a2, cardState(v, 'p2', a2, on));
    const theirs = signature(a2, cardState(v, 'p3', a2, on));
    expect(mine).not.toBe(theirs);
    const moved = view(apply(started(), ben, { op: 'tag', task: a2.id, tag: 'blocked' }));
    const a2b = task(moved, 'A-2');
    expect(signature(a2b, cardState(moved, 'p2', a2b, on))).not.toBe(mine);
    expect(signature(a2, cardState(v, 'p2', a2, on))).toBe(mine);
  });
});
