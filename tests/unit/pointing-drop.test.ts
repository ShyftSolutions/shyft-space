import { describe, expect, it } from 'vitest';
import { autoScrollStep, dragScrollStep, dropTargetAt, type DropLayout } from '../../src/pointing/drop';

const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
const board = rect(0, 0, 900, 600);
const floating: DropLayout = {
  board,
  columns: [
    { id: 'c1', box: rect(0, 0, 200, 600) },
    { id: 'c2', box: rect(220, 0, 420, 600) },
    { id: 'c3', box: rect(440, 0, 640, 600) },
  ],
  queue: rect(700, 40, 900, 400),
};
// The queue panel beside the columns (people | columns | queue), outside the scrolling area, as built.
const three: DropLayout = { ...floating, queue: rect(910, 40, 1200, 400) };

describe('dropTargetAt', () => {
  it('left of the first column\'s middle third is gap 0', () => {
    expect(dropTargetAt(10, 100, three)).toEqual({ gap: 0 });
    expect(dropTargetAt(66, 100, three)).toEqual({ gap: 0 });
  });

  it('the middle third of a column is that column', () => {
    expect(dropTargetAt(100, 100, three)).toEqual({ column: 'c1' });
    expect(dropTargetAt(320, 300, three)).toEqual({ column: 'c2' });
    expect(dropTargetAt(540, 500, three)).toEqual({ column: 'c3' });
  });

  it('between two columns (their outer thirds and the space between) is the gap that joins them', () => {
    expect(dropTargetAt(190, 100, three)).toEqual({ gap: 1 });
    expect(dropTargetAt(210, 100, three)).toEqual({ gap: 1 });
    expect(dropTargetAt(230, 100, three)).toEqual({ gap: 1 });
    expect(dropTargetAt(410, 100, three)).toEqual({ gap: 2 });
    expect(dropTargetAt(430, 100, three)).toEqual({ gap: 2 });
  });

  it('right of the last column\'s middle third is gap n', () => {
    expect(dropTargetAt(620, 100, three)).toEqual({ gap: 3 });
    expect(dropTargetAt(680, 100, three)).toEqual({ gap: 3 });
  });

  it('no columns: gap 0 anywhere on the board', () => {
    expect(dropTargetAt(300, 300, { board, columns: [], queue: null })).toEqual({ gap: 0 });
  });

  it('over the queue is the queue, even where it floats over the board', () => {
    expect(dropTargetAt(800, 100, floating)).toEqual({ queue: true });
    expect(dropTargetAt(800, 450, floating)).toEqual({ gap: 3 }); // below the floating panel
  });

  it('over a queue panel beside the columns (outside the board box) is the queue', () => {
    expect(dropTargetAt(1000, 100, three)).toEqual({ queue: true });
    expect(dropTargetAt(1000, 450, three)).toBeNull(); // below the panel, still outside the columns
  });

  it('outside the board is null', () => {
    expect(dropTargetAt(-5, 100, three)).toBeNull();
    expect(dropTargetAt(450, 601, three)).toBeNull();
    expect(dropTargetAt(901, 100, three)).toBeNull();
    expect(dropTargetAt(450, -1, three)).toBeNull();
  });
});

describe('autoScrollStep', () => {
  const box = { left: 0, right: 1000 };
  it('is 0 away from both edges, and at exactly 48 px', () => {
    expect(autoScrollStep(500, box)).toBe(0);
    expect(autoScrollStep(48, box)).toBe(0);
    expect(autoScrollStep(952, box)).toBe(0);
  });
  it('scrolls left near the left edge and right near the right edge, faster the closer', () => {
    expect(autoScrollStep(40, box)).toBeLessThan(0);
    expect(autoScrollStep(960, box)).toBeGreaterThan(0);
    expect(autoScrollStep(5, box)).toBeLessThan(autoScrollStep(40, box));
    expect(autoScrollStep(995, box)).toBeGreaterThan(autoScrollStep(960, box));
  });
  it('keeps going at full speed past an edge', () => {
    expect(autoScrollStep(-30, box)).toBe(autoScrollStep(0, box));
    expect(autoScrollStep(1200, box)).toBe(autoScrollStep(1000, box));
  });
});

describe('dragScrollStep', () => {
  const area = { left: 100, top: 50, right: 900, bottom: 650 };
  it('scrolls only while the pointer is inside the columns area, at its edges', () => {
    expect(dragScrollStep(890, 300, area)).toBeGreaterThan(0);
    expect(dragScrollStep(110, 300, area)).toBeLessThan(0);
    expect(dragScrollStep(500, 300, area)).toBe(0);
  });
  it('does not scroll over the queue (right of the area) or the people list (left of it)', () => {
    expect(dragScrollStep(1000, 300, area)).toBe(0);
    expect(dragScrollStep(40, 300, area)).toBe(0);
  });
  it('does not scroll above or below the area', () => {
    expect(dragScrollStep(890, 20, area)).toBe(0);
    expect(dragScrollStep(890, 700, area)).toBe(0);
  });
});
