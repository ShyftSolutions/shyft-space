import { describe, expect, it } from 'vitest';
import { moveOpFor, DRAG_START_PX, pastThreshold } from '../../src/pointing/drag';

const inQueue = { id: 't1', column: null };
const inColumn = { id: 't2', column: 'c1' };

describe('moveOpFor', () => {
  it('a gap opens a new column there', () => {
    expect(moveOpFor({ gap: 0 }, inQueue)).toEqual({ op: 'move', task: 't1', to: { gap: 0 } });
    expect(moveOpFor({ gap: 3 }, inColumn)).toEqual({ op: 'move', task: 't2', to: { gap: 3 } });
  });

  it('a column takes the card, unless it is already there (the server would change nothing)', () => {
    expect(moveOpFor({ column: 'c2' }, inColumn)).toEqual({ op: 'move', task: 't2', to: { column: 'c2' } });
    expect(moveOpFor({ column: 'c1' }, inColumn)).toBeNull();
    expect(moveOpFor({ column: 'c1' }, inQueue)).toEqual({ op: 'move', task: 't1', to: { column: 'c1' } });
  });

  it('the queue takes cards from columns only', () => {
    expect(moveOpFor({ queue: true }, inColumn)).toEqual({ op: 'move', task: 't2', to: { queue: true } });
    expect(moveOpFor({ queue: true }, inQueue)).toBeNull();
  });

  it('no target, no move', () => {
    expect(moveOpFor(null, inColumn)).toBeNull();
  });
});

describe('pastThreshold', () => {
  it('a click is not a drag until the pointer has moved a few pixels', () => {
    expect(pastThreshold(10, 10, 10 + DRAG_START_PX - 1, 10)).toBe(false);
    expect(pastThreshold(10, 10, 10 + DRAG_START_PX, 10)).toBe(true);
    expect(pastThreshold(10, 10, 13, 14)).toBe(true);
  });
});
