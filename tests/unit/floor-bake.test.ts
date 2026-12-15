// Contact shadows baked into copies of the first-person floor cells, and the per-Raycaster baker that makes them lazily.
import { describe, expect, it } from 'vitest';
import { builtInCatalog } from '../../shared/catalog';
import { compileWorld, type World } from '../../shared/world';
import { TEX, type Texture } from '../../src/art';
import { CONTACT_DARK, FloorBaker, lightCeilCells, shadeFloorCells, type BakedCells } from '../../src/floor-bake';
import { roomLightAt, type LightMap } from '../../src/light-bake';
import type { Layout } from '../../shared/layout';
import { emptyLayout, withObject, withWall } from './fixtures/layouts';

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

describe('FloorBaker keeps its last bake', () => {
  const W = 30, H = 20;
  // A fixed pool of pictures, like the cached ones the renderer hands over: a rebuild gives a new array of the same objects.
  const pool = (n: number, c: number) => Array.from({ length: n }, (_, i) => solid(c + (i % 7)));
  const compile = (l: Layout) => compileWorld(l, builtInCatalog());
  const base = () => emptyLayout(W, H);
  const chairAt = (l: Layout, x: number, y: number) => withObject(l, { id: 'c1', kind: 'chair', x, y, rot: 0 });
  const sameTexels = (a: Texture, b: Texture) => a.w === b.w && a.h === b.h && a.data.length === b.data.length && a.data.every((v, i) => v === b.data[i]);
  const fresh = (w: World, floor: Texture[], ceil: Texture[]) => {
    const b = new FloorBaker();
    b.invalidate(w, floor, ceil);
    return b.get();
  };
  /** Every baked tile and the light equal those of a baker that never saw anything before. */
  const expectLikeFresh = (got: BakedCells, w: World, floor: Texture[], ceil: Texture[]) => {
    const want = fresh(w, floor, ceil);
    const badFloor = got.floor.findIndex((t, i) => !sameTexels(t, want.floor[i]));
    const badCeil = got.ceil.findIndex((t, i) => !sameTexels(t, want.ceil[i]));
    expect({ badFloor, badCeil, size: got.floor.length }).toEqual({ badFloor: -1, badCeil: -1, size: want.floor.length });
    expect(got.light!.corners).toEqual(want.light!.corners);
  };
  const step = (b: FloorBaker, w: World, floor: Texture[], ceil: Texture[]) => {
    b.invalidate(w, floor.slice(), ceil.slice());
    return b.get();
  };

  it('after one chair moves, tiles away from the old and new place are the very same Texture objects', () => {
    const w1 = compile(chairAt(base(), 5, 5)), w2 = compile(chairAt(base(), 20, 12));
    const floor = pool(W * H, 0xff404040), ceil = pool(W * H, 0xff909090);
    const b = new FloorBaker();
    const one = step(b, w1, floor, ceil);
    const two = step(b, w2, floor, ceil);
    expect(b.count).toBe(2);
    expect(two.light).toBe(one.light);
    let same = 0;
    for (let ty = 0; ty < H; ty++) {
      for (let tx = 0; tx < W; tx++) {
        const near = (cx: number, cy: number) => Math.abs(tx - cx) <= 2 && Math.abs(ty - cy) <= 2;
        const i = ty * W + tx;
        expect(two.ceil[i]).toBe(one.ceil[i]);
        if (near(5, 5) || near(20, 12)) continue;
        expect(two.floor[i]).toBe(one.floor[i]);
        same++;
      }
    }
    expect(same).toBeGreaterThanOrEqual(W * H - 50);
    expect(b.rebaked).toBeLessThanOrEqual(20); // the two chairs' tiles, nothing else
    expectLikeFresh(two, w2, floor, ceil);
  });

  it('never writes a tile it reuses, nor the input cells', () => {
    const floor = pool(W * H, 0xff404040), ceil = pool(W * H, 0xff909090);
    const inputs = [...floor, ...ceil].map((t) => t.data.slice());
    const b = new FloorBaker();
    const one = step(b, compile(chairAt(base(), 5, 5)), floor, ceil);
    const snap = [...one.floor, ...one.ceil].map((t) => t.data.slice());
    step(b, compile(chairAt(base(), 20, 12)), floor, ceil);
    [...one.floor, ...one.ceil].forEach((t, i) => expect(t.data).toEqual(snap[i]));
    [...floor, ...ceil].forEach((t, i) => expect(t.data).toEqual(inputs[i]));
  });

  const edits: [string, (l: Layout) => Layout][] = [
    ['a wall added', (l) => withWall(l, 14, 9, '#')],
    ['a wall removed', (l) => withWall(l, 14, 0, ' ')],
    ['a window made', (l) => withWall(l, 10, 0, 'G')],
    ['a window changed to a wall', (l) => withWall(l, 3, 0, '#')],
    ['a chair removed', (l) => ({ ...l, objects: [] })],
  ];
  for (const [name, edit] of edits) {
    it(`gives the pixels of a bake from scratch after ${name}`, () => {
      const start = withWall(chairAt(base(), 8, 8), 3, 0, 'G');
      const floor = pool(W * H, 0xff404040), ceil = pool(W * H, 0xff909090);
      const b = new FloorBaker();
      step(b, compile(start), floor, ceil);
      const w2 = compile(edit(start));
      expectLikeFresh(step(b, w2, floor, ceil), w2, floor, ceil);
    });
  }

  it('reuses what is far from an added wall and still equals a bake from scratch', () => {
    const BW = 70, BH = 40; // a bigger office: the light is normalised over the whole floor, which a small one feels more
    const start = chairAt(emptyLayout(BW, BH), 8, 8);
    const floor = pool(BW * BH, 0xff404040), ceil = pool(BW * BH, 0xff909090);
    const b = new FloorBaker();
    const one = step(b, compile(start), floor, ceil);
    const w2 = compile(withWall(start, 66, 3, '#'));
    const two = step(b, w2, floor, ceil);
    expect(two.light).not.toBe(one.light);
    let kept = 0, shaded = 0;
    two.floor.forEach((t, i) => {
      if (one.floor[i] === floor[i]) return;
      shaded++;
      if (t === one.floor[i]) kept++;
    });
    expect(kept).toBeGreaterThan(shaded * 0.6);
    expectLikeFresh(two, w2, floor, ceil);
  });

  it('a source cell swapped for another picture is baked from the new one', () => {
    const w = compile(chairAt(base(), 8, 8));
    const floor = pool(W * H, 0xff404040), ceil = pool(W * H, 0xff909090);
    const b = new FloorBaker();
    step(b, w, floor, ceil);
    const f2 = floor.slice(), c2 = ceil.slice();
    f2[10 * W + 12] = solid(RUG);
    c2[10 * W + 12] = solid(0xffeeeeee);
    expectLikeFresh(step(b, w, f2, c2), w, f2, c2);
  });

  it('a source re-made with equal pixels is reused, one re-made with other pixels is not', () => {
    const w = compile(chairAt(base(), 8, 8));
    const floor = pool(W * H, 0xff404040), ceil = pool(W * H, 0xff909090);
    const b = new FloorBaker();
    const one = step(b, w, floor, ceil);
    // Three tiles away from the chair where both the floor and the ceiling got light to apply, so each is a copy.
    const lit: number[] = [];
    for (let idx = 0; idx < W * H && lit.length < 3; idx++) {
      const tx = idx % W, ty = Math.floor(idx / W);
      if (tx > 12 && tx < W - 2 && ty > 2 && ty < H - 2 && one.floor[idx] !== floor[idx] && one.ceil[idx] !== ceil[idx]) lit.push(idx);
    }
    expect(lit).toHaveLength(3);
    const [i, j, k] = lit;
    const remake = (t: Texture): Texture => ({ w: t.w, h: t.h, data: t.data.slice() });
    const f2 = floor.slice(), c2 = ceil.slice();
    f2[i] = remake(floor[i]);
    c2[i] = remake(ceil[i]);
    f2[j] = remake(floor[j]);
    f2[j].data[5] = RUG;
    const two = step(b, w, f2, c2);
    expect(two.floor[i]).toBe(one.floor[i]);
    expect(two.ceil[i]).toBe(one.ceil[i]);
    expect(two.floor[j]).not.toBe(one.floor[j]);
    expect(two.floor[k]).toBe(one.floor[k]);
    expect(b.rebaked).toBe(1);
    expectLikeFresh(two, w, f2, c2);
  });

  it('a tile with nothing to shade follows the new input Texture when it is re-made', () => {
    const w = compile(base());
    const floor = pool(W * H, 0xff404040), ceil = pool(W * H, 0xff909090);
    const b = new FloorBaker();
    const one = step(b, w, floor, ceil);
    const wall = 0; // the corner tile is a wall: nothing to shade
    expect(one.floor[wall]).toBe(floor[wall]);
    const f2 = floor.slice();
    f2[wall] = { w: TEX, h: TEX, data: floor[wall].data.slice() };
    expect(step(b, w, f2, ceil).floor[wall]).toBe(f2[wall]);
  });

  it('a season repaint (every cell new) bakes every tile again', () => {
    const w = compile(chairAt(base(), 8, 8));
    const b = new FloorBaker();
    step(b, w, pool(W * H, 0xff404040), pool(W * H, 0xff909090));
    const f2 = pool(W * H, 0xff2030c0), c2 = pool(W * H, 0xffa0a0a0);
    expectLikeFresh(step(b, w, f2, c2), w, f2, c2);
  });

  it('a changed map size starts over', () => {
    const b = new FloorBaker();
    step(b, compile(chairAt(base(), 8, 8)), pool(W * H, 0xff404040), pool(W * H, 0xff909090));
    const w2 = compile(chairAt(emptyLayout(24, 14), 8, 8));
    const f2 = pool(24 * 14, 0xff404040), c2 = pool(24 * 14, 0xff909090);
    const got = step(b, w2, f2, c2);
    expect(got.floor).toHaveLength(24 * 14);
    expectLikeFresh(got, w2, f2, c2);
  });

  it('a world changed in place is baked again from what it holds now', () => {
    const w = compile(chairAt(base(), 8, 8));
    const floor = pool(W * H, 0xff404040), ceil = pool(W * H, 0xff909090);
    const b = new FloorBaker();
    const one = step(b, w, floor, ceil);
    const snap = one.light!.corners.slice();
    w.grid[9] = w.grid[9].slice(0, 14) + '#' + w.grid[9].slice(15);
    const two = step(b, w, floor, ceil);
    expect(two.light).not.toBe(one.light);
    expect(one.light!.corners).toEqual(snap);
    expectLikeFresh(two, w, floor, ceil);
    w.objects.length = 0; // and its furniture, in place
    expectLikeFresh(step(b, w, floor, ceil), w, floor, ceil);
  });

  it('a seeded run of mixed edits equals a bake from scratch at every step', () => {
    let seed = 12345;
    const rnd = (n: number) => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return Math.floor((seed / 4294967296) * n);
    };
    let layout = chairAt(base(), 6, 6);
    let floor = pool(W * H, 0xff404040), ceil = pool(W * H, 0xff909090);
    const b = new FloorBaker();
    for (let n = 0; n < 40; n++) {
      const kind = rnd(7);
      if (kind === 0) layout = withWall(layout, 1 + rnd(W - 2), 1 + rnd(H - 2), '#');
      else if (kind === 1) layout = withWall(layout, 1 + rnd(W - 2), 1 + rnd(H - 2), ' ');
      else if (kind === 2) layout = withWall(layout, rnd(W), 0, rnd(2) ? 'G' : '#');
      else if (kind === 3) layout = { ...layout, objects: layout.objects.map((o) => ({ ...o, x: 1 + rnd(W - 3), y: 1 + rnd(H - 3) })) };
      else if (kind === 4) {
        floor = floor.slice();
        floor[rnd(W * H)] = rnd(2) ? solid(0xff000000 + rnd(0xffffff)) : floor[rnd(W * H)];
      } else if (kind === 5) {
        ceil = ceil.map((t) => (rnd(20) ? t : { w: t.w, h: t.h, data: t.data.slice() })); // some re-made with equal pixels
      } else layout = withObject(layout, { id: `x${n}`, kind: rnd(2) ? 'chair' : 'desk', x: 1 + rnd(W - 4), y: 1 + rnd(H - 4), rot: 0 });
      const w = compile(layout);
      expectLikeFresh(step(b, w, floor, ceil), w, floor, ceil);
    }
    expect(b.count).toBe(40);
  });

  it('first bake, laziness and count stay as they were', () => {
    const b = new FloorBaker();
    expect(b.get().floor).toEqual([]);
    const w = compile(chairAt(base(), 8, 8));
    b.invalidate(w, pool(W * H, 1), pool(W * H, 2));
    expect(b.count).toBe(0);
    b.get();
    b.get();
    expect(b.count).toBe(1);
    b.invalidate(w, pool(W * H, 1), pool(W * H, 2));
    expect(b.count).toBe(1);
    b.get();
    expect(b.count).toBe(2);
  });
});
