// Billboard golden: the first-person sprite pass (people and pets as flat pictures facing the camera) must keep drawing
// exactly the same colour and depth buffers. The scene gives screen rects directly (no projection maths), so only the
// pixel loop is under test. `referenceSpriteLoop` is a verbatim copy of the loop in `Raycaster.render` as it was before
// it moved to `src/billboard.ts`; the hashes were recorded on that code.
import { describe, expect, it } from 'vitest';
import { DIM_ALPHA } from '../../shared/status';
import type { Texture } from '../../src/art';
import { drawBillboard } from '../../src/billboard';
import { fog, shade, shadeRGB, type Light } from '../../src/raster';

const W = 96, H = 72;

/** A fixed 16x16 picture with transparent margins (bottom two rows empty, like an avatar frame). */
function picture(seed: number): Texture {
  const data = new Uint32Array(256);
  let s = seed >>> 0;
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const inside = x >= 3 && x < 13 && y >= 1 && y < 14;
      data[y * 16 + x] = inside ? (0xff000000 | (s & 0xffffff)) >>> 0 : ((s & 0x00ffffff) | 0x40000000) >>> 0; // alpha 64: below the cut, never drawn
    }
  }
  return { w: 16, h: 16, data };
}

/** FNV-1a over the bytes of a typed array. */
function hash(a: Uint32Array | Float32Array): string {
  const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193) >>> 0;
  return h.toString(16);
}

/** `top` laid over `under` at `alpha` (copy of `fade` in src/render3d.ts). */
function fade(under: number, top: number, alpha: number): number {
  const mixc = (shift: number) => Math.round(((top >>> shift) & 255) * alpha + ((under >>> shift) & 255) * (1 - alpha));
  return ((255 << 24) | (mixc(16) << 16) | (mixc(8) << 8) | mixc(0)) >>> 0;
}

interface Rect { left: number; bottom: number; sw: number; sh: number; tY: number; tex: Texture; faint: boolean }

/** Verbatim copy of today's per-sprite pixel loop from `Raycaster.render` ("People: flat pictures…"). */
function referenceSpriteLoop(
  pix: Uint32Array, depth: Float32Array, w: number, h: number, s: Rect, lit: (c: number, f: number) => number,
) {
  const { left, bottom, sw, sh, tY, tex, faint } = s;
  const top = bottom - sh;
  const x0 = Math.max(0, Math.floor(left)), x1 = Math.min(w, Math.ceil(left + sw));
  const y0 = Math.max(0, Math.floor(top)), y1 = Math.min(h, Math.ceil(bottom));
  const f = fog(tY);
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

type Loop = typeof referenceSpriteLoop;

/** The same rect drawn by the extracted pass. */
const extracted: Loop = (pix, depth, w, h, s, lit) =>
  drawBillboard(pix, depth, w, h, s.left, s.bottom, s.sw, s.sh, s.tY, s.tex, fog(s.tY), s.faint, lit);

/** The fixed scene: a background, a wall strip in front of half of the far picture, then three pictures far to near. */
function scene(loop: Loop, light: Light | null) {
  const pix = new Uint32Array(W * H);
  const depth = new Float32Array(W * H).fill(Infinity);
  for (let i = 0; i < pix.length; i++) pix[i] = (0xff000000 | ((i * 2654435761) & 0x00ffffff)) >>> 0;
  // A wall at distance 3 covering columns 30..39, all rows.
  for (let y = 0; y < H; y++) for (let x = 30; x < 40; x++) depth[y * W + x] = 3;
  const lit = (c: number, f: number) => (light ? shadeRGB(c, f, light) : shade(c, f));
  const rects: Rect[] = [
    { left: 22.4, bottom: 44.6, sw: 17.3, sh: 17.3, tY: 5.2, tex: picture(1), faint: false }, // far, half behind the wall
    { left: 50.7, bottom: 52.1, sw: 25.5, sh: 25.5, tY: 3.4, tex: picture(2), faint: true }, // dimmed (away/busy)
    { left: -6.3, bottom: 80.9, sw: 40.2, sh: 40.2, tY: 1.6, tex: picture(3), faint: false }, // near, clipped at the edges
  ];
  for (const r of rects) loop(pix, depth, W, H, r, lit);
  return { pix: hash(pix), depth: hash(depth) };
}

const TINTED: Light = { r: 1.08, g: 0.97, b: 0.86, fr: 40, fg: 34, fb: 30 };

describe('billboard golden (today\'s sprite pass)', () => {
  it('neutral light', () => {
    expect(scene(referenceSpriteLoop, null)).toEqual({ pix: 'b6880f8e', depth: '44de0445' });
  });
  it('tinted light', () => {
    expect(scene(referenceSpriteLoop, TINTED)).toEqual({ pix: '51ad9cf2', depth: '44de0445' });
  });
  it('the extracted drawBillboard (sinkRows 0) draws exactly what the reference loop drew', () => {
    expect(scene(extracted, null)).toEqual(scene(referenceSpriteLoop, null));
    expect(scene(extracted, TINTED)).toEqual(scene(referenceSpriteLoop, TINTED));
    expect(scene(extracted, null)).toEqual({ pix: 'b6880f8e', depth: '44de0445' });
  });
});
