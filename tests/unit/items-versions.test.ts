import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { catalogFromDefinition, currentCatalog } from '../../shared/catalog';
import { pinMisfits } from '../../shared/items-edit';
import { itemDef, part, withItems } from './fixtures/items';
import { emptyLayout, withObject, withRoom, withWall } from './fixtures/layouts';
import { checkLayout } from '../../shared/layout-check';
import type { Layout } from '../../shared/layout';
import type { ItemDefinition } from '../../shared/items';

const make = (def: ItemDefinition, version: number) => catalogFromDefinition(def, { id: 'item:shelf', by: 'T', version });
const shelf1 = itemDef('floor', { name: 'Shelf', group: 'shelves', footprint: [1, 1], parts: [part({ w: 1, d: 1, h: 0.9 })] });
const shelf2 = itemDef('floor', { name: 'Shelf', group: 'shelves', footprint: [2, 1], parts: [part({ w: 2, d: 1, h: 0.9 })] });

let restore: () => void;
beforeEach(() => { restore = withItems([{ id: 'shelf', def: shelf2, version: 2 }]); });
afterEach(() => restore());

const three = () => {
  let l = emptyLayout();
  l = withObject(l, { id: 'a', kind: 'item:shelf', x: 3, y: 3, rot: 0 }); // room to grow
  l = withObject(l, { id: 'b', kind: 'item:shelf', x: 6, y: 6, rot: 0 }); // room to grow
  l = withWall(l, 11, 8, '#');
  l = withObject(l, { id: 'c', kind: 'item:shelf', x: 10, y: 8, rot: 0 }); // the wall is right beside it
  return l;
};

describe('pinMisfits', () => {
  it('pins only the copies that cannot take a wider footprint, to the old version', () => {
    const r = pinMisfits(three(), 'item:shelf', make(shelf1, 1), make(shelf2, 2), currentCatalog());
    expect(r.pinned).toBe(1);
    expect(r.layout.objects.find((o) => o.id === 'c')?.v).toBe(1);
    expect(r.layout.objects.find((o) => o.id === 'a')?.v).toBeUndefined();
    expect(r.layout.objects.find((o) => o.id === 'b')?.v).toBeUndefined();
  });

  it('pins nothing when footprint and kind are unchanged', () => {
    const recolored = { ...shelf1, parts: [part({ w: 1, d: 1, h: 0.5, color: '#ff0000' })] };
    const l = three();
    const r = pinMisfits(l, 'item:shelf', make(shelf1, 1), make(recolored, 2), currentCatalog());
    expect(r.pinned).toBe(0);
    expect(r.layout).toBe(l);
  });

  it('pins twice no more than once', () => {
    const once = pinMisfits(three(), 'item:shelf', make(shelf1, 1), make(shelf2, 2), currentCatalog());
    const twice = pinMisfits(once.layout, 'item:shelf', make(shelf1, 1), make(shelf2, 2), currentCatalog());
    expect(twice.pinned).toBe(0);
  });

  it('pins copies that would overlap their neighbours', () => {
    let l = withObject(emptyLayout(), { id: 'a', kind: 'item:shelf', x: 3, y: 3, rot: 0 });
    l = withObject(l, { id: 'n', kind: 'chair', x: 4, y: 3, rot: 0 });
    const r = pinMisfits(l, 'item:shelf', make(shelf1, 1), make(shelf2, 2), currentCatalog());
    expect(r.pinned).toBe(1);
  });

  it('pins every copy when the kind changes', () => {
    const wallDef = itemDef('wall', { name: 'Shelf' });
    const r = pinMisfits(three(), 'item:shelf', make(shelf1, 1), make(wallDef, 2), currentCatalog());
    expect(r.pinned).toBe(3);
  });

  it('pins a desk item that no longer fits on its desk', () => {
    const lamp1 = itemDef('deskitem', { name: 'Lamp', footprint: [0.5, 0.5], parts: [part({ w: 0.25, d: 0.25, h: 0.2 })] });
    const lamp2 = itemDef('deskitem', { name: 'Lamp', footprint: [1, 1], parts: [part({ w: 1, d: 1, h: 0.2 })] });
    let l = withObject(emptyLayout(), { id: 'd', kind: 'desk', x: 4, y: 4, rot: 0 });
    l = withObject(l, { id: 'l1', kind: 'item:lamp', x: 0, y: 0, rot: 0, on: 'd', at: [0.5, 0] });
    l = withObject(l, { id: 'l2', kind: 'item:lamp', x: 0, y: 0, rot: 0, on: 'd', at: [2, 0] });
    const mk = (d: ItemDefinition, v: number) => catalogFromDefinition(d, { id: 'item:lamp', by: 'T', version: v });
    restore();
    restore = withItems([{ id: 'lamp', def: lamp2, version: 2 }]);
    const r = pinMisfits(l, 'item:lamp', mk(lamp1, 1), mk(lamp2, 2), currentCatalog());
    expect(r.pinned).toBe(0); // 3×1 desk: a 1×1 lamp at x 0.5 and at x 2 both fit inside it
    const l3 = withObject(l, { id: 'l3', kind: 'item:lamp', x: 0, y: 0, rot: 0, on: 'd', at: [2.5, 0.5] });
    expect(pinMisfits(l3, 'item:lamp', mk(lamp1, 1), mk(lamp2, 2), currentCatalog()).layout.objects.find((o) => o.id === 'l3')?.v).toBe(1);
  });
});

describe('pinMisfits when a desk stops being a desk', () => {
  it('pins a copy that has desk items on it, and only that one', () => {
    const desk1 = itemDef('floor', { name: 'Shelf', group: 'desks', footprint: [1, 1], parts: [part({ w: 1, d: 1, h: 0.4 })] });
    const desk2 = { ...desk1, group: 'shelves' as const };
    let l = withObject(emptyLayout(), { id: 'a', kind: 'item:shelf', x: 3, y: 3, rot: 0 });
    l = withObject(l, { id: 'b', kind: 'item:shelf', x: 6, y: 6, rot: 0 });
    l = withObject(l, { id: 'lamp', kind: 'item:lamp', x: 0, y: 0, rot: 0, on: 'a', at: [0.2, 0.2] });
    const r = pinMisfits(l, 'item:shelf', make(desk1, 1), make(desk2, 2), currentCatalog());
    expect(r.pinned).toBe(1);
    expect(r.layout.objects.find((o) => o.id === 'a')?.v).toBe(1);
    expect(r.layout.objects.find((o) => o.id === 'b')?.v).toBeUndefined();
  });
});

describe('pinMisfits and the ways through the office', () => {
  const mat = itemDef('floor', { name: 'Mat', footprint: [1, 1], blocks: false });
  const solid = { ...mat, blocks: true };
  const wide = { ...solid, footprint: [2, 1] as [number, number], parts: [part({ w: 2, d: 1 })] };
  const now = (d: ItemDefinition, version = 2) => { restore(); restore = withItems([{ id: 'shelf', def: d, version }]); };
  const at = (l: Layout, id: string, x: number, y: number) => withObject(l, { id, kind: 'item:shelf', x, y, rot: 0 });
  const pinsOf = (l: Layout) => Object.fromEntries(l.objects.filter((o) => o.v !== undefined).map((o) => [o.id, o.v]));
  /** 16×12 with a wall across at x 5, and doors in it at the given rows; the room `west` lies behind it. The spawn is (8, 6). */
  const walled = (...doors: number[]) => {
    let l = withRoom(emptyLayout(), { id: 'west', name: 'West', rects: [[1, 1, 4, 10]] });
    for (let y = 1; y < 11; y++) if (!doors.includes(y)) l = withWall(l, 5, y, '#');
    return l;
  };
  // The catalog still holds the version before the edit while the copies are looked at, as on the server.
  const edit = (l: Layout, from: ItemDefinition, to: ItemDefinition) => { now(from, 1); return pinMisfits(l, 'item:shelf', make(from, 1), make(to, 2), currentCatalog()); };

  it('pins the copy on the spawn point when the item starts to block walking, and no other', () => {
    const r = edit(at(at(emptyLayout(), 'spawn', 8, 6), 'free', 3, 3), mat, solid);
    expect(r.pinned).toBe(1);
    expect(pinsOf(r.layout)).toEqual({ spawn: 1 });
  });

  it('pins the copy in the only door of a room, made solid or grown into it, and no other', () => {
    const made = edit(at(at(walled(4), 'door', 5, 4), 'free', 10, 3), mat, solid);
    expect([made.pinned, pinsOf(made.layout)]).toEqual([1, { door: 1 }]);
    const grown = edit(withObject(at(walled(4), 'free', 10, 3), { id: 'beside', kind: 'item:shelf', x: 6, y: 3, rot: 1 }), solid, wide);
    expect([grown.pinned, pinsOf(grown.layout)]).toEqual([1, { beside: 1 }]);
  });

  it('pins one of two copies that only close a room together', () => {
    const r = edit(at(at(walled(4, 8), 'a', 5, 4), 'b', 5, 8), mat, solid);
    expect(r.pinned).toBe(1);
    expect(pinsOf(r.layout)).toEqual({ b: 1 });
  });

  it('pins nothing for a problem the office already had', () => {
    const shut = at(walled(), 'free', 10, 3); // no door at all
    expect(edit(shut, mat, solid).pinned).toBe(0);
    const onSpawn = at(emptyLayout(), 'spawn', 8, 6);
    expect(edit(onSpawn, solid, wide).pinned).toBe(0);
  });

  it('lets a copy that covers the spawn point shrink off it, also when a room was shut all along', () => {
    expect(edit(at(walled(), 'spawn', 7, 6), wide, solid).pinned).toBe(0);
  });

  it('lets a copy stop blocking where it shut a room', () => {
    expect(edit(at(walled(4), 'door', 5, 4), solid, mat).pinned).toBe(0);
  });

  it('never leaves two copies on one tile when a copy that had made room is pinned after all', () => {
    // Made deep instead of wide, `a` frees (6, 4) and `b` would take it. But `a` then shuts both doors, so it stays wide.
    const deep = { ...solid, footprint: [1, 2] as [number, number], parts: [part({ w: 1, d: 2 })] };
    let l = emptyLayout();
    for (let y = 1; y < 11; y++) if (y !== 4 && y !== 5) l = withWall(l, 5, y, '#');
    l = withRoom(l, { id: 'west', name: 'West', rects: [[1, 1, 4, 10]] });
    l = at(at(l, 'a', 5, 4), 'b', 6, 3);
    const r = edit(l, wide, deep);
    now(deep);
    const shown = { ...r.layout, objects: r.layout.objects.map((o) => (o.v === undefined ? o : { ...o, kind: 'item:old', v: undefined })) };
    const catalog = new Map(currentCatalog()).set('item:old', make(wide, 1));
    expect(checkLayout(shown, catalog)).toEqual([]);
    expect(pinsOf(r.layout)).toEqual({ a: 1, b: 1 });
  });

  it('settles hundreds of copies quickly', () => {
    let l = emptyLayout(100, 100);
    for (let y = 2; y < 98; y += 2) for (let x = 2; x < 98; x += 8) if (x !== 50 || y !== 50) l = at(l, `c${x}-${y}`, x, y);
    l = at(l, 'spawn', 50, 50);
    const t0 = performance.now();
    const r = edit(l, mat, solid);
    expect(pinsOf(r.layout)).toEqual({ spawn: 1 });
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});
