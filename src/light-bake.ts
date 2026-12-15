// Room light for first person: how bright each spot of the office is, from its ceiling lamps and windows, worked out once
// per world (no time of day here; that is a tint over everything). Pure, no canvas. Walls stop light, so a corner behind
// one is a little darker. The average over the open floor is 1: rooms get light and shade, not a darker office.
import { isWall } from '../shared/map';
import type { World } from '../shared/world';
import { TEX, hash } from './art';

export const LIGHT_MIN = 0.8;
export const LIGHT_MAX = 1.05;
/** How far a lamp or window reaches, in tiles. */
const REACH = 6;
const LAMP = 1;
const WINDOW = 1.3;
/** How far the light typically strays from 1 (its standard deviation), before the limits above. */
const SPREAD = 0.06;
/**
 * The light is rounded to steps of 1/512 (under half a level of an 8-bit channel, so it shows nowhere). A change in one
 * corner of the office moves the whole-floor gain and shift by a hair; without rounding every corner would differ, with it
 * the far ones usually come out the same, and the baked floor there can be reused (src/floor-bake.ts).
 */
const STEP = 512;

/** Whether the ceiling over this tile is a lit lamp panel. */
export const isLampTile = (x: number, y: number) => hash(x * 3, y * 5) < 0.18;

/** Light left at distance `d` (tiles) from a source: 1 next to it, nothing from `REACH` on. */
export const falloff = (d: number) => (d >= REACH ? 0 : (1 - d / REACH) ** 2);

const wallAt = (world: World, x: number, y: number) => x < 0 || y < 0 || x >= world.w || y >= world.h || isWall(world.grid[y][x]);

/** Whether nothing but open tiles lies on the straight line between the middles of two open tiles. */
function clearLine(world: World, x0: number, y0: number, x1: number, y1: number): boolean {
  const dx = x1 - x0, dy = y1 - y0;
  const n = Math.max(Math.abs(dx), Math.abs(dy)) * 4;
  for (let i = 1; i < n; i++) {
    if (wallAt(world, Math.floor(x0 + 0.5 + (dx * i) / n), Math.floor(y0 + 0.5 + (dy * i) / n))) return false;
  }
  return true;
}

/** The light at every tile corner, row by row, `(w + 1) * (h + 1)` long: between corners it is mixed, so there are no seams. */
export interface LightMap {
  w: number;
  h: number;
  corners: Float32Array;
}

/** The light at (x, y), mixed from the four corners of its tile. */
export function roomLightAt(m: LightMap, x: number, y: number): number {
  const cx = Math.min(m.w - 1, Math.max(0, Math.floor(x))), cy = Math.min(m.h - 1, Math.max(0, Math.floor(y)));
  const u = Math.min(1, Math.max(0, x - cx)), v = Math.min(1, Math.max(0, y - cy));
  const i = cy * (m.w + 1) + cx, j = i + m.w + 1, c = m.corners;
  return (c[i] * (1 - u) + c[i + 1] * u) * (1 - v) + (c[j] * (1 - u) + c[j + 1] * u) * v;
}

/** Works out the light of a world. `lamp` says which ceiling tiles are lamps. */
export function bakeLight(world: World, lamp: (x: number, y: number) => boolean = isLampTile): LightMap {
  const { w, h } = world;
  const open = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) open[y * w + x] = wallAt(world, x, y) ? 0 : 1;
  const isOpen = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && open[y * w + x] === 1;

  // Every source lights the open tiles it can see. A window shines from the open tiles beside it.
  const raw = new Float32Array(w * h);
  const shine = (sx: number, sy: number, power: number) => {
    for (let y = Math.max(0, sy - REACH); y <= Math.min(h - 1, sy + REACH); y++) {
      for (let x = Math.max(0, sx - REACH); x <= Math.min(w - 1, sx + REACH); x++) {
        if (!open[y * w + x]) continue;
        const k = falloff(Math.hypot(x - sx, y - sy));
        if (k && clearLine(world, sx, sy, x, y)) raw[y * w + x] += power * k;
      }
    }
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (open[y * w + x]) {
        if (lamp(x, y)) shine(x, y, LAMP);
      } else if (world.grid[y][x] === 'G') {
        for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) if (isOpen(x + dx, y + dy)) shine(x + dx, y + dy, WINDOW);
      }
    }
  }

  // Softened twice (each tile with its open neighbours, then onto the corners). Walls are whole tiles, so nothing leaks through.
  const soft = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!open[y * w + x]) continue;
      let sum = 0, weight = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!isOpen(x + dx, y + dy) || (dx && dy && !isOpen(x + dx, y) && !isOpen(x, y + dy))) continue;
          const k = (dx ? 1 : 2) * (dy ? 1 : 2);
          sum += raw[(y + dy) * w + x + dx] * k;
          weight += k;
        }
      }
      soft[y * w + x] = sum / weight;
    }
  }
  const corners = new Float32Array((w + 1) * (h + 1));
  for (let y = 0; y <= h; y++) {
    for (let x = 0; x <= w; x++) {
      let sum = 0, n = 0;
      for (const [tx, ty] of [[x - 1, y - 1], [x, y - 1], [x - 1, y], [x, y]]) {
        if (!isOpen(tx, ty)) continue;
        sum += soft[ty * w + tx];
        n++;
      }
      corners[y * (w + 1) + x] = n ? sum / n : -1; // -1: inside walls, seen by nobody
    }
  }

  // Scaled to the spread wanted, inside the limits, with the average over the open floor at 1.
  const tiles: number[] = [];
  for (let i = 0; i < open.length; i++) if (open[i]) tiles.push(Math.floor(i / w) * (w + 1) + (i % w));
  const tileMean = (of: (v: number) => number) => {
    let sum = 0;
    for (const i of tiles) sum += (of(corners[i]) + of(corners[i + 1]) + of(corners[i + w + 1]) + of(corners[i + w + 2])) / 4;
    return tiles.length ? sum / tiles.length : 0;
  };
  const mean = tileMean((v) => v);
  const spread = Math.sqrt(tileMean((v) => (v - mean) ** 2));
  const gain = spread > 1e-6 ? SPREAD / spread : 0;
  const clamp = (v: number) => Math.min(LIGHT_MAX, Math.max(LIGHT_MIN, v));
  let lo = LIGHT_MIN - 1, hi = 1 - LIGHT_MIN;
  for (let i = 0; i < 20; i++) {
    const shift = (lo + hi) / 2;
    if (tileMean((v) => clamp(1 + shift + (v - mean) * gain)) < 1) lo = shift;
    else hi = shift;
  }
  const shift = (lo + hi) / 2;
  for (let i = 0; i < corners.length; i++) corners[i] = corners[i] < 0 ? 1 : clamp(Math.round((1 + shift + (corners[i] - mean) * gain) * STEP) / STEP); // rounded, then held inside the limits
  return { w, h, corners };
}

// ------------------------------------------------------------------ the dark line where floor meets wall

const AO_DARK = 0.72;
const AO_REACH = 0.35;
/** How much light the floor keeps at `d` tiles from a wall: darkest against it, all of it from `AO_REACH` on. */
export const wallShade = (d: number) => Math.min(1, AO_DARK + ((1 - AO_DARK) * d) / AO_REACH);

const NEIGHBOURS = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]] as const;
const aoCache = new Map<number, Float32Array>();

/** The wall shade of each texel of an open tile, or null where no wall is near. The same few pictures serve every tile. */
export function wallShadeTexels(world: World, x: number, y: number): Float32Array | null {
  let mask = 0;
  NEIGHBOURS.forEach(([dx, dy], i) => {
    if (wallAt(world, x + dx, y + dy)) mask |= 1 << i;
  });
  if (!mask) return null;
  let t = aoCache.get(mask);
  if (!t) {
    t = new Float32Array(TEX * TEX);
    for (let v = 0; v < TEX; v++) {
      for (let u = 0; u < TEX; u++) {
        let d = Infinity; // whole texels to the nearest wall, so the one touching it is at 0
        NEIGHBOURS.forEach(([dx, dy], i) => {
          if (!(mask & (1 << i))) return;
          const ox = dx < 0 ? u : dx > 0 ? TEX - 1 - u : 0, oy = dy < 0 ? v : dy > 0 ? TEX - 1 - v : 0;
          d = Math.min(d, Math.hypot(ox, oy) / TEX);
        });
        t[v * TEX + u] = wallShade(d);
      }
    }
    aoCache.set(mask, t);
  }
  return t;
}

// ------------------------------------------------------------------ far things

/** What far things fade to where a theme would fade them to black: a warm grey, so a long view stays calm, not dark. */
export const WARM_FADE = { r: 0x3a, g: 0x32, b: 0x34 };
/** Whether a theme's far things fade warm: only where it would fade to black. Themes with a colour of their own keep it. */
export const fadesWarm = (themeFog: string) => themeFog === '#000000';
