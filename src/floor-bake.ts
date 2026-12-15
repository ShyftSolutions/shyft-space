// Shading baked into the first-person floor and ceiling: room light, the dark line along walls, and soft contact shadows
// under chairs, sofas, tables and desks. Pure (no canvas): it works on copies of the cells, never on the ones the
// top-down view shares, and leaves a tile with nothing to shade as the very same Texture. One `FloorBaker` per Raycaster
// bakes lazily, only when its world changed.
import { MAP_W, isWall } from '../shared/map';
import type { World } from '../shared/world';
import { TEX, type Texture } from './art';
import { bakeLight, wallShadeTexels, type LightMap } from './light-bake';
import { itemFaces } from './mesh3d';

/** Catalog groups whose pieces cast a contact shadow (Q2). Plants, decoration and custom objects get none. */
const SHADOW_GROUPS: ReadonlySet<string> = new Set(['chairs', 'desks']);
/** How much darker the floor is right under a leg or base. */
export const CONTACT_DARK = 0.2;
/** The soft edge around it, in texels. */
const EDGE_TEXELS = 2;
/** A box whose bottom is this close to the floor touches it. */
const GROUND_Z = 0.05;

/** The floor rects (tiles, after turning) of each box that stands on the floor, for the pieces that cast shadows. */
function groundRects(world: World): [number, number, number, number][] {
  const rects: [number, number, number, number][] = [];
  for (const o of world.objects) {
    if (o.item.custom || !SHADOW_GROUPS.has(o.item.group)) continue;
    for (const b of o.item.model) {
      if (b.z > GROUND_Z) continue;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const f of itemFaces({ footprint: o.item.footprint, model: [b] }, o.obj.rot, o.x, o.y, 0)) {
        for (const p of f.pts) {
          x0 = Math.min(x0, p.x);
          y0 = Math.min(y0, p.y);
          x1 = Math.max(x1, p.x);
          y1 = Math.max(y1, p.y);
        }
      }
      if (x1 > x0 && y1 > y0) rects.push([x0, y0, x1, y1]);
    }
  }
  return rects;
}

/**
 * A copy of `src` with every texel multiplied by the light there (mixed between the tile's four corners), the wall shade
 * and one minus the contact shadow, each channel stopping at 255; `src` itself when there is nothing to do. Corner light
 * above `most` counts as `most`.
 */
function shadeCell(src: Texture, light: LightMap | undefined, tx: number, ty: number, ao: Float32Array | null, dark?: Float32Array, most = Infinity): Texture {
  let nw = 1, ne = 1, sw = 1, se = 1;
  if (light) {
    const i = ty * (light.w + 1) + tx, j = i + light.w + 1;
    [nw, ne, sw, se] = [light.corners[i], light.corners[i + 1], light.corners[j], light.corners[j + 1]].map((v) => Math.min(most, v));
  }
  if (!ao && !dark && nw === 1 && ne === 1 && sw === 1 && se === 1) return src;
  const data = new Uint32Array(src.data);
  for (let v = 0, i = 0; v < TEX; v++) {
    const t = (v + 0.5) / TEX;
    const west = nw + (sw - nw) * t, across = (ne + (se - ne) * t - west) / TEX;
    for (let u = 0; u < TEX; u++, i++) {
      let f = west + across * (u + 0.5);
      if (ao) f *= ao[i];
      if (dark) f *= 1 - dark[i];
      const c = data[i];
      const r = Math.min(255, ((c & 255) * f + 0.5) | 0);
      const g = Math.min(255, (((c >>> 8) & 255) * f + 0.5) | 0);
      const b = Math.min(255, (((c >>> 16) & 255) * f + 0.5) | 0);
      data[i] = (c & 0xff000000) | (b << 16) | (g << 8) | r;
    }
  }
  return { w: src.w, h: src.h, data };
}

const onWall = (world: World, idx: number, mapW: number) => isWall(world.grid[Math.floor(idx / mapW)][idx % mapW]);

/**
 * Ceiling cells with the room light multiplied in, never brighter than they are (near white already: more would wash the
 * glow out of the lamps). The same Textures where nothing changes, and over walls.
 */
export const lightCeilCells = (world: World, cells: readonly Texture[], light: LightMap, mapW = MAP_W): Texture[] =>
  cells.map((c, idx) => (onWall(world, idx, mapW) ? c : shadeCeilTile(c, light, idx % mapW, Math.floor(idx / mapW))));

const shadeCeilTile = (src: Texture, light: LightMap, tx: number, ty: number): Texture => shadeCell(src, light, tx, ty, null, undefined, 1);

type Rect = [number, number, number, number];
const PAD = EDGE_TEXELS / TEX;

/** Calls `fn` with the index of every tile (inside the map) a rect darkens or may darken. */
function tilesOf([rx0, ry0, rx1, ry1]: Rect, count: number, mapW: number, fn: (idx: number, tx: number, ty: number) => void): void {
  for (let ty = Math.floor(ry0 - PAD); ty <= Math.floor(ry1 + PAD); ty++) {
    for (let tx = Math.floor(rx0 - PAD); tx <= Math.floor(rx1 + PAD); tx++) {
      if (tx < 0 || ty < 0 || tx >= mapW || ty * mapW + tx >= count) continue;
      fn(ty * mapW + tx, tx, ty);
    }
  }
}

/** The darkness of one rect on tile (tx, ty), the larger of it and `dark` (created when the rect reaches the tile). */
function darken(dark: Float32Array | undefined, [rx0, ry0, rx1, ry1]: Rect, tx: number, ty: number): Float32Array | undefined {
  for (let v = 0; v < TEX; v++) {
    const wy = ty + (v + 0.5) / TEX;
    const oy = Math.max(ry0 - wy, 0, wy - ry1) * TEX; // texels outside the rect
    if (oy >= EDGE_TEXELS) continue;
    for (let u = 0; u < TEX; u++) {
      const wx = tx + (u + 0.5) / TEX;
      const ox = Math.max(rx0 - wx, 0, wx - rx1) * TEX;
      const gap = Math.hypot(ox, oy);
      if (gap >= EDGE_TEXELS) continue;
      const d = CONTACT_DARK * (1 - gap / EDGE_TEXELS);
      dark ??= new Float32Array(TEX * TEX);
      if (d > dark[v * TEX + u]) dark[v * TEX + u] = d;
    }
  }
  return dark;
}

/** The contact shadows of a world: its ground rects, and per tile how dark each texel is (the largest wins). Never written after. */
interface Shadows {
  rects: Rect[];
  map: Map<number, Float32Array>;
  mapW: number;
  count: number;
}

const rectKey = (r: Rect) => `${r[0]},${r[1]},${r[2]},${r[3]}`;

/**
 * The shadows of `world` over `count` tiles `mapW` wide. Given the last ones for the same map, only the tiles touched by a
 * rect that came or went are worked out again (each from every rect there, so the texels are those of a full run).
 */
function contactShadows(world: World, count: number, mapW: number, prev?: Shadows): Shadows {
  const rects = groundRects(world);
  if (prev && prev.mapW === mapW && prev.count === count) {
    const delta = new Map<string, { rect: Rect; n: number }>();
    for (const r of prev.rects) {
      const e = delta.get(rectKey(r));
      if (e) e.n++;
      else delta.set(rectKey(r), { rect: r, n: 1 });
    }
    for (const r of rects) {
      const e = delta.get(rectKey(r));
      if (e) e.n--;
      else delta.set(rectKey(r), { rect: r, n: -1 });
    }
    const affected = new Set<number>();
    for (const { rect, n } of delta.values()) if (n) tilesOf(rect, count, mapW, (idx) => affected.add(idx));
    if (!affected.size) return { rects, map: prev.map, mapW, count };
    const map = new Map(prev.map);
    for (const idx of affected) {
      map.delete(idx);
      const tx = idx % mapW, ty = Math.floor(idx / mapW);
      let dark: Float32Array | undefined;
      for (const r of rects) {
        if (tx >= Math.floor(r[0] - PAD) && tx <= Math.floor(r[2] + PAD) && ty >= Math.floor(r[1] - PAD) && ty <= Math.floor(r[3] + PAD)) dark = darken(dark, r, tx, ty);
      }
      if (dark) map.set(idx, dark);
    }
    return { rects, map, mapW, count };
  }
  const map = new Map<number, Float32Array>();
  for (const r of rects) {
    tilesOf(r, count, mapW, (idx, tx, ty) => {
      const dark = darken(map.get(idx), r, tx, ty);
      if (dark) map.set(idx, dark);
    });
  }
  return { rects, map, mapW, count };
}

/** One floor tile: `src` itself when there is no shadow and no light to apply (`lit` false: a wall tile), otherwise a shaded copy. */
function shadeFloorTile(src: Texture, light: LightMap | undefined, lit: boolean, tx: number, ty: number, ao: Float32Array | null, dark: Float32Array | undefined): Texture {
  if (!dark && !lit) return src;
  return shadeCell(src, lit ? light : undefined, tx, ty, lit ? ao : null, dark);
}

/**
 * Floor cells with contact shadows and, given a light map, room light and wall shade multiplied in last (over the floor
 * art, so a chair on a rug darkens the rug). Returns a new array; a tile with nothing to shade keeps its own Texture
 * object, a shaded one gets a fresh copy. `cells` is never mutated.
 */
export function shadeFloorCells(world: World, cells: readonly Texture[], mapW = MAP_W, light?: LightMap): Texture[] {
  const shadeByTile = contactShadows(world, cells.length, mapW).map;
  return cells.map((src, idx) => {
    const lit = !!light && !onWall(world, idx, mapW);
    const tx = idx % mapW, ty = Math.floor(idx / mapW);
    return shadeFloorTile(src, light, lit, tx, ty, lit ? wallShadeTexels(world, tx, ty) : null, shadeByTile.get(idx));
  });
}

/** What the first-person floor and ceiling pass draws from. */
export interface BakedCells {
  floor: Texture[];
  ceil: Texture[];
  /** The room light they were baked with, for walls, furniture and people; none when baking is off. */
  light?: LightMap;
}

/** Whether two pictures hold the same pixels (the same object, or a copy). */
function sameTexture(a: Texture, b: Texture): boolean {
  if (a === b) return true;
  if (a.w !== b.w || a.h !== b.h || a.data.length !== b.data.length) return false;
  const x = a.data, y = b.data;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

function sameTexels(a: Float32Array | undefined, b: Float32Array | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Whether the four corners of tile (tx, ty), each held to at most `most`, are the same in two light maps of one size. */
function sameCorners(a: Float32Array, b: Float32Array, w: number, tx: number, ty: number, most: number): boolean {
  const i = ty * (w + 1) + tx, j = i + w + 1;
  return Math.min(most, a[i]) === Math.min(most, b[i]) && Math.min(most, a[i + 1]) === Math.min(most, b[i + 1])
    && Math.min(most, a[j]) === Math.min(most, b[j]) && Math.min(most, a[j + 1]) === Math.min(most, b[j + 1]);
}

/** Everything the last bake was made from and made, to be compared with the next one. Only ever read. */
interface LastBake {
  w: number;
  h: number;
  /** What the light sees of each tile (0 open, 1 wall, 2 window) and a copy of its corners: the world may be changed in place later. */
  kinds: Uint8Array;
  corners: Float32Array;
  light: LightMap;
  wall: Uint8Array;
  shadows: Shadows;
  floorSrc: Texture[];
  floorAo: (Float32Array | null)[];
  floorOut: Texture[];
  ceilSrc: Texture[];
  ceilOut: Texture[];
}

/**
 * Owns one Raycaster's baked cells. `invalidate` (on every rebuild, also in the top-down view) only records the new
 * inputs; `get` (first-person render) bakes once per invalidate. `enabled: false` (the desk-look thumbnail) never bakes
 * and hands back the input cells as they are.
 *
 * A bake keeps the last one and reuses what did not change, with exactly the pixels of a bake from scratch: the same light
 * map while every tile of the grid is the same, and a baked tile while its picture, its four corner lights, its wall
 * shade and its contact shadow are. A reused tile is the same Texture object and is never written again.
 */
export class FloorBaker {
  /** Bakes done so far (also those that reused most tiles). */
  count = 0;
  /** Tiles shaded into a fresh copy by the last bake; the others were reused or needed no shading. */
  rebaked = 0;
  readonly enabled: boolean;
  private world: World | null = null;
  private input: BakedCells = { floor: [], ceil: [] };
  private baked: BakedCells | null = null;
  private last: LastBake | null = null;

  constructor(opts: { enabled?: boolean } = {}) {
    this.enabled = opts.enabled ?? true;
  }

  invalidate(world: World, floorCells: Texture[], ceilCells: Texture[]): void {
    this.world = world;
    this.input = { floor: floorCells, ceil: ceilCells };
    this.baked = null;
  }

  get(): BakedCells {
    if (!this.enabled || !this.world) return this.input;
    if (!this.baked) {
      performance.mark('fp-bake-start');
      this.baked = this.bake(this.world, this.input.floor, this.input.ceil);
      performance.measure('fp-bake', 'fp-bake-start');
      performance.clearMarks('fp-bake-start');
      this.count++;
    }
    return this.baked;
  }

  private bake(world: World, floorIn: Texture[], ceilIn: Texture[]): BakedCells {
    const { w, h } = world;
    const prev = this.last && this.last.w === w && this.last.h === h && this.last.floorSrc.length === floorIn.length && this.last.ceilSrc.length === ceilIn.length ? this.last : null;
    const kinds = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) kinds[y * w + x] = isWall(world.grid[y][x]) ? (world.grid[y][x] === 'G' ? 2 : 1) : 0;
    const light = prev && prev.kinds.every((k, i) => k === kinds[i]) ? prev.light : bakeLight(world); // light reads only walls and windows
    const lightSame = !!prev && (light === prev.light || light.corners.every((c, i) => c === prev.corners[i]));
    const shadows = contactShadows(world, floorIn.length, w, prev?.shadows), dark = shadows.map;
    let rebaked = 0;

    const wall = kinds.slice(0, floorIn.length).map((k) => (k ? 1 : 0));

    const floor: Texture[] = new Array(floorIn.length);
    const wallSame = !!prev && prev.wall.every((v, i) => v === wall[i]); // wall shade reads only which tiles are walls
    const floorAo: (Float32Array | null)[] = wallSame ? prev.floorAo : new Array(floorIn.length);
    for (let idx = 0; idx < floor.length; idx++) {
      const src = floorIn[idx], tx = idx % w, ty = Math.floor(idx / w);
      const lit = !wall[idx];
      const ao = wallSame ? floorAo[idx] : lit ? wallShadeTexels(world, tx, ty) : null, d = dark.get(idx);
      if (!wallSame) floorAo[idx] = ao;
      if (prev && prev.wall[idx] === wall[idx] && prev.floorAo[idx] === ao && sameTexels(prev.shadows.map.get(idx), d)
        && (!lit || lightSame || sameCorners(prev.corners, light.corners, w, tx, ty, Infinity)) && sameTexture(prev.floorSrc[idx], src)) {
        floor[idx] = prev.floorOut[idx] === prev.floorSrc[idx] ? src : prev.floorOut[idx]; // unshaded stays the input's own object
        continue;
      }
      floor[idx] = shadeFloorTile(src, light, lit, tx, ty, ao, d);
      if (floor[idx] !== src) rebaked++;
    }

    const ceil: Texture[] = new Array(ceilIn.length);
    for (let idx = 0; idx < ceil.length; idx++) {
      const src = ceilIn[idx];
      if (wall[idx]) {
        ceil[idx] = src;
        continue;
      }
      const tx = idx % w, ty = Math.floor(idx / w);
      if (prev && !prev.wall[idx] && (lightSame || sameCorners(prev.corners, light.corners, w, tx, ty, 1)) && sameTexture(prev.ceilSrc[idx], src)) {
        ceil[idx] = prev.ceilOut[idx] === prev.ceilSrc[idx] ? src : prev.ceilOut[idx];
        continue;
      }
      ceil[idx] = shadeCeilTile(src, light, tx, ty);
      if (ceil[idx] !== src) rebaked++;
    }

    this.rebaked = rebaked;
    this.last = {
      w, h, kinds, corners: prev && lightSame ? prev.corners : light.corners.slice(), light, wall, shadows,
      floorSrc: floorIn.slice(), floorAo, floorOut: floor, ceilSrc: ceilIn.slice(), ceilOut: ceil,
    };
    return { floor, ceil, light };
  }
}
