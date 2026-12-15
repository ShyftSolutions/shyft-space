// Contact shadows baked into copies of the first-person floor cells, and the per-Raycaster baker that makes them lazily.
import { describe, expect, it } from 'vitest';
import { builtInCatalog } from '../../shared/catalog';
import { compileWorld, type World } from '../../shared/world';
import { TEX, type Texture } from '../../src/art';
import { CONTACT_DARK, FloorBaker, shadeFloorCells } from '../../src/floor-bake';
import { emptyLayout, withObject } from './fixtures/layouts';

const GREY = 0xff808080, RUG = 0xff3050c0;
const solid = (c: number): Texture => ({ w: TEX, h: TEX, data: new Uint32Array(TEX * TEX).fill(c) });
const worldWith = (...objs: { kind: string; x: number; y: number; rot?: 0 | 1 | 2 | 3 }[]): World =>
  compileWorld(objs.reduce((l, o, i) => withObject(l, { id: `o${i}`, rot: 0, ...o }), emptyLayout()), builtInCatalog());
const cellsFor = (w: World, c = GREY) => Array.from({ length: w.w * w.h }, () => solid(c));
const red = (c: number) => c & 255;
const darkest = (t: Texture) => Math.min(...Array.from(t.data, red));

describe('shadeFloorCells', () => {
  for (const kind of ['chair', 'sofa', 'table', 'desk', 'desk-small']) {
    it(`a ${kind} darkens the floor under its legs or base, at most ${CONTACT_DARK * 100}%`, () => {
      const w = worldWith({ kind, x: 5, y: 5 });
      const cells = cellsFor(w);
      const out = shadeFloorCells(w, cells, w.w);
      const t = out[5 * w.w + 5];
      expect(t).not.toBe(cells[5 * w.w + 5]);
      expect(darkest(t)).toBe(Math.round(0x80 * (1 - CONTACT_DARK)));
      expect(Array.from(t.data).some((c) => c === GREY)).toBe(true); // not the whole tile for legs; a soft edge
    });
  }

  it('leaves tiles with nothing on them as the same Texture objects and never mutates the input', () => {
    const w = worldWith({ kind: 'chair', x: 5, y: 5 });
    const cells = cellsFor(w);
    const before = cells.map((c) => c.data.slice());
    const out = shadeFloorCells(w, cells, w.w);
    expect(out[1 * w.w + 1]).toBe(cells[1 * w.w + 1]);
    cells.forEach((c, i) => expect(c.data).toEqual(before[i]));
  });

  it('gives a plant no shadow', () => {
    const w = worldWith({ kind: 'plant', x: 5, y: 5 });
    const cells = cellsFor(w);
    const out = shadeFloorCells(w, cells, w.w);
    out.forEach((c, i) => expect(c).toBe(cells[i]));
  });

  it('a chair on a rug darkens the rug colours (shading goes last)', () => {
    const w = worldWith({ kind: 'chair', x: 5, y: 5 });
    const cells = cellsFor(w);
    cells[5 * w.w + 5] = solid(RUG); // the floor art is already in the cell
    const t = shadeFloorCells(w, cells, w.w)[5 * w.w + 5];
    const f = 1 - CONTACT_DARK;
    const dark = (0xff000000 | (Math.round(0x30 * f) << 16) | (Math.round(0x50 * f) << 8) | Math.round(0xc0 * f)) >>> 0;
    expect(Array.from(t.data)).toContain(dark);
    expect(Array.from(t.data)).toContain(RUG);
  });
});

describe('FloorBaker', () => {
  it('bakes once per invalidate, lazily', () => {
    const w = worldWith({ kind: 'chair', x: 5, y: 5 });
    const b = new FloorBaker();
    b.invalidate(w, cellsFor(w), cellsFor(w));
    b.invalidate(w, cellsFor(w), cellsFor(w));
    expect(b.count).toBe(0);
    b.get();
    expect(b.count).toBe(1);
    b.get();
    expect(b.count).toBe(1);
  });

  it('bakes again for the same world with new cells (a season repaint) and uses the new pictures', () => {
    const w = worldWith({ kind: 'chair', x: 5, y: 5 });
    const b = new FloorBaker();
    b.invalidate(w, cellsFor(w), cellsFor(w));
    b.get();
    const fresh = cellsFor(w, RUG);
    b.invalidate(w, fresh, cellsFor(w));
    const got = b.get();
    expect(b.count).toBe(2);
    expect(got.floor[1 * w.w + 1]).toBe(fresh[1 * w.w + 1]);
    expect(Array.from(got.floor[5 * w.w + 5].data)).toContain(RUG);
  });

  it('when disabled, never bakes and hands back the input cells', () => {
    const w = worldWith({ kind: 'chair', x: 5, y: 5 });
    const b = new FloorBaker({ enabled: false });
    const floor = cellsFor(w), ceil = cellsFor(w);
    b.invalidate(w, floor, ceil);
    const got = b.get();
    expect(b.count).toBe(0);
    got.floor.forEach((c, i) => expect(c).toBe(floor[i]));
    got.ceil.forEach((c, i) => expect(c).toBe(ceil[i]));
  });
});
