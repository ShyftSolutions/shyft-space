import { describe, expect, it } from 'vitest';
import { builtInCatalog } from '../../shared/catalog';
import { cloneLayout } from '../../shared/layout';
import { History } from '../../src/builder/history';
import { NOTHING_TO_PUBLISH, nothingToPublish, sameLayout, tilesChanged } from '../../src/builder/same';
import { paintFloor, paintFloorKey, paintRegion, paintWall, paintWallKey } from '../../src/builder/tools';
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
    h.beginStroke(before, 1);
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
    h.push(l, 1);
    const back = h.undo(paintFloor(l, [[2, 2]], ','), 1)!.layout;
    expect(h.canRedo()).toBe(true);
    expect(stroke(h, back, paintFloor(back, [[3, 3]], '.'))).toBe(false);
    expect(h.canRedo()).toBe(true);
    expect(h.redo(back, 1)).not.toBeNull();
  });

  it('still makes one step when at least one tile changes', () => {
    const l = tinyLayout();
    const h = new History();
    expect(stroke(h, l, paintFloor(l, [[3, 3], [4, 3], [5, 3]], ','))).toBe(true);
    expect(h.undo(paintFloor(l, [[3, 3], [4, 3], [5, 3]], ','), 1)!.layout.floor).toBe(l.floor);
    expect(h.canUndo()).toBe(false);
  });
});

describe('publishing with nothing changed', () => {
  const office = (rev: number, layout = withObject(withObject(emptyLayout(), { id: 'desk-a', kind: 'desk', x: 4, y: 4, rot: 0 }), { id: 'desk-b', kind: 'desk', x: 6, y: 6, rot: 0 })) => ({ rev, layout });

  it('says so in the words the panel shows', () => {
    expect(NOTHING_TO_PUBLISH).toBe('Nothing to publish: your draft is the same as the office.');
  });

  it('is nothing for a copy of the office that is still at the version it was based on', () => {
    const o = office(7);
    expect(nothingToPublish(o, 7, cloneLayout(o.layout), false)).toBe(true);
  });

  it('is something once a tile differs, and nothing again after the edit is undone', () => {
    const o = office(7);
    const edited = paintFloor(o.layout, [[3, 3]], ',');
    expect(nothingToPublish(o, 7, edited, false)).toBe(false);
    const h = new History();
    h.push(o.layout, 7);
    expect(nothingToPublish(o, 7, h.undo(edited, 7)!.layout, false)).toBe(true);
  });

  it('works as before when the office has moved on, when it is not loaded, or when a merge is open', () => {
    const o = office(8);
    expect(nothingToPublish(o, 7, cloneLayout(o.layout), false)).toBe(false);
    expect(nothingToPublish(null, 7, o.layout, false)).toBe(false);
    expect(nothingToPublish(office(7), 7, o.layout, true)).toBe(false);
  });

  it('counts objects in another order as a change, because floor art is drawn in list order', () => {
    const o = office(3);
    const draft = cloneLayout(o.layout);
    draft.objects.reverse();
    expect(sameLayout(o.layout, draft)).toBe(false);
    expect(nothingToPublish(o, 3, draft, false)).toBe(false);
  });

  it('ignores order and fields that mean the same', () => {
    const o = office(3, withPaint(withPaint(withObject(withObject(emptyLayout(), { id: 'a', kind: 'desk', x: 4, y: 4, rot: 0 }), { id: 'b', kind: 'desk', x: 6, y: 6, rot: 0 }), [[2, 2]], 'grass', 'floor'), [[3, 3]], 'sand', 'floor'));
    const draft = cloneLayout(o.layout);
    draft.paints = [...draft.paints!].reverse();
    draft.floorPaint = [...draft.floorPaint!].map((ch) => (ch === ' ' ? ch : ch === '!' ? '"' : '!')).join('');
    draft.theme = 'warm-studio';
    draft.seasonal = false;
    draft.daylight = false;
    expect(nothingToPublish(o, 3, draft, false)).toBe(true);
  });
});

describe('tilesChanged', () => {
  const ok = <T extends { ok: boolean }>(r: T): T & { ok: true } => {
    expect(r.ok).toBe(true);
    return r as T & { ok: true };
  };

  it('counts painting a finish over a painted floor tile as a change when the old finish is then used nowhere', () => {
    const a = ok(paintFloorKey(tinyLayout(), [[2, 2]], 'grass')).layout;
    const b = ok(paintFloorKey(a, [[2, 2]], 'carpet.office')).layout;
    expect(b.floorPaint).toBe(a.floorPaint);
    expect(b.paints).not.toEqual(a.paints);
    expect(tilesChanged(a, b)).toBe(true);
  });

  it('counts painting a finish over a painted wall tile as a change when the old finish is then used nowhere', () => {
    const a = ok(paintWallKey(tinyLayout(), [[2, 2]], 'grass', cat)).layout;
    const b = ok(paintWallKey(a, [[2, 2]], 'carpet.office', cat)).layout;
    expect(b.wallPaint).toBe(a.wallPaint);
    expect(b.paints).not.toEqual(a.paints);
    expect(tilesChanged(a, b)).toBe(true);
  });

  it('is no change when the same finish is painted again, or for a copy', () => {
    const f = ok(paintFloorKey(tinyLayout(), [[2, 2]], 'grass')).layout;
    expect(tilesChanged(f, ok(paintFloorKey(f, [[2, 2]], 'grass')).layout)).toBe(false);
    const w = ok(paintWallKey(tinyLayout(), [[2, 2]], 'grass', cat)).layout;
    expect(tilesChanged(w, ok(paintWallKey(w, [[2, 2]], 'grass', cat)).layout)).toBe(false);
    expect(tilesChanged(f, cloneLayout(f))).toBe(false);
  });
});
