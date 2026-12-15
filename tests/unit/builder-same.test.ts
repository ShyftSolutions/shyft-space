import { describe, expect, it } from 'vitest';
import { builtInCatalog } from '../../shared/catalog';
import { cloneLayout } from '../../shared/layout';
import { History } from '../../src/builder/history';
import { sameLayout } from '../../src/builder/same';
import { paintFloor, paintRegion, paintWall } from '../../src/builder/tools';
import { emptyLayout, withObject, withPod, withRoom } from './fixtures/layouts';
import { tinyLayout, withPaint } from './paint-helpers';

const cat = builtInCatalog();

describe('sameLayout', () => {
  it('is true for a copy and false for any real change', () => {
    const l = withObject(emptyLayout(), { id: 'desk-a', kind: 'desk', x: 4, y: 4, rot: 0 });
    expect(sameLayout(l, cloneLayout(l))).toBe(true);
    expect(sameLayout(l, paintFloor(l, [[3, 3]], ','))).toBe(false);
    expect(sameLayout(l, { ...cloneLayout(l), spawn: { x: 2, y: 2 } })).toBe(false);
    expect(sameLayout(l, withObject(l, { id: 'desk-b', kind: 'desk', x: 6, y: 6, rot: 0 }))).toBe(false);
  });

  it('tells a painted tile from an unpainted one, whatever order the paint table is in', () => {
    const l = tinyLayout();
    const a = withPaint(withPaint(l, [[2, 2]], 'grass', 'floor'), [[3, 3]], 'sand', 'floor');
    const b = withPaint(withPaint(l, [[3, 3]], 'sand', 'floor'), [[2, 2]], 'grass', 'floor');
    expect(a.paints).not.toEqual(b.paints);
    expect(sameLayout(a, b)).toBe(true);
    expect(sameLayout(a, withPaint(l, [[2, 2]], 'grass', 'floor'))).toBe(false);
  });
});

describe('a paint stroke that changes nothing takes no undo step', () => {
  const stroke = (h: History, before: ReturnType<typeof tinyLayout>, after: ReturnType<typeof tinyLayout>) => {
    h.beginStroke(before);
    return h.endStroke(after);
  };

  it('a floor painted with the floor it already has', () => {
    const l = tinyLayout();
    const h = new History();
    expect(stroke(h, l, paintFloor(l, [[3, 3], [4, 3]], '.'))).toBe(false);
    expect(h.canUndo()).toBe(false);
  });

  it('a wall painted on a wall', () => {
    const l = tinyLayout();
    const h = new History();
    expect(stroke(h, l, paintWall(l, [[0, 0], [1, 0]], '#', cat))).toBe(false);
    expect(h.canUndo()).toBe(false);
  });

  it('a pod painted inside the same pod, even when it was saved as several rectangles', () => {
    const l = withPod(tinyLayout(), { id: 'pod-a', rects: [[3, 3, 5, 5], [3, 6, 5, 6]] });
    const r = paintRegion(l, 'pod', 'pod-a', [[4, 4]]);
    expect(r.ok).toBe(true);
    const h = new History();
    expect(stroke(h, l, (r as { layout: typeof l }).layout)).toBe(false);
    expect(h.canUndo()).toBe(false);
  });

  it('a room painted inside the same room', () => {
    const l = withRoom(tinyLayout(), { id: 'room-a', rects: [[2, 2, 6, 6]] });
    const r = paintRegion(l, 'room', 'room-a', [[3, 3]]);
    const h = new History();
    expect(stroke(h, l, (r as { layout: typeof l }).layout)).toBe(false);
    expect(h.canUndo()).toBe(false);
  });

  it('keeps what could be redone', () => {
    const l = tinyLayout();
    const h = new History();
    h.push(l);
    const back = h.undo(paintFloor(l, [[2, 2]], ','))!;
    expect(h.canRedo()).toBe(true);
    expect(stroke(h, back, paintFloor(back, [[3, 3]], '.'))).toBe(false);
    expect(h.canRedo()).toBe(true);
    expect(h.redo(back)).not.toBeNull();
  });

  it('still makes one step when at least one tile changes', () => {
    const l = tinyLayout();
    const h = new History();
    expect(stroke(h, l, paintFloor(l, [[3, 3], [4, 3], [5, 3]], ','))).toBe(true);
    expect(h.undo(paintFloor(l, [[3, 3], [4, 3], [5, 3]], ','))!.floor).toBe(l.floor);
    expect(h.canUndo()).toBe(false);
  });
});
