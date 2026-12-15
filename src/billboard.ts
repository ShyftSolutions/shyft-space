// The first-person sprite pass: people and pets drawn as flat pictures that face the camera, hidden by anything solid
// already in the depth buffer. Pure (buffers in, buffers out) so the pixel loop can be tested without a canvas.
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
