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
  cells.map((c, idx) => (onWall(world, idx, mapW) ? c : shadeCell(c, light, idx % mapW, Math.floor(idx / mapW), null, undefined, 1)));

/**
 * Floor cells with contact shadows and, given a light map, room light and wall shade multiplied in last (over the floor
 * art, so a chair on a rug darkens the rug). Returns a new array; a tile with nothing to shade keeps its own Texture
 * object, a shaded one gets a fresh copy. `cells` is never mutated.
 */
export function shadeFloorCells(world: World, cells: readonly Texture[], mapW = MAP_W, light?: LightMap): Texture[] {
  const shadeByTile = new Map<number, Float32Array>(); // per tile: darkness per texel (the largest wins)
  const pad = EDGE_TEXELS / TEX;
  for (const [rx0, ry0, rx1, ry1] of groundRects(world)) {
    for (let ty = Math.floor(ry0 - pad); ty <= Math.floor(ry1 + pad); ty++) {
      for (let tx = Math.floor(rx0 - pad); tx <= Math.floor(rx1 + pad); tx++) {
        if (tx < 0 || ty < 0 || tx >= mapW) continue;
        const idx = ty * mapW + tx;
        if (idx >= cells.length) continue;
        let dark = shadeByTile.get(idx);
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
        if (dark) shadeByTile.set(idx, dark);
      }
    }
  }
  return cells.map((src, idx) => {
    const dark = shadeByTile.get(idx);
    const lit = light && !onWall(world, idx, mapW);
    if (!dark && !lit) return src;
    const tx = idx % mapW, ty = Math.floor(idx / mapW);
    return shadeCell(src, lit ? light : undefined, tx, ty, lit ? wallShadeTexels(world, tx, ty) : null, dark);
  });
}

/** What the first-person floor and ceiling pass draws from. */
export interface BakedCells {
  floor: Texture[];
  ceil: Texture[];
  /** The room light they were baked with, for walls, furniture and people; none when baking is off. */
  light?: LightMap;
}

/**
 * Owns one Raycaster's baked cells. `invalidate` (on every rebuild, also in the top-down view) only records the new
 * inputs; `get` (first-person render) bakes once per invalidate. `enabled: false` (the desk-look thumbnail) never bakes
 * and hands back the input cells as they are.
 */
export class FloorBaker {
  /** Bakes done so far. */
  count = 0;
  readonly enabled: boolean;
  private world: World | null = null;
  private input: BakedCells = { floor: [], ceil: [] };
  private baked: BakedCells | null = null;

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
      const light = bakeLight(this.world);
      const w = this.world.w;
      this.baked = { floor: shadeFloorCells(this.world, this.input.floor, w, light), ceil: lightCeilCells(this.world, this.input.ceil, light, w), light };
      performance.measure('fp-bake', 'fp-bake-start');
      this.count++;
    }
    return this.baked;
  }
}
