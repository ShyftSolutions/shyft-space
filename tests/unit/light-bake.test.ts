// Room light (src/light-bake.ts): lamps and windows light what they can see, softly, around an average of 1.
import { describe, expect, it } from 'vitest';
import { compileDefault } from '../../shared/map';
import type { World } from '../../shared/world';
import { TEX } from '../../src/art';
import { LIGHT_MAX, LIGHT_MIN, WARM_FADE, bakeLight, fadeColour, falloff, roomLightAt, wallShade, wallShadeTexels } from '../../src/light-bake';

/** Just the parts of a world the light reads. */
const rows = (...grid: string[]) => ({ w: grid[0].length, h: grid.length, grid }) as unknown as World;
const openTiles = (w: World) => {
  const out: [number, number][] = [];
  for (let y = 0; y < w.h; y++) for (let x = 0; x < w.w; x++) if (!'#GWBK'.includes(w.grid[y][x])) out.push([x, y]);
  return out;
};
const none = () => false;
const only = (lx: number, ly: number) => (x: number, y: number) => x === lx && y === ly;

describe('room light', () => {
  it('falls off steadily with distance', () => {
    for (let d = 0; d < 8; d += 0.25) expect(falloff(d + 0.25)).toBeLessThanOrEqual(falloff(d));
    const m = bakeLight(rows('###########', '#.........#', '###########'), only(1, 1));
    for (let x = 1; x < 9; x++) expect(roomLightAt(m, x + 1.5, 1.5)).toBeLessThanOrEqual(roomLightAt(m, x + 0.5, 1.5) + 1e-6);
    expect(roomLightAt(m, 1.5, 1.5)).toBeGreaterThan(roomLightAt(m, 6.5, 1.5));
  });

  it('is stopped by a wall', () => {
    const closed = bakeLight(rows('#########', '#...#...#', '#...#...#', '#...#...#', '#########'), only(3, 2));
    expect(roomLightAt(closed, 2.5, 2.5)).toBeGreaterThan(roomLightAt(closed, 5.5, 2.5) + 0.05);
    const gap = bakeLight(rows('#########', '#...#...#', '#.......#', '#...#...#', '#########'), only(3, 2));
    expect(roomLightAt(gap, 5.5, 2.5)).toBeGreaterThan(roomLightAt(closed, 5.5, 2.5));
  });

  it('spreads the same way on both sides of a lamp', () => {
    const m = bakeLight(rows('#########', '#.......#', '#.......#', '#.......#', '#.......#', '#.......#', '#########'), only(4, 3));
    for (const [x, y] of [[1.5, 1.5], [2.25, 3.5], [3.1, 4.9]]) {
      const v = roomLightAt(m, x, y);
      expect(roomLightAt(m, 9 - x, y)).toBeCloseTo(v, 5);
      expect(roomLightAt(m, x, 7 - y)).toBeCloseTo(v, 5);
    }
  });

  it('comes in through windows', () => {
    const m = bakeLight(rows('###G###', '#.....#', '#.....#', '#.....#', '#.....#', '#.....#', '#######'), none);
    expect(roomLightAt(m, 3.5, 1.5)).toBeGreaterThan(roomLightAt(m, 3.5, 5.5));
  });

  it('has no steps at tile lines', () => {
    const m = bakeLight(compileDefault());
    for (const y of [1, 2.3, 5.4, 8.5, 9, 11.6, 14.7, 17.8, 20.9, 24]) { // 1 and 9: along the face of a wall
      for (let x = 2; x < 38; x++) expect(Math.abs(roomLightAt(m, x - 1e-4, y) - roomLightAt(m, x + 1e-4, y))).toBeLessThan(1e-3);
    }
  });

  it('in the default office stays in its range, averages 1 on the open floor, and is the same every time', () => {
    const w = compileDefault();
    const m = bakeLight(w);
    let sum = 0, min = Infinity, max = -Infinity;
    const tiles = openTiles(w);
    for (const [x, y] of tiles) {
      const v = roomLightAt(m, x + 0.5, y + 0.5);
      sum += v;
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
    expect(Math.abs(sum / tiles.length - 1)).toBeLessThanOrEqual(0.02);
    for (const c of m.corners) {
      expect(c).toBeGreaterThanOrEqual(LIGHT_MIN - 1e-6);
      expect(c).toBeLessThanOrEqual(LIGHT_MAX + 1e-6);
    }
    expect(max - min).toBeGreaterThan(0.15); // lamps can be told from corners
    expect(bakeLight(w).corners).toEqual(m.corners);
  });

  it('is 1 everywhere in an office with no lamps or windows', () => {
    const m = bakeLight(rows('#####', '#...#', '#...#', '#####'), none);
    for (const c of m.corners) expect(c).toBeCloseTo(1, 5);
  });
});

describe('the shade along walls', () => {
  it('is 0.72 against the wall and gone at 0.35 tile', () => {
    expect(wallShade(0)).toBeCloseTo(0.72);
    expect(wallShade(0.175)).toBeCloseTo(0.86);
    expect(wallShade(0.35)).toBe(1);
    expect(wallShade(0.8)).toBe(1);
  });

  it('darkens only the texels beside a wall, and nothing where no wall is near', () => {
    const w = rows('#####', '#...#', '#...#', '#...#', '#####');
    expect(wallShadeTexels(w, 2, 2)).toBeNull();
    const north = wallShadeTexels(w, 2, 1)!;
    expect(north[5]).toBeCloseTo(0.72);
    expect(north[(TEX - 1) * TEX + 5]).toBe(1);
    const corner = wallShadeTexels(rows('#..', '...', '...'), 1, 1)!; // only a corner touches a wall
    expect(corner[0]).toBeCloseTo(0.72);
    expect(corner[TEX - 1]).toBe(1);
  });
});

describe('far things', () => {
  it('fade to a warm grey where the theme says black, and to the theme colour otherwise', () => {
    expect(WARM_FADE).toBe('#3a3234');
    expect(fadeColour('#000000')).toBe(WARM_FADE);
    expect(fadeColour('#dfe6ea')).toBe('#dfe6ea');
  });
});
