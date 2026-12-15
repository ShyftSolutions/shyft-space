import { describe, expect, it } from 'vitest';
import { History, UNDO_STEPS } from '../../src/builder/history';
import { emptyLayout } from './fixtures/layouts';

const marked = (n: number) => ({ ...emptyLayout(), floor: String(n % 10).repeat(16 * 12) });

describe('builder history', () => {
  it('keeps at most 100 steps', () => {
    const h = new History();
    for (let i = 0; i < 120; i++) h.push(marked(i));
    let current = marked(120);
    let steps = 0;
    for (let l = h.undo(current); l; l = h.undo(current)) {
      current = l;
      steps++;
    }
    expect(steps).toBe(UNDO_STEPS);
    expect(current.floor[0]).toBe('0'.replace('0', String(20 % 10))); // the oldest kept is edit 20
  });

  it('undoes and redoes, and a new edit clears what could be redone', () => {
    const h = new History();
    const a = marked(1), b = marked(2), c = marked(3);
    h.push(a);
    h.push(b);
    expect(h.canUndo()).toBe(true);
    expect(h.canRedo()).toBe(false);
    const back = h.undo(c)!;
    expect(back.floor[0]).toBe('2');
    expect(h.canRedo()).toBe(true);
    const forward = h.redo(back)!;
    expect(forward.floor[0]).toBe('3');
    h.undo(forward);
    h.push(marked(9));
    expect(h.canRedo()).toBe(false);
    expect(new History().undo(a)).toBeNull();
  });
});

describe('builder history while a paint stroke is open', () => {
  it('does nothing on undo or redo until the stroke ends, then one undo takes back the whole stroke', () => {
    const h = new History();
    const earlier = marked(1), before = marked(2), after = marked(3);
    h.push(earlier);
    h.beginStroke(before);
    expect(h.inStroke).toBe(true);
    expect(h.undo(after)).toBeNull();
    expect(h.redo(after)).toBeNull();
    expect(h.endStroke(after)).toBe(true);
    expect(h.inStroke).toBe(false);
    const back = h.undo(after)!;
    expect(back.floor[0]).toBe('2'); // the whole stroke, and not the step before it
    const again = h.redo(back)!;
    expect(again.floor[0]).toBe('3');
    expect(h.undo(again)!.floor[0]).toBe('2');
    expect(h.undo(back)!.floor[0]).toBe('1');
  });

  it('keeps what could be redone until the stroke ends', () => {
    const h = new History();
    h.push(marked(1));
    const back = h.undo(marked(2))!;
    expect(h.canRedo()).toBe(true);
    h.beginStroke(back);
    expect(h.canRedo()).toBe(true);
    expect(h.undo(back)).toBeNull();
  });

  it('ends a stroke that was never closed when the next one starts, and ignores an end with no start', () => {
    const h = new History();
    expect(h.endStroke(marked(1))).toBe(false);
    h.beginStroke(marked(1));
    h.beginStroke(marked(2));
    h.endStroke(marked(3));
    expect(h.inStroke).toBe(false);
    expect(h.undo(marked(3))!.floor[0]).toBe('2');
    expect(h.undo(marked(2))!.floor[0]).toBe('1');
  });

  it('forgets an open stroke when the history is cleared', () => {
    const h = new History();
    h.beginStroke(marked(1));
    h.clear();
    expect(h.inStroke).toBe(false);
    expect(h.endStroke(marked(2))).toBe(false);
    expect(h.canUndo()).toBe(false);
  });
});
