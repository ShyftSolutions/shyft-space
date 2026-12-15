// Billboard golden: the first-person sprite pass (people and pets as flat pictures facing the camera) must keep drawing
// exactly the same colour and depth buffers. The scene gives screen rects directly (no projection maths), so only the
// pixel loop is under test. `referenceSpriteLoop` is a verbatim copy of the loop in `Raycaster.render` as it was before
// it moved to `src/billboard.ts`; the hashes were recorded on that code.
import { describe, expect, it } from 'vitest';
import { DIM_ALPHA } from '../../shared/status';
import type { Texture } from '../../src/art';
import { drawBillboard, drawFloorOval, emptyBottomRows, ovalShrink, personSinkRows, type FloorView } from '../../src/billboard';
import { fog, shade, shadeLit, shadeRGB, type Light } from '../../src/raster';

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

describe('floor ovals', () => {
  const OW = 120, OH = 90, PLANE = 0.66, K = OW / (2 * PLANE);
  const GREY = 0xff808080;
  /** Looking along +x from (0, 0), eye 0.5 above the floor; `pitch` moves the horizon row. */
  const view = (horizon = OH / 2): FloorView => ({ px: 0, py: 0, dirX: 1, dirY: 0, planeX: -0 * PLANE, planeY: PLANE, K, horizon, eye: 0.5 });
  const buffers = () => ({ pix: new Uint32Array(OW * OH).fill(GREY), depth: new Float32Array(OW * OH).fill(Infinity) });
  /** The screen pixel of floor point (fx, fy) for `view()`. */
  const project = (v: FloorView, fx: number, fy: number) => {
    const tY = fx - v.px; // along +x
    const tX = (fy - v.py) / PLANE;
    return { x: Math.floor((OW / 2) * (1 + tX / tY)), y: Math.floor(v.horizon + (K * v.eye) / tY - 0.5) };
  };
  const red = (c: number) => c & 255;

  it('darkens the floor at the centre to 0.70x and leaves pixels outside the oval alone', () => {
    const v = view();
    const { pix, depth } = buffers();
    drawFloorOval(pix, depth, OW, OH, v, 1.5, 0, 0.6, 0.3);
    let darkest = 255;
    for (const c of pix) darkest = Math.min(darkest, red(c));
    expect(darkest).toBeGreaterThanOrEqual(Math.floor(0x80 * 0.7)); // 0.70x at the very centre, never darker
    expect(darkest).toBeLessThanOrEqual(Math.ceil(0x80 * 0.72));
    const out = project(v, 1.5, 1.2); // well to the side
    expect(pix[out.y * OW + out.x]).toBe(GREY);
    const behind = project(v, 2.5, 0); // a tile further than the oval
    expect(pix[behind.y * OW + behind.x]).toBe(GREY);
  });

  it('never darkens a pixel that has depth (a chair leg or a wall inside the oval)', () => {
    const v = view();
    const { pix, depth } = buffers();
    const c = project(v, 3, 0);
    depth[c.y * OW + c.x] = 2.9; // a chair leg standing on the oval
    depth[(c.y - 1) * OW + c.x] = 5; // a wall behind (still a pixel with depth)
    drawFloorOval(pix, depth, OW, OH, v, 3, 0, 0.4, 0.2);
    expect(pix[c.y * OW + c.x]).toBe(GREY);
    expect(pix[(c.y - 1) * OW + c.x]).toBe(GREY);
    expect(red(pix[c.y * OW + c.x + 1])).toBeLessThan(0x80);
  });

  it('never darkens a ceiling pixel, also with the view pitched down', () => {
    for (const horizon of [OH / 2, 10, -5]) {
      const v = view(horizon);
      const { pix, depth } = buffers();
      drawFloorOval(pix, depth, OW, OH, v, 0.6, 0, 1.5, 1.5); // a big oval right at the feet
      for (let y = 0; y < OH; y++) {
        if (y + 0.5 - horizon > 0) continue;
        for (let x = 0; x < OW; x++) expect(pix[y * OW + x]).toBe(GREY);
      }
    }
  });

  it('draws nothing for an oval behind the camera', () => {
    const v = view();
    const { pix, depth } = buffers();
    drawFloorOval(pix, depth, OW, OH, v, -3, 0, 0.4, 0.2);
    expect(pix.every((c) => c === GREY)).toBe(true);
  });

  it('shrinks while in the air like the 2D shadow', () => {
    expect(ovalShrink(0)).toBe(1);
    expect(ovalShrink(0.35)).toBeCloseTo(0.5);
  });
});

describe('feet on the floor', () => {
  it('counts the empty rows at the bottom of a picture', () => {
    expect(emptyBottomRows(picture(1))).toBe(2);
    expect(emptyBottomRows({ w: 2, h: 2, data: new Uint32Array(4) })).toBe(0);
  });

  it('a person sinks by the empty rows under the shoes, at most the two of a built-in character', () => {
    const rows = (empty: number) => ({ w: 1, h: 8, data: new Uint32Array(8).fill(0xff000000, 0, 8 - empty) });
    expect([0, 1, 2, 5].map((n) => personSinkRows(rows(n)))).toEqual([0, 1, 2, 2]);
  });

  it('sinkRows puts the lowest opaque art row on the floor line', () => {
    const tex = picture(4);
    const pix = new Uint32Array(W * H);
    const depth = new Float32Array(W * H).fill(Infinity);
    const sh = 32; // 2 screen rows per art row
    const bottom = 50; // the floor line
    drawBillboard(pix, depth, W, H, 10, bottom, 32, sh, 2, tex, 1, false, (c) => c, emptyBottomRows(tex));
    let lowest = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (pix[y * W + x]) lowest = y;
    expect(lowest).toBe(bottom - 1);
  });
});

describe('a person under a lamp', () => {
  it('white stays white when the light is a little over 1', () => {
    const pix = new Uint32Array(W * H), depth = new Float32Array(W * H).fill(Infinity);
    const white: Texture = { w: 16, h: 16, data: new Uint32Array(256).fill(0xffffffff) };
    drawBillboard(pix, depth, W, H, 20, 60, 40, 40, 0.5, white, 1.08, false, shadeLit);
    const drawn = Array.from(pix).filter((c) => c !== 0);
    expect(drawn.length).toBe(1600);
    expect(drawn.every((c) => c >>> 0 === 0xffffffff)).toBe(true);
  });
});
