// Draws one face of a box into a framebuffer with a depth value per pixel: clipped at the near plane, projected, and filled
// line by line with a perspective-correct texture. The office view and the studio's preview both use it, so a preview pixel
// is the pixel the office will draw.
import { TEX, type Texture } from './art';
import { ClipScratch, type Cam, type Face } from './mesh3d';

/** The picture being drawn: packed pixels (ABGR), the distance of what was drawn at each pixel, and the size. */
export interface Target {
  pix: Uint32Array;
  depth: Float32Array;
  w: number;
  h: number;
}

/** Nearest depth drawn, in tiles. */
export const NEAR = 0.15;

/** Darkens a packed color by a factor of at most 1. */
export function shade(c: number, f: number) {
  const r = (c & 255) * f, g = ((c >>> 8) & 255) * f, b = ((c >>> 16) & 255) * f;
  return 0xff000000 | (b << 16) | (g << 8) | r;
}

/** `shade` where room light is in the factor, which can take it a little over 1: a channel stops at 255 instead of spilling over. */
export function shadeLit(c: number, f: number) {
  const r = Math.min(255, (c & 255) * f), g = Math.min(255, ((c >>> 8) & 255) * f), b = Math.min(255, ((c >>> 16) & 255) * f);
  return 0xff000000 | (b << 16) | (g << 8) | r;
}

/** The tint of the light and the color distant things fade to (each `0..255` for the fade). Neutral light is today's plain darkening. */
export interface Light {
  r: number;
  g: number;
  b: number;
  fr: number;
  fg: number;
  fb: number;
  /** A second fade, by distance alone: the shaded side of something near keeps its colour. */
  far?: { r: number; g: number; b: number };
}
const NO_FADE = { r: 0, g: 0, b: 0 };
/** Whether the only thing this light does is the fade by distance: no tint, no fog color (the default theme by day). */
export const onlyFades = (l: Light) =>
  !!l.far && Math.abs(l.r - 1) < 1e-6 && Math.abs(l.g - 1) < 1e-6 && Math.abs(l.b - 1) < 1e-6 && l.fr < 1e-6 && l.fg < 1e-6 && l.fb < 1e-6;
export const NEUTRAL_LIGHT: Light = { r: 1, g: 1, b: 1, fr: 0, fg: 0, fb: 0 };
export const isNeutral = (l: Light) =>
  Math.abs(l.r - 1) < 1e-6 && Math.abs(l.g - 1) < 1e-6 && Math.abs(l.b - 1) < 1e-6 && l.fr < 1e-6 && l.fg < 1e-6 && l.fb < 1e-6 && !l.far;

/**
 * Darkens by `f` like `shade`, tints by the light, and fades toward the fog color by the light that is lost (`1 − f`).
 * With neutral light and black fog it gives exactly the pixels `shade` does. A factor a
 * little over 1 takes a touch of the fog color away instead: a channel stops at 0 and 255, so it never spills into the next.
 * `away` (`fadeShare`) is how much of the light's `far` color is added.
 */
export function shadeRGB(c: number, f: number, l: Light, away = 0) {
  const lose = 1 - f;
  const far = l.far ?? NO_FADE;
  const r = Math.max(0, Math.min(255, (c & 255) * f * l.r + l.fr * lose + far.r * away));
  const g = Math.max(0, Math.min(255, ((c >>> 8) & 255) * f * l.g + l.fg * lose + far.g * away));
  const b = Math.max(0, Math.min(255, ((c >>> 16) & 255) * f * l.b + l.fb * lose + far.b * away));
  return 0xff000000 | (b << 16) | (g << 8) | r;
}

/** `shadeRGB` for a light that `onlyFades`, with the fade color already times its share: the same pixels for less work. */
export function shadeFar(c: number, f: number, r: number, g: number, b: number) {
  const cr = Math.min(255, (c & 255) * f + r), cg = Math.min(255, ((c >>> 8) & 255) * f + g), cb = Math.min(255, ((c >>> 16) & 255) * f + b);
  return 0xff000000 | (cb << 16) | (cg << 8) | cr;
}

/** How much light is left at distance `d` tiles. */
export const fog = (d: number) => Math.max(0.35, 1 / (1 + d * d * 0.01));

/** Nothing nearer than this many tiles takes any of the `far` color, so the floor around you is as bright as its light says. */
const FADE_FROM = 3;
const FADE_START = 1 - fog(FADE_FROM);
/** How much of the `far` color is added where `left` (`fog(distance)`) of the light is left; never more than the light lost. */
export const fadeShare = (left: number) => Math.max(0, (1 - left - FADE_START) / (1 - FADE_START));

/** What the floor and ceiling pass needs: the picture, the camera (position, facing, plane, `K`, horizon row, eye height), and the tiles. */
export interface FloorPass {
  pix: Uint32Array;
  w: number;
  h: number;
  px: number;
  py: number;
  dirX: number;
  dirY: number;
  planeX: number;
  planeY: number;
  K: number;
  horizon: number;
  eye: number;
  /** Height of the ceiling above the floor, in tiles. */
  ceilingZ: number;
  /** The map size in tiles; the cell lists are `mapW * mapH` long, row by row. Outside the map the fallbacks are used. */
  mapW: number;
  mapH: number;
  floorCells: readonly Texture[];
  ceilCells: readonly Texture[];
  floorFallback: Texture;
  ceilFallback: Texture;
  light: Light;
}

/**
 * Paints the floor (below the horizon) and the ceiling (above it), one horizontal span per row, before walls and furniture.
 * The same pixels as shading each texel with `shade` (neutral light) or `shadeRGB` (tinted), but with the per-row parts hoisted and
 * no closure per pixel.
 */
export function fillFloorCeiling(p: FloorPass): void {
  const { pix, w, h, px, py, eye, horizon, mapW, mapH, light } = p;
  const rdx0 = p.dirX - p.planeX, rdy0 = p.dirY - p.planeY;
  const rdx1 = p.dirX + p.planeX, rdy1 = p.dirY + p.planeY;
  const plain = isNeutral(light), fades = onlyFades(light);
  const far = light.far ?? NO_FADE;
  const lr = light.r, lg = light.g, lb = light.b;
  const mask = TEX - 1;
  for (let y = 0; y < h; y++) {
    const dy = y + 0.5 - horizon;
    if (dy === 0) continue;
    const floor = dy > 0;
    const rowDist = floor ? (p.K * eye) / dy : (p.K * (p.ceilingZ - eye)) / -dy;
    const cells = floor ? p.floorCells : p.ceilCells;
    const fallback = floor ? p.floorFallback : p.ceilFallback;
    const stepX = (rowDist * (rdx1 - rdx0)) / w, stepY = (rowDist * (rdy1 - rdy0)) / w;
    let fx = px + rowDist * rdx0, fy = py + rowDist * rdy0;
    const f = fog(rowDist); // at most 1: room light is already in the cells (and clamped there), never in this factor
    const away = fadeShare(f);
    const row = y * w;
    if (plain || (fades && away === 0)) {
      for (let x = 0; x < w; x++) {
        const cx = Math.floor(fx), cy = Math.floor(fy);
        const t = ((fy - cy) * TEX) & mask, s = ((fx - cx) * TEX) & mask;
        const tex = cx >= 0 && cy >= 0 && cx < mapW && cy < mapH ? cells[cy * mapW + cx] : fallback;
        const c = tex.data[t * TEX + s];
        const r = (c & 255) * f, g = ((c >>> 8) & 255) * f, b = ((c >>> 16) & 255) * f;
        pix[row + x] = 0xff000000 | (b << 16) | (g << 8) | r;
        fx += stepX;
        fy += stepY;
      }
    } else if (fades) {
      // The fade is at most the light lost, so no channel can pass 255 here.
      const fr = far.r * away, fg = far.g * away, fb = far.b * away;
      for (let x = 0; x < w; x++) {
        const cx = Math.floor(fx), cy = Math.floor(fy);
        const t = ((fy - cy) * TEX) & mask, s = ((fx - cx) * TEX) & mask;
        const tex = cx >= 0 && cy >= 0 && cx < mapW && cy < mapH ? cells[cy * mapW + cx] : fallback;
        const c = tex.data[t * TEX + s];
        const r = (c & 255) * f + fr, g = ((c >>> 8) & 255) * f + fg, b = ((c >>> 16) & 255) * f + fb;
        pix[row + x] = 0xff000000 | (b << 16) | (g << 8) | r;
        fx += stepX;
        fy += stepY;
      }
    } else {
      const lose = 1 - f;
      const fr = light.fr * lose + far.r * away, fg = light.fg * lose + far.g * away, fb = light.fb * lose + far.b * away;
      for (let x = 0; x < w; x++) {
        const cx = Math.floor(fx), cy = Math.floor(fy);
        const t = ((fy - cy) * TEX) & mask, s = ((fx - cx) * TEX) & mask;
        const tex = cx >= 0 && cy >= 0 && cx < mapW && cy < mapH ? cells[cy * mapW + cx] : fallback;
        const c = tex.data[t * TEX + s];
        const r = Math.min(255, (c & 255) * f * lr + fr);
        const g = Math.min(255, ((c >>> 8) & 255) * f * lg + fg);
        const b = Math.min(255, ((c >>> 16) & 255) * f * lb + fb);
        pix[row + x] = 0xff000000 | (b << 16) | (g << 8) | r;
        fx += stepX;
        fy += stepY;
      }
    }
  }
}

// Room reused by every face, so drawing a face makes no arrays. A face has four corners and the cut at the near plane adds at most one.
const scratch = new ClipScratch();
let screenCap = 0;
let sxBuf = new Float64Array(0), syBuf = new Float64Array(0), iwBuf = new Float64Array(0), uwBuf = new Float64Array(0), vwBuf = new Float64Array(0);
function ensureScreen(n: number) {
  if (n <= screenCap) return;
  screenCap = Math.max(16, n);
  sxBuf = new Float64Array(screenCap); syBuf = new Float64Array(screenCap); iwBuf = new Float64Array(screenCap);
  uwBuf = new Float64Array(screenCap); vwBuf = new Float64Array(screenCap);
}

/**
 * `K` is the number of pixels one world unit covers at distance 1, `horizon` the row of the horizon, and `eye` the height of the eye
 * above the floor (it rises during a jump); all come from the camera setup of the view. `room` is the room light where the face stands. Faces nearer than what is already drawn replace it; farther ones are left.
 */
export function fillFace(t: Target, face: Face, cam: Cam, K: number, horizon: number, tex: Texture, eye = 0.5, light: Light = NEUTRAL_LIGHT, room = 1) {
  const plain = isNeutral(light), fades = onlyFades(light);
  const { r: farR, g: farG, b: farB } = light.far ?? NO_FADE;
  const dim = room === 1 ? shade : shadeLit;
  const faceLight = face.shade * room;
  const { w, h, pix, depth } = t;
  const clip = scratch;
  const n = clip.clipFace(cam, face, NEAR);
  if (n < 3) return;
  ensureScreen(n);
  const sx = sxBuf, sy = syBuf, iw = iwBuf, uw = uwBuf, vw = vwBuf;
  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const inv = 1 / clip.ty[i];
    iw[i] = inv;
    sx[i] = (w / 2) * (1 + clip.tx[i] * inv);
    sy[i] = horizon + K * inv * (eye - clip.z[i]);
    uw[i] = clip.u[i] * inv;
    vw[i] = clip.v[i] * inv;
    if (sy[i] < minY) minY = sy[i];
    if (sy[i] > maxY) maxY = sy[i];
  }
  const y0 = Math.max(0, Math.ceil(minY - 0.5)), y1 = Math.min(h - 1, Math.ceil(maxY - 0.5) - 1);
  for (let y = y0; y <= y1; y++) {
    const yc = y + 0.5;
    let xl = Infinity, xr = -Infinity;
    let liw = 0, luw = 0, lvw = 0, riw = 0, ruw = 0, rvw = 0;
    for (let i = 0; i < n; i++) {
      const j = i + 1 === n ? 0 : i + 1;
      const ay = sy[i], by = sy[j];
      if (!((ay <= yc && by > yc) || (by <= yc && ay > yc))) continue;
      const tt = (yc - ay) / (by - ay);
      const x = sx[i] + (sx[j] - sx[i]) * tt;
      const a = iw[i] + (iw[j] - iw[i]) * tt, b = uw[i] + (uw[j] - uw[i]) * tt, c = vw[i] + (vw[j] - vw[i]) * tt;
      if (x < xl) { xl = x; liw = a; luw = b; lvw = c; }
      if (x > xr) { xr = x; riw = a; ruw = b; rvw = c; }
    }
    if (!(xr - xl > 1e-6)) continue;
    const x0 = Math.max(0, Math.ceil(xl - 0.5)), x1 = Math.min(w - 1, Math.ceil(xr - 0.5) - 1);
    const span = 1 / (xr - xl);
    for (let x = x0; x <= x1; x++) {
      const tt = (x + 0.5 - xl) * span;
      const inv = liw + (riw - liw) * tt;
      const d = 1 / inv;
      const idx = y * w + x;
      if (d >= depth[idx]) continue;
      depth[idx] = d;
      const u = (luw + (ruw - luw) * tt) * d, v = (lvw + (rvw - lvw) * tt) * d;
      const tx = ((u - Math.floor(u)) * tex.w) | 0, ty = ((v - Math.floor(v)) * tex.h) | 0;
      const left = fog(d);
      const lit = left * faceLight;
      const c = tex.data[ty * tex.w + tx];
      if (plain) pix[idx] = dim(c, lit);
      else {
        const away = fadeShare(left);
        pix[idx] = fades ? shadeFar(c, lit, farR * away, farG * away, farB * away) : shadeRGB(c, lit, light, away);
      }
    }
  }
}
