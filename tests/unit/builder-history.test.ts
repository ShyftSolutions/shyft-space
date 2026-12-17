import { describe, expect, it } from 'vitest';
import { History, UNDO_STEPS } from '../../src/builder/history';
import { emptyLayout } from './fixtures/layouts';

const marked = (n: number) => ({ ...emptyLayout(), floor: String(n % 10).repeat(16 * 12) });

describe('builder history', () => {
  it('keeps at most 100 steps', () => {
    const h = new History();
    for (let i = 0; i < 120; i++) h.push(marked(i), 1);
    let current = marked(120);
    let steps = 0;
    for (let l = h.undo(current, 1); l; l = h.undo(current, 1)) {
      current = l.layout;
      steps++;
    }
    expect(steps).toBe(UNDO_STEPS);
    expect(current.floor[0]).toBe('0'.replace('0', String(20 % 10))); // the oldest kept is edit 20
  });

  it('undoes and redoes, and a new edit clears what could be redone', () => {
    const h = new History();
    const a = marked(1), b = marked(2), c = marked(3);
    h.push(a, 1);
    h.push(b, 1);
    expect(h.canUndo()).toBe(true);
    expect(h.canRedo()).toBe(false);
    const back = h.undo(c, 1)!;
    expect(back.layout.floor[0]).toBe('2');
    expect(h.canRedo()).toBe(true);
    const forward = h.redo(back.layout, 1)!;
    expect(forward.layout.floor[0]).toBe('3');
    h.undo(forward.layout, 1);
    h.push(marked(9), 1);
    expect(h.canRedo()).toBe(false);
    expect(new History().undo(a, 1)).toBeNull();
  });
});

describe('builder history keeps the office version each layout was made on', () => {
  it('gives the version back with the layout on undo and on redo', () => {
    const h = new History();
    h.push(marked(1), 3);
    const back = h.undo(marked(2), 4)!;
    expect(back.base).toBe(3);
    expect(back.layout.floor[0]).toBe('1');
    const forward = h.redo(back.layout, back.base)!;
    expect(forward.base).toBe(4);
    expect(forward.layout.floor[0]).toBe('2');
  });

  it('remembers the version a paint stroke started on', () => {
    const h = new History();
    h.beginStroke(marked(1), 3);
    h.endStroke(marked(2));
    expect(h.undo(marked(2), 4)!.base).toBe(3);
  });
});

describe('builder history while a paint stroke is open', () => {
  it('does nothing on undo or redo until the stroke ends, then one undo takes back the whole stroke', () => {
    const h = new History();
    const earlier = marked(1), before = marked(2), after = marked(3);
    h.push(earlier, 1);
    h.beginStroke(before, 1);
    expect(h.inStroke).toBe(true);
    expect(h.undo(after, 1)).toBeNull();
    expect(h.redo(after, 1)).toBeNull();
    expect(h.endStroke(after)).toBe(true);
    expect(h.inStroke).toBe(false);
    const back = h.undo(after, 1)!;
    expect(back.layout.floor[0]).toBe('2'); // the whole stroke, and not the step before it
    const again = h.redo(back.layout, 1)!;
    expect(again.layout.floor[0]).toBe('3');
    expect(h.undo(again.layout, 1)!.layout.floor[0]).toBe('2');
    expect(h.undo(back.layout, 1)!.layout.floor[0]).toBe('1');
  });

  it('keeps what could be redone until the stroke ends', () => {
    const h = new History();
    h.push(marked(1), 1);
    const back = h.undo(marked(2), 1)!.layout;
    expect(h.canRedo()).toBe(true);
    h.beginStroke(back, 1);
    expect(h.canRedo()).toBe(true);
    expect(h.undo(back, 1)).toBeNull();
  });

  it('ends a stroke that was never closed when the next one starts, and ignores an end with no start', () => {
    const h = new History();
    expect(h.endStroke(marked(1))).toBe(false);
    h.beginStroke(marked(1), 1);
    h.beginStroke(marked(2), 1);
    h.endStroke(marked(3));
    expect(h.inStroke).toBe(false);
    expect(h.undo(marked(3), 1)!.layout.floor[0]).toBe('2');
    expect(h.undo(marked(2), 1)!.layout.floor[0]).toBe('1');
  });

  it('forgets an open stroke when the history is cleared', () => {
    const h = new History();
    h.beginStroke(marked(1), 1);
    h.clear();
    expect(h.inStroke).toBe(false);
    expect(h.endStroke(marked(2))).toBe(false);
    expect(h.canUndo()).toBe(false);
  });
});
