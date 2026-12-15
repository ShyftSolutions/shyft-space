// The first-person sprite pass: people and pets drawn as flat pictures that face the camera, hidden by anything solid
// already in the depth buffer. Pure (buffers in, buffers out) so the pixel loop can be tested without a canvas.
import { JUMP_HEIGHT } from '../shared/jump';
import { DIM_ALPHA } from '../shared/status';
import type { Texture } from './art';

/** `top` laid over `under` at `alpha` (both packed ABGR pixels); the result is opaque. */
export function fade(under: number, top: number, alpha: number): number {
  const mixc = (shift: number) => Math.round(((top >>> shift) & 255) * alpha + ((under >>> shift) & 255) * (1 - alpha));
  return ((255 << 24) | (mixc(16) << 16) | (mixc(8) << 8) | mixc(0)) >>> 0;
}

/**
 * Paints `tex` into the screen rect whose left edge is `left`, bottom edge `bottom`, size `sw` x `sh` pixels, at camera
 * distance `tY`: a pixel is drawn only where the picture is opaque and nothing nearer is in `depth` (which is read, never
 * written). `f` is the fog factor and `lit` the light; `faint` draws it half see-through (away/busy people).
 * `sinkRows` moves the picture down by that many of its own art rows, so empty rows at the bottom of a frame sit below
 * the floor line and the lowest opaque row stands on it (0 = today's placement).
 */
export function drawBillboard(
  pix: Uint32Array,
  depth: Float32Array,
  w: number,
  h: number,
  left: number,
  bottom: number,
  sw: number,
  sh: number,
  tY: number,
  tex: Texture,
  f: number,
  faint: boolean,
  lit: (c: number, f: number) => number,
  sinkRows = 0,
): void {
  if (sinkRows) bottom += (sinkRows * sh) / tex.h;
  const top = bottom - sh;
  const x0 = Math.max(0, Math.floor(left)), x1 = Math.min(w, Math.ceil(left + sw));
  const y0 = Math.max(0, Math.floor(top)), y1 = Math.min(h, Math.ceil(bottom));
  for (let x = x0; x < x1; x++) {
    const tx = Math.min(tex.w - 1, Math.floor(((x - left) * tex.w) / sw));
    for (let y = y0; y < y1; y++) {
      if (tY >= depth[y * w + x]) continue;
      const ty = Math.min(tex.h - 1, Math.floor(((y - top) * tex.h) / sh));
      const c = tex.data[ty * tex.w + tx];
      if (c >>> 24 > 127) pix[y * w + x] = faint ? fade(pix[y * w + x], lit(c, f), DIM_ALPHA) : lit(c, f);
    }
  }
}

/** The camera as the floor pass sees it (one per frame): where each screen pixel's floor point lies. */
export interface FloorView {
  px: number;
  py: number;
  dirX: number;
  dirY: number;
  planeX: number;
  planeY: number;
  /** Pixels per world unit at distance 1. */
  K: number;
  horizon: number;
  eye: number;
}

/** How dark the middle of a floor oval is (people and pets). */
export const OVAL_DARK = 0.3;
const NEAR = 0.05;

/**
 * Darkens the floor under a person or pet with a soft oval centred on its feet at (`cx`, `cy`): `rx` across the view,
 * `ry` along it, `dark` at the centre fading to nothing at the rim. Only floor pixels are touched: rows below the
 * horizon whose `depth` is still Infinity (walls and furniture write depth; the floor and ceiling do not). Each pixel is
 * tested by its own floor point, the same one the floor pass textured it with.
 */
export function drawFloorOval(
  pix: Uint32Array,
  depth: Float32Array,
  w: number,
  h: number,
  v: FloorView,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  dark = OVAL_DARK,
): void {
  if (rx <= 0 || ry <= 0) return;
  const { px, py, dirX, dirY, planeX, planeY, K, horizon, eye } = v;
  const dx = cx - px, dy = cy - py;
  const along = dirX * dx + dirY * dy; // distance in front of the camera
  const far = along + ry, near = Math.max(NEAR, along - ry);
  if (far <= NEAR) return; // wholly behind
  // Rows: the floor between the near and far ends of the oval (always below the horizon).
  const yTop = Math.max(Math.ceil(horizon - 0.5), Math.floor(horizon + (K * eye) / far - 0.5));
  const yBottom = Math.min(h - 1, Math.ceil(horizon + (K * eye) / near - 0.5));
  // Columns: the oval's sides at its nearest distance bound it on screen.
  const across = (dirX * dy - dirY * dx) / (planeX * dirY - dirX * planeY) * -1; // camera x, in plane units
  const half = rx / Math.hypot(planeX, planeY);
  const lo = across - half, hi = across + half;
  const xMin = (w / 2) * (1 + Math.min(lo / near, lo / far)), xMax = (w / 2) * (1 + Math.max(hi / near, hi / far));
  const x0 = Math.max(0, Math.floor(xMin)), x1 = Math.min(w - 1, Math.ceil(xMax));
  const rdx0 = dirX - planeX, rdy0 = dirY - planeY;
  const spanX = 2 * planeX, spanY = 2 * planeY;
  const irx2 = 1 / (rx * rx), iry2 = 1 / (ry * ry);
  for (let y = Math.max(0, yTop); y <= yBottom; y++) {
    const ddy = y + 0.5 - horizon;
    if (ddy <= 0) continue; // the ceiling and the horizon row are never shaded
    const rowDist = (K * eye) / ddy;
    const row = y * w;
    for (let x = x0; x <= x1; x++) {
      const i = row + x;
      if (depth[i] !== Infinity) continue;
      const t = x / w;
      const ox = px + rowDist * (rdx0 + spanX * t) - cx, oy = py + rowDist * (rdy0 + spanY * t) - cy;
      const a = dirX * oy - dirY * ox, b = dirX * ox + dirY * oy; // across, along
      const e = a * a * irx2 + b * b * iry2;
      if (e >= 1) continue;
      const f = 1 - dark * (1 - e);
      const c = pix[i];
      const r = (c & 255) * f, g = ((c >>> 8) & 255) * f, bl = ((c >>> 16) & 255) * f;
      pix[i] = (0xff000000 | (bl << 16) | (g << 8) | r) >>> 0;
    }
  }
}

/** How much a floor oval shrinks while its owner is `hop` units in the air (as the 2D shadow): radii x this. */
export const ovalShrink = (hop: number): number => Math.max(0, 1 - (0.5 * hop) / JUMP_HEIGHT);

const emptyRows = new WeakMap<Texture, number>();

/** How many rows at the bottom of a picture hold nothing opaque (cached per picture). */
export function emptyBottomRows(tex: Texture): number {
  let n = emptyRows.get(tex);
  if (n === undefined) {
    n = 0;
    outer: for (let y = tex.h - 1; y >= 0; y--) {
      for (let x = 0; x < tex.w; x++) if (tex.data[y * tex.w + x] >>> 24 > 127) break outer;
      n++;
    }
    if (n === tex.h) n = 0;
    emptyRows.set(tex, n);
  }
  return n;
}

/** The empty art rows under the feet of a built-in character. */
const PERSON_SINK_ROWS = 2;
/** How many art rows a person sinks so the shoes stand on the floor, from the `standing` frame: a custom sheet drawn down to its last row stays up. */
export const personSinkRows = (standing: Texture): number => Math.min(PERSON_SINK_ROWS, emptyBottomRows(standing));
