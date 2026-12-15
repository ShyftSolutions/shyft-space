// Shading baked into the first-person floor: soft contact shadows under chairs, sofas, tables and desks. Pure (no
// canvas): it works on copies of the floor cells, never on the cells the top-down view shares, and leaves a tile with
// nothing to shade as the very same Texture. One `FloorBaker` per Raycaster bakes lazily, only when its world changed.
import { MAP_W } from '../shared/map';
import type { World } from '../shared/world';
import { TEX, type Texture } from './art';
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
 * Floor cells with contact shadows multiplied in last (over the floor art, so a chair on a rug darkens the rug). Returns a
 * new array; a tile with no shadow keeps its own Texture object, a shaded one gets a fresh copy. `cells` is never mutated.
 */
export function shadeFloorCells(world: World, cells: readonly Texture[], mapW = MAP_W): Texture[] {
  const out = cells.slice();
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
  for (const [idx, dark] of shadeByTile) {
    const src = cells[idx];
    const data = new Uint32Array(src.data);
    for (let i = 0; i < TEX * TEX && i < data.length; i++) {
      if (!dark[i]) continue;
      const f = 1 - dark[i];
      const c = data[i];
      const r = Math.min(255, Math.round((c & 255) * f));
      const g = Math.min(255, Math.round(((c >>> 8) & 255) * f));
      const b = Math.min(255, Math.round(((c >>> 16) & 255) * f));
      data[i] = ((c & 0xff000000) | (b << 16) | (g << 8) | r) >>> 0;
    }
    out[idx] = { w: src.w, h: src.h, data };
  }
  return out;
}

/** What the first-person floor and ceiling pass draws from. */
export interface BakedCells {
  floor: Texture[];
  ceil: Texture[];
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
      this.baked = { floor: shadeFloorCells(this.world, this.input.floor), ceil: this.input.ceil };
      performance.measure('fp-bake', 'fp-bake-start');
      this.count++;
    }
    return this.baked;
  }
}
