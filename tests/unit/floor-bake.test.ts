// Contact shadows baked into copies of the first-person floor cells, and the per-Raycaster baker that makes them lazily.
import { describe, expect, it } from 'vitest';
import { builtInCatalog } from '../../shared/catalog';
import { compileWorld, type World } from '../../shared/world';
import { TEX, type Texture } from '../../src/art';
import { CONTACT_DARK, FloorBaker, lightCeilCells, shadeFloorCells } from '../../src/floor-bake';
import { roomLightAt, type LightMap } from '../../src/light-bake';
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

describe('room light in the cells', () => {
  const flat = (w: World, v: number): LightMap => ({ w: w.w, h: w.h, corners: new Float32Array((w.w + 1) * (w.h + 1)).fill(v) });
  const mid = 16 * TEX + 16;

  it('light 1 away from walls gives the same pixels as no light at all', () => {
    const w = worldWith({ kind: 'chair', x: 5, y: 5 });
    const cells = cellsFor(w);
    const before = shadeFloorCells(w, cells, w.w), after = shadeFloorCells(w, cells, w.w, flat(w, 1));
    expect(after[5 * w.w + 5].data).toEqual(before[5 * w.w + 5].data);
    expect(after[5 * w.w + 9]).toBe(cells[5 * w.w + 9]);
  });

  it('stops at white under a lamp, and never brightens the ceiling', () => {
    const w = worldWith();
    const cells = cellsFor(w, 0xffffffff), light = flat(w, 1.08);
    const t = shadeFloorCells(w, cells, w.w, light)[5 * w.w + 5];
    expect(t).not.toBe(cells[5 * w.w + 5]);
    expect(Array.from(t.data).every((c) => c === 0xffffffff)).toBe(true);
    const ceil = cellsFor(w);
    expect(lightCeilCells(w, ceil, light, w.w)[5 * w.w + 5]).toBe(ceil[5 * w.w + 5]);
    expect(red(lightCeilCells(w, ceil, flat(w, 0.9), w.w)[5 * w.w + 5].data[0])).toBe(Math.round(0x80 * 0.9));
  });

  it('mixes the light between tile corners, so two tiles meet without a step', () => {
    const w = worldWith();
    const light = flat(w, 1);
    for (let y = 0; y <= w.h; y++) for (let x = 0; x <= w.w; x++) light.corners[y * (w.w + 1) + x] = x < 6 ? 0.8 : 1;
    const out = shadeFloorCells(w, cellsFor(w), w.w, light);
    const row = [...out[5 * w.w + 5].data.slice(0, TEX), ...out[5 * w.w + 6].data.slice(0, TEX)].map(red);
    expect(row[0]).toBeLessThan(row[TEX - 1]);
    for (let i = 1; i < row.length; i++) expect(Math.abs(row[i] - row[i - 1])).toBeLessThanOrEqual(1);
  });

  it('a chair on a rug under a lamp: rug colour times light times shadow', () => {
    const w = worldWith({ kind: 'chair', x: 5, y: 5 });
    const cells = cellsFor(w, RUG);
    const t = shadeFloorCells(w, cells, w.w, flat(w, 1.05))[5 * w.w + 5];
    expect(Array.from(t.data, red)).toContain(Math.round(0xc0 * 1.05 * (1 - CONTACT_DARK)));
    expect(Array.from(t.data, red)).toContain(Math.round(0xc0 * 1.05));
    expect(cells[5 * w.w + 5].data[mid]).toBe(RUG);
  });

  it('darkens the floor along a wall but not the ceiling', () => {
    const w = worldWith();
    const cells = cellsFor(w), light = flat(w, 1);
    expect(red(shadeFloorCells(w, cells, w.w, light)[1 * w.w + 5].data[5])).toBe(Math.round(0x80 * 0.72));
    expect(lightCeilCells(w, cells, light, w.w)[1 * w.w + 5]).toBe(cells[1 * w.w + 5]);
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
    // A tile away from walls and furniture: the new picture's colour times the light there, nothing of the old one.
    const t = got.floor[6 * w.w + 9], f = roomLightAt(got.light!, 9 + 16.5 / TEX, 6 + 16.5 / TEX);
    expect(red(t.data[16 * TEX + 16])).toBe(Math.min(255, Math.round(0xc0 * f)));
    expect(fresh[6 * w.w + 9].data[0]).toBe(RUG);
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
