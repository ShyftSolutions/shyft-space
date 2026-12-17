// Who sits where: the one rule every page works out by itself (shared/seating.ts).
import { describe, expect, it } from 'vitest';
import { builtInCatalog } from '../../shared/catalog';
import { defaultLayout } from '../../shared/default-layout';
import type { PlacedObject, Rot } from '../../shared/layout';
import { SIT_AFTER_MS, restStep, seatAt, whoSits, type Rest } from '../../shared/seating';
import { compileWorld } from '../../shared/world';

const office = defaultLayout();
/** The default office's walls, with no rooms and only `objects` as furniture. */
const withThings = (objects: PlacedObject[]) => compileWorld({ ...office, rooms: [], pods: [], objects }, builtInCatalog());
/** An open spot: no walls within two tiles. */
const bare = withThings([]);
const spot = (() => {
  for (let y = 3; y < bare.h - 3; y++) {
    for (let x = 3; x < bare.w - 3; x++) {
      let ok = true;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        if (bare.block[(y + dy) * bare.w + x + dx]) ok = false;
      }
      if (ok) return { x, y };
    }
  }
  throw new Error('no open floor in the default office');
})();
const thing = (kind: string, rot: Rot = 0, dx = 0, dy = 0): PlacedObject => ({ id: `${kind}-${dx}-${dy}`, kind, x: spot.x + dx, y: spot.y + dy, rot });
const mid = { x: spot.x + 0.5, y: spot.y + 0.5 };

describe('the seat at a place', () => {
  it('is the chair whose tile you stand on, facing the way the chair faces', () => {
    const angles = [Math.PI / 2, Math.PI, -Math.PI / 2, 0];
    for (const rot of [0, 1, 2, 3] as Rot[]) {
      const w = withThings([thing('chair', rot)]);
      for (const [dx, dy] of [[0.02, 0.02], [0.5, 0.5], [0.98, 0.9]]) {
        expect(seatAt(w, spot.x + dx, spot.y + dy)).toMatchObject({ x: mid.x, y: mid.y, rot, a: angles[rot], z: 0.24 });
      }
      for (const [dx, dy] of [[-0.1, 0.5], [1.1, 0.5], [0.5, -0.1], [0.5, 1.1]]) expect(seatAt(w, spot.x + dx, spot.y + dy)).toBeNull();
    }
  });

  it('is the sofa you stopped right in front of, not one you stand behind, beside or farther from', () => {
    const w = withThings([thing('sofa', 0)]);
    expect(seatAt(w, mid.x, mid.y + 1)).toMatchObject({ x: mid.x, y: mid.y, rot: 0 });
    expect(seatAt(w, mid.x, mid.y + 0.8)).not.toBeNull();
    expect(seatAt(w, mid.x, mid.y + 1.3)).toBeNull();
    for (const [dx, dy] of [[0, -1], [1, 0], [-1, 0]]) expect(seatAt(w, mid.x + dx, mid.y + dy)).toBeNull();
  });

  it('is reached from beside or behind when a table takes up its front', () => {
    const w = withThings([thing('item:rm-office-chair', 3), thing('table', 0, 1, 0)]);
    for (const [dx, dy] of [[-1, 0], [0, -1], [0, 1]]) expect(seatAt(w, mid.x + dx, mid.y + dy)).toMatchObject({ x: mid.x, y: mid.y, a: 0 });
  });

  it('is each half of a bench on its own', () => {
    const w = withThings([thing('item:rm-bench', 0)]);
    expect(seatAt(w, mid.x, mid.y + 1)!.id).not.toBe(seatAt(w, mid.x + 1, mid.y + 1)!.id);
  });

  it('is never another kind of furniture, and nothing off the map', () => {
    const w = withThings([thing('plant'), thing('table', 0, 1, 1)]);
    expect(seatAt(w, mid.x, mid.y + 1)).toBeNull();
    expect(seatAt(w, -3, 0.5)).toBeNull();
    expect(seatAt(w, w.w + 2, 0.5)).toBeNull();
  });

  it('is never in a room you are not in', () => {
    const room = { ...office.rooms[0], id: 'nook', rects: [[spot.x, spot.y, spot.x, spot.y] as [number, number, number, number]] };
    const w = compileWorld({ ...office, objects: [thing('sofa', 0)], rooms: [room], pods: [] }, builtInCatalog());
    expect(seatAt(w, mid.x, mid.y + 1)).toBeNull();
  });

  it('finds every chair of the default office, and changes nothing about the office', () => {
    const w = compileWorld(office, builtInCatalog());
    const before = JSON.stringify([w.grid, [...w.block]]);
    const chairs = w.objects.filter((o) => o.item.id === 'chair');
    expect(chairs.length).toBeGreaterThan(12);
    for (const c of chairs) expect(seatAt(w, c.x + 0.5, c.y + 0.5)?.object).toBe(c);
    expect(JSON.stringify([w.grid, [...w.block]])).toBe(before);
  });
});

describe('sitting down', () => {
  const w = withThings([thing('chair', 2)]);
  const still = (x: number, y: number, since = 0): Rest => ({ x, y, since });

  it('waits until someone has stood still for half a second', () => {
    expect(whoSits(w, [{ id: 'a', rest: still(mid.x, mid.y) }], SIT_AFTER_MS - 1).size).toBe(0);
    expect(whoSits(w, [{ id: 'a', rest: still(mid.x, mid.y) }], SIT_AFTER_MS).get('a')).toMatchObject({ rot: 2 });
  });

  it('starts over with every step, and not for standing still', () => {
    const r = restStep(undefined, { x: 1, y: 1, moving: false }, 100);
    expect(restStep(r, { x: 1, y: 1, moving: false }, 900)).toBe(r);
    expect(restStep(r, { x: 1, y: 1, moving: true }, 900).since).toBe(900); // a key held against a wall
    expect(restStep(r, { x: 1.1, y: 1, moving: false }, 900)).toEqual({ x: 1.1, y: 1, since: 900 });
  });

  it('gives one chair to one person, the same one whatever order people are listed in', () => {
    const a = { id: 'a', rest: still(mid.x + 0.3, mid.y) }, b = { id: 'b', rest: still(mid.x + 0.1, mid.y) }, c = { id: 'c', rest: still(mid.x - 0.1, mid.y) };
    for (const list of [[a, b, c], [c, b, a]]) expect([...whoSits(w, list, 1000).keys()]).toEqual(['b']);
  });
});
