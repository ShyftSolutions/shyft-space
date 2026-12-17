// How go-carts look, in both views: someone seated in one (four sides, wheels turning), your own cockpit in first person, tyre marks and
// dust. All pictures are painted once, pixel by pixel, and kept. Who sits in one is `Player.cart`; how one drives is in shared/cart.ts.
import { CART_TOP_SPEED, cartSlip } from '../shared/cart';
import { makeCanvas, type Avatar, type Dir, type Texture } from './art';
import { TILE } from './scale';
import { HIP_ROW, seatedTexture } from './seating';
import type { Player } from './types';

/** The size of a picture of someone in a cart, in art pixels (a person standing is TILE square). */
export const CART_W = 48;
export const CART_H = 44;
/** Top-down: how far below the middle of the cart the wheels' lowest row is. */
export const CART_BELOW = 8;
/** Empty rows above the driver's head. */
export const CART_HEADROOM = 9;
/** How much lower your own eyes are in a cart (tiles). */
export const CART_EYE_DROP = 0.15;
/** Pictures of a turning wheel. */
const PHASES = 3;

// ------------------------------------------------------------------ painting

type RGB = readonly [number, number, number];
const rgb = (hex: string): RGB => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const pack = ([r, g, b]: RGB) => ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)) as unknown as RGB;

const INK = pack(rgb('#1b1a22'));
const TYRE = pack(rgb('#2b2b34'));
const TYRE_FAR = pack(rgb('#212128'));
const TREAD = pack(rgb('#50505e'));
const HUB = pack(rgb('#d9dce4'));
const METAL = pack(rgb('#9aa0af'));
const METAL_DARK = pack(rgb('#5d6271'));
const SEAT = pack(rgb('#3a3b47'));
const SEAT_LIGHT = pack(rgb('#555768'));
const WHITE = pack(rgb('#f6f5f1'));
const LAMP = pack(rgb('#ffe28a'));
const TAIL = pack(rgb('#e5484d'));

interface Paint { main: number; light: number; dark: number; skin: number }
const HEX = /^#[0-9a-f]{6}$/i;
function paintOf(shirt: string, skin: string): Paint {
  const c = rgb(HEX.test(shirt) ? shirt : '#e5484d');
  return { main: pack(c), light: pack(mix(c, [255, 255, 255], 0.4)), dark: pack(mix(c, [0, 0, 0], 0.35)), skin: pack(rgb(HEX.test(skin) ? skin : '#e8b48c')) };
}

/** A small picture painted by hand; `flip` paints it as in a mirror. */
class Pixels {
  readonly data: Uint32Array;
  constructor(readonly w: number, readonly h: number, readonly flip = false) {
    this.data = new Uint32Array(w * h);
  }
  dot(c: number, x: number, y: number) {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    this.data[y * this.w + (this.flip ? this.w - 1 - x : x)] = c;
  }
  rect(c: number, x: number, y: number, w: number, h: number) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.dot(c, x + i, y + j);
  }
  /** A rectangle without its four corner pixels. */
  block(c: number, x: number, y: number, w: number, h: number) {
    this.rect(c, x + 1, y, w - 2, h);
    this.rect(c, x, y + 1, w, h - 2);
  }
  /** A filled ellipse around the middle of a pixel grid point; `hole` leaves a ring. */
  oval(c: number, cx: number, cy: number, rx: number, ry: number, hole = 0) {
    for (let y = Math.floor(cy - ry); y <= cy + ry; y++) {
      for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
        const d = ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2;
        if (d <= 1 && d >= hole * hole) this.dot(c, x, y);
      }
    }
  }
  line(c: number, x0: number, y0: number, x1: number, y1: number, size = 1) {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    for (let i = 0; i <= n; i++) this.rect(c, Math.round(x0 + ((x1 - x0) * i) / n), Math.round(y0 + ((y1 - y0) * i) / n), size, size);
  }
  /** Draws an ink line around everything painted so far. */
  outlined(): this {
    const src = this.data.slice(), { w, h } = this;
    const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && src[y * w + x] !== 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!solid(x, y) && (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1))) this.data[y * w + x] = INK;
      }
    }
    return this;
  }
  /** Lays a picture over this one. */
  over(t: { w: number; h: number; data: Uint32Array }, ox: number, oy: number): this {
    for (let y = 0; y < t.h; y++) {
      for (let x = 0; x < t.w; x++) {
        const c = t.data[y * t.w + x], tx = x + ox, ty = y + oy;
        if (c >>> 24 > 127 && tx >= 0 && ty >= 0 && tx < this.w && ty < this.h) this.data[ty * this.w + tx] = c;
      }
    }
    return this;
  }
}

/** A wheel seen from the side; the bright spot and the spoke go round with `phase`. */
function sideWheel(p: Pixels, cx: number, cy: number, r: number, phase: number) {
  p.oval(TYRE, cx, cy, r, r);
  p.oval(METAL_DARK, cx, cy, r - 2, r - 2);
  const a = (phase / PHASES) * Math.PI;
  const dx = Math.cos(a) * (r - 2.6), dy = Math.sin(a) * (r - 2.6);
  p.line(HUB, cx - 0.5 - dx, cy - 0.5 - dy, cx - 0.5 + dx, cy - 0.5 + dy);
  p.oval(HUB, cx, cy, 1.2, 1.2);
}

/** A wheel seen from the front or behind: its tread moves down (or up) with `phase`. */
function treadWheel(p: Pixels, x: number, y: number, w: number, h: number, phase: number, far = false) {
  p.block(far ? TYRE_FAR : TYRE, x, y, w, h);
  if (!far) for (let j = 1 + phase; j < h - 1; j += PHASES) p.rect(TREAD, x + 2, y + j, w - 4, 1);
}

/** A white number plate with a 1 on it. */
function plate(p: Pixels, x: number, y: number) {
  p.block(WHITE, x, y, 8, 7);
  p.rect(INK, x + 3, y + 1, 2, 5);
  p.dot(INK, p.flip ? x + 5 : x + 2, y + 2); // the 1 reads the right way round on both sides
}

/** The parts of the cart behind the driver, and those in front. */
function cartParts(dir: Dir, phase: number, c: Paint): [Pixels, Pixels] {
  const back = new Pixels(CART_W, CART_H, dir === 'left'), front = new Pixels(CART_W, CART_H, dir === 'left');
  if (dir === 'left' || dir === 'right') {
    // Painted facing right.
    back.oval(TYRE_FAR, 15, 36, 5, 5);
    back.oval(TYRE_FAR, 41, 37, 4, 4);
    back.block(SEAT, 7, 21, 5, 15);
    back.rect(SEAT_LIGHT, 8, 22, 1, 12);
    back.outlined();

    front.block(METAL, 1, 28, 8, 7); // the engine behind the seat, with its fins and pipe
    for (const y of [29, 31, 33]) front.rect(METAL_DARK, 2, y, 6, 1);
    front.rect(METAL_DARK, 0, 35, 5, 2);
    front.rect(SEAT, 6, 38, 34, 2); // the floor pan
    front.rect(c.main, 12, 32, 20, 6); // the side
    front.rect(c.light, 12, 32, 20, 1);
    front.rect(c.dark, 12, 37, 20, 1);
    for (let x = 30; x < 46; x++) { // the nose slopes down to the front
      const top = 30 + Math.round((x - 30) * 0.42);
      front.rect(c.main, x, top, 1, 39 - top);
      front.rect(c.light, x, top, 1, 1);
      front.rect(c.dark, x, 38, 1, 1);
    }
    front.rect(METAL, 44, 38, 4, 2); // the bumper
    front.line(METAL_DARK, 28, 27, 31, 31); // the steering column and wheel
    front.line(INK, 26, 23, 29, 29, 2);
    plate(front, 18, 32);
    sideWheel(front, 9, 37, 6, phase);
    sideWheel(front, 37, 38, 5, phase);
    front.outlined();
    front.line(c.dark, 18, 24, 24, 26, 2); // an arm to the wheel
    front.rect(c.skin, 25, 25, 3, 3);
    return [back, front];
  }
  if (dir === 'down') {
    treadWheel(back, 5, 25, 7, 12, phase, true);
    treadWheel(back, 36, 25, 7, 12, phase, true);
    back.block(SEAT, 15, 17, 18, 15);
    back.rect(SEAT_LIGHT, 17, 18, 14, 1);
    back.outlined();

    front.rect(METAL_DARK, 8, 36, 32, 2); // the axle
    front.rect(c.dark, 11, 31, 26, 4);
    for (let y = 29; y < 41; y++) { // the nose comes toward you
      const half = 7 + Math.floor((y - 29) * 0.4);
      front.rect(y < 31 ? c.light : y > 38 ? c.dark : c.main, 24 - half, y, half * 2, 1);
    }
    plate(front, 20, 32);
    front.rect(LAMP, 14, 35, 3, 2);
    front.rect(LAMP, 31, 35, 3, 2);
    front.rect(METAL, 12, 40, 24, 2); // the bumper
    treadWheel(front, 3, 31, 8, 12, PHASES - 1 - phase);
    treadWheel(front, 37, 31, 8, 12, PHASES - 1 - phase);
    front.outlined();
    front.oval(INK, 24, 28, 7, 3.5, 0.62); // the steering wheel and both hands
    front.rect(c.skin, 16, 26, 3, 3);
    front.rect(c.skin, 29, 26, 3, 3);
    return [back, front];
  }
  // Going away from you: the engine, the seat's back and the wide rear wheels.
  treadWheel(back, 6, 24, 6, 11, phase, true);
  treadWheel(back, 36, 24, 6, 11, phase, true);
  back.rect(c.main, 12, 28, 24, 6);
  back.outlined();

  front.rect(c.main, 10, 32, 28, 6);
  front.rect(c.light, 10, 32, 28, 1);
  front.block(SEAT, 15, 23, 18, 12);
  front.rect(SEAT_LIGHT, 17, 24, 14, 1);
  front.rect(c.main, 22, 25, 4, 8); // a stripe down the seat
  front.block(METAL, 16, 33, 16, 6);
  for (const x of [18, 21, 24, 27]) front.rect(METAL_DARK, x, 34, 2, 4);
  front.rect(c.main, 11, 38, 26, 3);
  front.rect(c.dark, 11, 40, 26, 1);
  front.rect(TAIL, 12, 38, 4, 2);
  front.rect(TAIL, 32, 38, 4, 2);
  treadWheel(front, 2, 30, 9, 13, phase);
  treadWheel(front, 37, 30, 9, 13, phase);
  front.outlined();
  front.oval(INK, 21, 40, 2, 2); // the two pipes
  front.oval(INK, 27, 40, 2, 2);
  return [back, front];
}

/** Where the driver's own picture goes in the cart's: in the seat, a little behind the middle from the side. */
const DRIVER: Record<Dir, [number, number]> = { right: [3, 10], left: [CART_W - TILE - 3, 10], down: [8, 8], up: [8, 8] };
/** From the front and the side the driver's legs are inside the cart: nothing of them below this row of the cart's picture. */
const LEGS_FROM = HIP_ROW + 12;

/** Someone seated in a cart of their shirt's colour, made from their standing picture. Pure. */
export function cartTexture(standing: Texture, dir: Dir, phase: number, shirt: string, skin: string): Texture {
  const [back, front] = cartParts(dir, phase, paintOf(shirt, skin));
  const seated = seatedTexture(standing, dir);
  const [ox, oy] = DRIVER[dir];
  const kept = Math.max(0, Math.min(seated.h, LEGS_FROM - oy));
  const body = { w: seated.w, h: kept, data: seated.data.subarray(0, kept * seated.w) };
  const all = new Pixels(CART_W, CART_H).over(back, 0, 0).over(body, ox, oy).over(front, 0, 0);
  return { w: CART_W, h: CART_H, data: all.data };
}

interface Picture { tex: Texture; canvas: HTMLCanvasElement }
const pictures = new WeakMap<Avatar, Map<string, Picture>>();

function toCanvas(tex: Texture): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(tex.w, tex.h);
  ctx.putImageData(new ImageData(new Uint8ClampedArray(tex.data.buffer as ArrayBuffer), tex.w, tex.h), 0, 0);
  return canvas;
}

/** The picture of this person in their cart, for both views; made once per character, colour, side and wheel position. */
export function cartPicture(p: Player, dir: Dir): Picture {
  let all = pictures.get(p.avatar);
  if (!all) pictures.set(p.avatar, (all = new Map()));
  const phase = Math.floor((tracks.get(p)?.dist ?? 0) / WHEEL_STEP) % PHASES;
  const key = `${dir}${phase}${p.look.shirt}${p.look.skin}`;
  let one = all.get(key);
  if (!one) {
    const tex = cartTexture(p.avatar.tex[dir][0], dir, phase, p.look.shirt, p.look.skin);
    all.set(key, (one = { tex, canvas: toCanvas(tex) }));
  }
  return one;
}

// ------------------------------------------------------------------ your own cockpit
// You sit low in the cart and look over its nose. Rows below are rows of a 180-row picture (at the usual height one picture row is
// one art pixel): the nose from row 112 to the dash at 136, the front wheels beside it, the bodywork rim from row 140 at the
// screen's own corners, the steering wheel at row 146. Everything is anchored to the middle or to a corner of the screen, so any
// width works, and a dark fill under row 140 makes sure no floor ever shows there. The cockpit never moves with the mouse (the
// view's up and down is limited in a cart instead, see src/look.ts); only a tremble of one row and a lean of three columns do.

/** Picture row where the cockpit's texture starts (its first art row); it reaches the bottom of the picture, row 180. */
const TOP_ROW = 108;
const COCKPIT_ROWS = 72;
const COCKPIT_H = COCKPIT_ROWS;
/** The middle piece (nose and dash) is this wide, in art pixels; the middle of the screen is its column `MID`. */
const COCKPIT_W = 260;
const MID = COCKPIT_W / 2;
/** The steering wheel turns in this many steps to each side, up to this far. */
const STEER_STEPS = 8;
const STEER_MAX = 1.1;
const WHEEL_W = 260;
const WHEEL_H = 62;
/** The steering wheel's picture starts at this picture row (its centre is at row 146). */
const WHEEL_ROW = 124;
const WHEEL_CY = 146 - WHEEL_ROW;
/** The bodywork rims: this many art pixels wide, with 4 more beyond the screen's edge for the lean. */
const RIM_W = 88;
const RIM_OVER = 4;
const RIM_ROW = 128;
const RIM_H = TOP_ROW + COCKPIT_H - RIM_ROW;
/** Front wheel pictures: 5 turns, centred this far from the middle. */
const FW_W = 26;
const FW_H = 26;
const FW_ROW = 110;
const FW_X = 62;
export const FRONT_TURNS = 2;
/** The speed gauge: where its middle is (columns from the middle of the screen, picture row), its size and how many needle pictures. */
const GAUGE_X = -57;
const GAUGE_Y = 147;
const GAUGE_R = 8;
const NEEDLES = 16;
/** The lamp on the dash, right of the wheel. */
const LAMP_X = 62;
const LAMP_Y = 143;
/** The most the cockpit leans against a turn (columns), and the speed from which it trembles (tiles a second). */
export const COCKPIT_LEAN = 3;
export const TREMBLE_SPEED = 3;

const DASH = pack(rgb('#24242d'));
const DASH_MID = pack(rgb('#33343f'));
const DASH_LIGHT = pack(rgb('#4d4f60'));
const DASH_EDGE = pack(rgb('#8c90a8'));
const DASH_HEX = '#24242d';
const SHADOW = pack(rgb('#1b1b23'));
const STRIPE_EDGE = pack(rgb('#c4c6d0'));
const NEEDLE = pack(rgb('#ff5a4d'));
const RUBBER = pack(rgb('#17161c'));
const RUBBER_MID = pack(rgb('#4a4c5d'));
const RUBBER_LIGHT = pack(rgb('#8b8ea5'));

const near = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

interface CockpitPaint extends Paint { mid: number; deep: number; sleeve: number; sleeveLight: number; sleeveDark: number; cuff: number }
/** The shirt's colour as paint, kept readable: a very dark shirt is lifted a little and a very light one toned down, so the shades and the outline still show. */
function cockpitPaint(shirt: string, skin: string): CockpitPaint {
  let c = rgb(HEX.test(shirt) ? shirt : '#e5484d');
  const lum = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
  if (lum < 0.26) c = mix(c, [255, 255, 255], (0.26 - lum) / (1 - lum));
  else if (lum > 0.72) c = mix(c, [0, 0, 0], 1 - 0.72 / lum);
  const light = mix(c, [255, 255, 255], 0.4), dark = mix(c, [0, 0, 0], 0.35);
  const grey = (0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]), sleeve = mix(mix(c, [grey, grey, grey], 0.45), [0, 0, 0], 0.4);
  return {
    main: pack(c), light: pack(light), dark: pack(dark), mid: pack(mix(c, dark, 0.5)), deep: pack(mix(dark, [0, 0, 0], 0.4)),
    skin: paintOf('#000000', skin).skin,
    sleeve: pack(sleeve), sleeveLight: pack(mix(sleeve, [255, 255, 255], 0.3)), sleeveDark: pack(mix(sleeve, [0, 0, 0], 0.35)), cuff: pack(mix(sleeve, [255, 255, 255], 0.65)),
  };
}

/** A "7", 3 x 5, for the number plate. */
const SEVEN = ['###', '..#', '.#.', '.#.', '.#.'];

/** The front of the cart as its driver sees it: the curved nose with its stripe, panel line and number plate, the bumper, the arms for the wheels and the dash. Pure. */
export function cockpitTexture(shirt: string): Texture {
  const c = cockpitPaint(shirt, ''), p = new Pixels(COCKPIT_W, COCKPIT_H), y0 = (row: number) => row - TOP_ROW;
  for (const side of [-1, 1]) p.line(METAL_DARK, MID + side * 54, y0(124), MID + side * 36, y0(128), 2); // the arms that carry the wheels
  for (let row = 112; row <= 142; row++) { // the nose: narrow at the tip, wide at the dash, sides curved
    const t = (row - 112) / 24, half = 14 + 56 * (1 - (1 - Math.min(1, t)) ** 1.35) + Math.max(0, t - 1) * 50, y = y0(row);
    const x0 = Math.round(MID - half), x1 = Math.round(MID + half), stripe = Math.max(1, Math.round(half * 0.13));
    for (let x = x0; x < x1; x++) {
      const f = Math.abs(x + 0.5 - MID) / half, d = Math.abs(x + 0.5 - MID);
      let col: number;
      if (d < stripe) col = WHITE;
      else if (d < stripe + 1) col = STRIPE_EDGE;
      else if (f < 0.34 + stripe / half * 0.2 && d < stripe + 3) col = c.light; // the bright ridge beside the stripe
      else if (f < 0.5) col = c.main;
      else if (f < 0.74) col = c.mid;
      else col = c.dark;
      if (row < 115 && f < 0.85) col = col === c.dark ? c.mid : c.light; // the lit top edge at the tip
      if (Math.abs(f - 0.5) < 0.03 && (x + row) % 2 === 0) col = col === c.main ? c.mid : col; // soft border between shades
      if (Math.abs(f - 0.74) < 0.03 && (x + row) % 2 === 0) col = col === c.mid ? c.dark : col;
      p.dot(col, x, y);
    }
  }
  for (let x = 0; x < COCKPIT_W; x++) { // a panel line across the nose, bending back toward the sides
    const d = Math.abs(x + 0.5 - MID), t = (126 - 112) / 24, half = 14 + 56 * (1 - (1 - t) ** 1.35);
    if (d < half - 1) p.dot(c.deep, x, y0(Math.round(126 + 2.5 * (d / half) ** 2)));
  }
  p.oval(INK, MID, y0(120), 6.5, 6.5); // the round number plate with its 7
  p.oval(WHITE, MID, y0(120), 5.5, 5.5);
  SEVEN.forEach((line, j) => [...line].forEach((ch, i) => { if (ch === '#') p.dot(INK, MID - 1 + i, y0(118) + j); }));
  p.rect(HUB, MID - 16, y0(110), 32, 1); // the bumper at the tip
  p.rect(METAL, MID - 16, y0(111), 32, 2);
  p.rect(METAL_DARK, MID - 16, y0(113), 32, 1);
  p.outlined();
  const dash = new Pixels(COCKPIT_W, COCKPIT_H);
  for (let row = 136; row < TOP_ROW + COCKPIT_H; row++) { // the dash: a dark panel, shoulders widening beneath the rims
    const half = 74 + Math.max(0, row - 137) * 4, x0 = Math.max(0, MID - half), y = y0(row);
    dash.rect(row === 136 ? DASH_EDGE : row === 137 ? DASH_LIGHT : row < 141 ? DASH_MID : DASH, x0, y, Math.min(COCKPIT_W, MID + half) - x0, 1);
  }
  p.over(dash.outlined(), 0, 0);
  const gx = MID + GAUGE_X, gy = y0(GAUGE_Y); // the speed gauge: a pale face with ticks in a dark bezel
  p.oval(RUBBER, gx, gy, GAUGE_R + 1.5, GAUGE_R + 1.5);
  p.oval(HUB, gx, gy, GAUGE_R, GAUGE_R);
  p.oval(METAL, gx, gy + 1, GAUGE_R - 1.5, GAUGE_R - 2.5, 0.6);
  for (let i = 0; i <= 6; i++) {
    const a = (150 + (i / 6) * 240) * (Math.PI / 180);
    p.dot(RUBBER, gx + Math.cos(a) * (GAUGE_R - 2), gy + Math.sin(a) * (GAUGE_R - 2));
  }
  const lx = MID + LAMP_X, ly = y0(LAMP_Y); // the lamp
  p.oval(RUBBER, lx, ly, 3.5, 3.5);
  p.oval(LAMP, lx, ly, 2.5, 2.5);
  p.dot(WHITE, lx - 1, ly - 1);
  p.rect(DASH_MID, MID + 36, y0(151), 26, 1); // a vent
  p.rect(DASH_MID, MID + 36, y0(153), 26, 1);
  return { w: p.w, h: p.h, data: p.data };
}

/** The gauge's needle for `speed` (tiles a second), on its own so it moves without repainting the dash. Pure. */
export function needleTexture(speed: number, top = CART_TOP_SPEED): Texture {
  const size = GAUGE_R * 2 + 4, p = new Pixels(size, size), mid = size / 2;
  const a = (150 + near(speed / top, 0, 1) * 240) * (Math.PI / 180);
  p.line(NEEDLE, mid + Math.cos(a) * 0.5, mid + Math.sin(a) * 0.5, mid + Math.cos(a) * (GAUGE_R - 2.5), mid + Math.sin(a) * (GAUGE_R - 2.5));
  p.oval(RUBBER, mid, mid, 1.5, 1.5);
  return { w: size, h: size, data: p.data };
}

/** The picture a needle for `speed` is drawn from: one of `NEEDLES`. */
export const needleStep = (speed: number) => Math.round(near(speed / CART_TOP_SPEED, 0, 1) * (NEEDLES - 1));

/**
 * A front wheel, small and far away, as a tyre seen from behind: rounded shoulders, a lighter band along the top, darker sides and
 * tread grooves that bend with the curve. `turn` -2 to 2 (negative: to the left) narrows the tread and shows the side, with rim and hub. Pure.
 */
export function frontWheelTexture(turn: number): Texture {
  const p = new Pixels(FW_W, FW_H), n = Math.round(near(turn, -FRONT_TURNS, FRONT_TURNS)), k = Math.abs(n), face = k * 3;
  const tread = 20 - k * 3, x0 = Math.round((FW_W - tread - face) / 2) + (n > 0 ? face : 0), y0 = 1, h = 22;
  const tyre = (ox: number, w: number, side: 'none' | 'l' | 'r') => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const cx = x < 5 ? 5 - x : x >= w - 5 ? x - (w - 6) : 0, cy = y < 5 ? 5 - y : y >= h - 2 ? y - (h - 3) : 0;
        const r = y < 5 ? 5 : 2;
        if (cx > 0 && cy > 0 && (cx - 0.5) ** 2 + (cy - 0.5) ** 2 > r * r * 0.9) continue; // rounded shoulders
        const edge = Math.min(x, w - 1 - x);
        const bend = Math.round(((x + 0.5 - w / 2) / (w / 2)) ** 2 * 2.5); // the grooves bend down toward the sides
        let col = edge < 3 && side === 'none' || (side === 'l' && x < 2) || (side === 'r' && x >= w - 2) ? RUBBER : RUBBER_MID;
        if (y < 3 + Math.round(bend / 2)) col = RUBBER_LIGHT;
        else if ((y - 3 - bend) % 4 === 0) col = RUBBER;
        if (y >= h - 3) col = RUBBER;
        p.dot(col, ox + x, y0 + y);
      }
    }
  };
  tyre(x0, tread, k ? (n > 0 ? 'l' : 'r') : 'none');
  if (k) { // the side you see, the one the wheel turns away from: dark rubber with a rim and a hub
    const fx = n > 0 ? x0 - face : x0 + tread;
    for (let y = 1; y < h - 1; y++) for (let x = 0; x < face; x++) p.dot(y < 3 ? RUBBER_MID : RUBBER, fx + x, y0 + y);
    p.oval(METAL, fx + face / 2, y0 + 11, Math.max(1.5, face / 2 - 0.3), 6);
    p.oval(METAL_DARK, fx + face / 2, y0 + 11.5, Math.max(1, face / 2 - 1), 4.5);
    p.dot(HUB, fx + face / 2 - 0.5, y0 + 10);
    p.dot(HUB, fx + face / 2 - 0.5, y0 + 11);
  }
  p.outlined();
  return { w: p.w, h: p.h, data: p.data };
}

/**
 * One bodywork rim, as the left one when `right` is false: a light rolled edge, a white stripe along it, four shades going down with a
 * little dithering at the borders, a panel line, two bolts. Comes up from the screen's corner. Pure.
 */
export function rimTexture(shirt: string, right = false): Texture {
  const c = cockpitPaint(shirt, ''), p = new Pixels(RIM_W, RIM_H, right), span = RIM_W - RIM_OVER - 2;
  const edgeAt = (x: number) => {
    const u = near((x - RIM_OVER) / span, 0, 1), shoulder = Math.max(0, x - (RIM_W - 9)); // the inner end rounds off toward the dash
    return Math.round(140 - 8 * u ** 2.6 + shoulder * shoulder * 0.12) - RIM_ROW;
  };
  for (let x = 0; x < RIM_W - 1; x++) {
    const edge = edgeAt(x);
    for (let y = edge; y < RIM_H; y++) {
      const d = y - edge, dither = (x + y) % 2 === 0;
      let col: number;
      if (d < 2) col = c.light; // the rolled edge
      else if (d < 9) col = d >= 8 && dither ? c.mid : c.main;
      else if (d < 17) col = d <= 9 && dither ? c.main : d >= 16 && dither ? c.dark : c.mid;
      else col = d <= 17 && dither ? c.mid : c.dark;
      if (d === 4 || d === 5) col = d === 4 ? WHITE : STRIPE_EDGE; // the stripe follows the edge
      if (d === 13 && x > 8 && x < RIM_W - 12) col = c.deep; // the panel line
      p.dot(col, x, y);
    }
    if (x > RIM_W - 3) for (let y = edge; y < RIM_H; y++) p.dot(c.dark, x, y); // the inner seam
  }
  for (const bx of [RIM_OVER + 14, RIM_OVER + 52]) { // two bolts below the stripe
    const y = edgeAt(bx) + 9;
    p.rect(METAL, bx, y, 2, 2);
    p.dot(HUB, bx, y);
    p.dot(c.deep, bx + 1, y + 2);
  }
  p.outlined();
  return { w: p.w, h: p.h, data: p.data };
}

/**
 * The steering wheel, seen at a slant, with both hands on it and the sleeves coming from the lower corners, turned by `angle`
 * (radians, clockwise); the dash gets a soft shadow of it. Pure.
 */
export function steeringTexture(angle: number, shirt: string, skin: string): Texture {
  const c = cockpitPaint(shirt, skin), p = new Pixels(WHEEL_W, WHEEL_H), cx = WHEEL_W / 2, cy = WHEEL_CY, rx = 34, ry = 20, t = 4;
  const at = (a: number, d = 1) => [cx + Math.cos(a + angle) * rx * d, cy + Math.sin(a + angle) * ry * d] as const;
  const dashRow = 138 - WHEEL_ROW; // the shadow falls on the dash only
  const sh = new Pixels(WHEEL_W, WHEEL_H); // the shadow on the dash, under everything else
  const shade = (col: number, ox: number, oy: number, ex: number, ey: number) => {
    for (let y = Math.max(dashRow, Math.floor(oy - ey)); y <= oy + ey; y++) for (let x = Math.floor(ox - ex); x <= ox + ex; x++) {
      if (((x + 0.5 - ox) / ex) ** 2 + ((y + 0.5 - oy) / ey) ** 2 <= 1) sh.dot(col, x, y);
    }
  };
  shade(SHADOW, cx, cy + 7, rx + 3, ry + 1);
  const hands = [-1, 1].map((side) => {
    const a = (side < 0 ? Math.PI + 0.12 : -0.12) + angle * 0.3; // hands shuffle: they stay near nine and three while the wheel turns
    return [side, cx + Math.cos(a) * rx, cy + Math.sin(a) * ry] as const;
  });
  for (const [, x, y] of hands) shade(SHADOW, x + 1, y + 8, 8, 6);
  p.line(RUBBER, cx - 2, cy, cx - 2, cy + 22, 5); // the column
  for (const a of [Math.PI, 0, Math.PI / 2]) { // three spokes
    const [x, y] = at(a, 0.82);
    p.line(RUBBER_MID, cx, cy, x, y, 3);
    p.line(RUBBER_LIGHT, cx, cy - 1, x, y - 1, 1);
  }
  for (let y = Math.floor(cy - ry); y <= cy + ry; y++) { // the thick rim
    for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
      const o = ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2;
      const i = ((x + 0.5 - cx) / (rx - t * 1.2)) ** 2 + ((y + 0.5 - cy) / (ry - t)) ** 2;
      if (o > 1 || i <= 1) continue;
      p.dot(y + 0.5 < cy - ry * 0.45 && o > 0.62 ? RUBBER_LIGHT : y + 0.5 > cy + ry * 0.35 ? RUBBER : RUBBER_MID, x, y);
    }
  }
  const [mx, my] = at(-Math.PI / 2); // a dab of the paint colour at the top, so you see it turn
  p.rect(c.main, mx - 2, my - 1, 5, 3);
  p.oval(RUBBER, cx, cy, 8, 6);
  p.oval(c.main, cx, cy, 7, 5);
  p.oval(c.light, cx, cy - 1.5, 4, 2.2);
  p.outlined();
  const arms = new Pixels(WHEEL_W, WHEEL_H), skinDark = pack(mix(rgb(HEX.test(skin) ? skin : '#e8b48c'), [0, 0, 0], 0.3));
  for (const [side, x, y] of hands) {
    const ex = cx + side * 200, ey = cy + 78; // the sleeve runs on, down and out, past the corner of the screen
    const len = Math.hypot(ex - x, ey - y), ux = (ex - x) / len, uy = (ey - y) / len, px = -uy, py = ux;
    arms.line(c.sleeveDark, x, y + 3, ex, ey, 12);
    arms.line(c.sleeve, x, y + 1, ex, ey - 2, 9);
    arms.line(c.sleeveLight, x - side * 2, y - 1, ex, ey - 5, 2);
    const fold = [x + ux * 24, y + uy * 24]; // one fold across the sleeve
    arms.line(c.sleeveDark, fold[0] - px * 4, fold[1] - py * 4, fold[0] + px * 4, fold[1] + py * 4 - 1, 2);
    const cuff = [x + ux * 7, y + uy * 7 + 3]; // the cuff at the wrist
    arms.line(c.cuff, cuff[0] - px * 5.5, cuff[1] - py * 5.5, cuff[0] + px * 5.5, cuff[1] + py * 5.5, 3);
    const hx = Math.round(x), hy = Math.round(y - 3);
    arms.oval(c.skin, hx, hy, 6, 5); // the fist round the rim
    for (let f = 0; f < 4; f++) arms.rect(skinDark, hx - 4 + f * 2.2, hy + 1, 1, 4); // the fingers
    arms.oval(c.skin, hx - side * 4, hy - 4, 2.6, 2.2); // the thumb, over the top
    arms.dot(skinDark, hx - side * 4, hy - 2);
  }
  const out = new Pixels(WHEEL_W, WHEEL_H).over(sh, 0, 0).over(p, 0, 0).over(arms.outlined(), 0, 0);
  return { w: out.w, h: out.h, data: out.data };
}

const cockpits = new Map<string, HTMLCanvasElement>();
function cockpitPart(key: string, make: () => Texture): HTMLCanvasElement {
  let c = cockpits.get(key);
  if (!c) {
    if (cockpits.size > 120) cockpits.clear(); // after many changes of shirt
    cockpits.set(key, (c = toCanvas(make())));
  }
  return c;
}

/** Where the cockpit's top edge is (px) in a picture `h` high: always the same, whatever way you look. Pure. */
export function cockpitTop(h: number): number {
  return Math.round(h - COCKPIT_ROWS * (h / 180));
}

/** One piece of the cockpit: what to draw (`key` names it) and where, in picture pixels. */
export interface CockpitPart { key: string; x: number; y: number; w: number; h: number; make: () => Texture }
export interface CockpitView { shirt: string; skin: string; steer: number; speed: number; now: number; still: boolean }

/**
 * The cockpit for a picture `w` x `h`: a dark fill from row 140 down (so no floor shows there, whatever the width) and the pieces in
 * drawing order. At speed it trembles by at most one row and leans up to three columns toward the turn (so you lean against it);
 * `still` has neither. It never moves with the mouse. Pure.
 */
export function cockpitParts(w: number, h: number, v: CockpitView): { fill: { x: number; y: number; w: number; h: number }; parts: CockpitPart[] } {
  const size = h / 180, { shirt, skin } = v;
  const fast = !v.still && v.speed > TREMBLE_SPEED;
  const shake = fast && Math.floor(v.now / 55) % 2 ? 1 : 0; // rows
  const lean = v.still ? 0 : Math.round(near(v.steer, -1, 1) * near(v.speed / 4, 0, 1) * COCKPIT_LEAN); // columns
  const top = cockpitTop(h) + Math.round(shake * size), dx = Math.round(lean * size), mid = Math.round(w / 2) + dx;
  const at = (row: number) => top + Math.round((row - TOP_ROW) * size);
  const step = Math.round(near(v.steer, -1, 1) * STEER_STEPS), turn = Math.round(near(v.steer, -1, 1) * FRONT_TURNS);
  const part = (key: string, x: number, y: number, tw: number, th: number, make: () => Texture): CockpitPart => ({ key, x, y, w: Math.round(tw * size), h: Math.round(th * size), make });
  const parts = [
    part(`fwl${turn}`, mid + Math.round((-FW_X - FW_W / 2) * size), at(FW_ROW), FW_W, FW_H, () => frontWheelTexture(turn)),
    part(`fwr${turn}`, mid + Math.round((FW_X - FW_W / 2) * size), at(FW_ROW), FW_W, FW_H, () => frontWheelTexture(-turn)),
    part(`nose${shirt}`, mid - Math.round(MID * size), top, COCKPIT_W, COCKPIT_H, () => cockpitTexture(shirt)),
    part(`needle${needleStep(v.speed)}`, mid + Math.round((GAUGE_X - GAUGE_R - 2) * size), at(GAUGE_Y - GAUGE_R - 2), GAUGE_R * 2 + 4, GAUGE_R * 2 + 4, () => needleTexture((needleStep(v.speed) / (NEEDLES - 1)) * CART_TOP_SPEED)),
    part(`rimL${shirt}`, dx - Math.round(RIM_OVER * size), at(RIM_ROW), RIM_W, RIM_H, () => rimTexture(shirt, false)),
    part(`rimR${shirt}`, w - Math.round((RIM_W - RIM_OVER) * size) + dx, at(RIM_ROW), RIM_W, RIM_H, () => rimTexture(shirt, true)),
    part(`wheel${step}${shirt}${skin}`, mid - Math.round(WHEEL_W / 2 * size), at(WHEEL_ROW), WHEEL_W, WHEEL_H, () => steeringTexture((step / STEER_STEPS) * STEER_MAX, shirt, skin)),
  ];
  const y = at(140);
  return { fill: { x: 0, y, w, h: Math.max(0, h - y) }, parts };
}

/** Draws your own cart over the first-person picture (`w` x `h`); `now` is a steady clock (ms). */
export function drawCockpit(ctx: CanvasRenderingContext2D, w: number, h: number, p: Player, now = 0, still = false) {
  const steer = tracks.get(p)?.steer ?? 0, speed = cartSpeedOf(p);
  const { fill, parts } = cockpitParts(w, h, { shirt: p.look.shirt, skin: p.look.skin, steer, speed, now, still });
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = DASH_HEX;
  ctx.fillRect(fill.x, fill.y, fill.w, fill.h);
  for (const q of parts) ctx.drawImage(cockpitPart(q.key, q.make), q.x, q.y, q.w, q.h);
}

/** How fast someone in a cart is going (tiles a second), as followed by `stepCarts`. */
export function cartSpeedOf(p: Player): number {
  const t = tracks.get(p);
  return t && t.on ? Math.hypot(t.vx, t.vy) : 0;
}

/** Your view in a cart: tilted this far down (about 6 degrees), added to where you look. */
export const CART_TILT = (6 * Math.PI) / 180;
/** The field of view's half-width (the camera plane) grows by this much at top speed. */
export const CART_WIDEN = 0.1;
/** The camera plane for someone in a cart: `base` standing, widening smoothly with `wide` (0 to 1, see `cartWide`). Pure. */
export const cartPlane = (base: number, wide: number): number => base + CART_WIDEN * near(wide, 0, 1);
/** How wide the view has opened for this person (0 to 1): follows their speed smoothly; 0 with less motion or when not in a cart. */
export function cartWide(p: Player): number {
  return tracks.get(p)?.wide ?? 0;
}

// ------------------------------------------------------------------ wheels, tyre marks and dust

/** How far a cart goes (tiles) for the next picture of its wheels. */
const WHEEL_STEP = 0.16;
/** Sliding sideways this fast, while going this fast, leaves marks and dust (tiles a second). */
const DRIFT_SLIP = 1.5;
const DRIFT_SPEED = 2.5;
const MARK_MS = 5000;
const MARK_STEP = 0.1;
const MARKS_MAX = 600;
const DUST_MS = 650;
const DUST_EVERY_MS = 45;
const DUST_MAX = 160;
/** The rear wheels, from the middle of the cart (tiles): behind it and to each side. */
const REAR = 0.3;
const SIDE = 0.27;
/** More than this in one frame (tiles) is not driving: the server put them somewhere else. */
const PLACED = 1.5;

export interface TyreMark { x0: number; y0: number; x1: number; y1: number; at: number }
export interface Dust { x: number; y: number; vx: number; vy: number; at: number }

interface Track {
  on: boolean;
  x: number;
  y: number;
  a: number;
  vx: number;
  vy: number;
  dist: number;
  /** How far the steering wheel is turned, -1 to 1. */
  steer: number;
  /** How far the view has opened with speed, 0 to 1. */
  wide: number;
  /** Where each rear wheel's mark goes on from, while one is being made. */
  wheels: [number, number, number, number] | null;
  dustAt: number;
}
const tracks = new WeakMap<Player, Track>();
let marks: TyreMark[] = [];
let dust: Dust[] = [];
let last = 0;

function puff(x: number, y: number, vx: number, vy: number, now: number) {
  if (dust.length < DUST_MAX) dust.push({ x, y, vx, vy, at: now });
}

/** Follows everyone in a cart for a frame at `now` (ms, a steady clock): their wheels, marks and dust. `still`: less motion, so neither. */
export function stepCarts(people: readonly Player[], now: number, still: boolean): void {
  const dt = Math.min(0.1, Math.max(0, now - last) / 1000);
  last = now;
  if (marks.length) marks = marks.filter((m) => now - m.at < MARK_MS);
  if (dust.length) dust = dust.filter((d) => now - d.at < DUST_MS);
  if (still) marks = dust = [];
  for (const p of people) {
    const on = !!p.cart;
    let t = tracks.get(p);
    if (!t) tracks.set(p, (t = { on, x: p.x, y: p.y, a: p.a, vx: 0, vy: 0, dist: 0, steer: 0, wide: 0, wheels: null, dustAt: 0 }));
    const dx = p.x - t.x, dy = p.y - t.y, moved = Math.hypot(dx, dy);
    if (on !== t.on) {
      t.on = on;
      if (!still) for (let i = 0; i < 10; i++) puff(p.x, p.y, Math.cos(i * 0.628) * 1.1, Math.sin(i * 0.628) * 0.9, now);
    }
    if (on && dt > 0 && moved < PLACED) {
      const ease = 1 - Math.exp(-dt * 25);
      t.vx += (dx / dt - t.vx) * ease;
      t.vy += (dy / dt - t.vy) * ease;
      t.dist += moved;
      const turned = Math.atan2(Math.sin(p.a - t.a), Math.cos(p.a - t.a)) / dt;
      t.steer += (Math.max(-1, Math.min(1, turned / 3)) - t.steer) * (1 - Math.exp(-dt * 10));
      t.wide = still ? 0 : t.wide + (Math.min(1, Math.hypot(t.vx, t.vy) / CART_TOP_SPEED) - t.wide) * (1 - Math.exp(-dt * 3));
      if (!still && Math.hypot(t.vx, t.vy) > DRIFT_SPEED && cartSlip(p.a, t.vx, t.vy) > DRIFT_SLIP) drift(p, t, now);
      else t.wheels = null;
    } else {
      t.vx = t.vy = 0;
      t.wide = still || !on ? 0 : t.wide;
      t.wheels = null;
    }
    t.x = p.x;
    t.y = p.y;
    t.a = p.a;
  }
}

function drift(p: Player, t: Track, now: number) {
  const c = Math.cos(p.a), s = Math.sin(p.a);
  const lx = p.x - c * REAR + s * SIDE, ly = p.y - s * REAR - c * SIDE;
  const rx = p.x - c * REAR - s * SIDE, ry = p.y - s * REAR + c * SIDE;
  if (!t.wheels) t.wheels = [lx, ly, rx, ry];
  const [ax, ay, bx, by] = t.wheels;
  if (Math.hypot(lx - ax, ly - ay) >= MARK_STEP) {
    marks.push({ x0: ax, y0: ay, x1: lx, y1: ly, at: now }, { x0: bx, y0: by, x1: rx, y1: ry, at: now });
    if (marks.length > MARKS_MAX) marks = marks.slice(-MARKS_MAX);
    t.wheels = [lx, ly, rx, ry];
  }
  if (now - t.dustAt >= DUST_EVERY_MS) {
    const left = Math.floor(now / DUST_EVERY_MS) % 2 === 0;
    puff(left ? lx : rx, left ? ly : ry, t.vx * 0.15, t.vy * 0.15, now);
    t.dustAt = now;
  }
}

export const tyreMarks = (): readonly TyreMark[] => marks;
export const cartDust = (): readonly Dust[] => dust;
/** How strong a mark still is (1 to 0): whole at first, gone at the end. */
export const markStrength = (m: TyreMark, now: number) => Math.max(0, Math.min(1, 1.6 * (1 - (now - m.at) / MARK_MS)));
/** A bit of dust `now`: where it is, how high (tiles), and how far through its life (0 to 1). */
export function dustAt(d: Dust, now: number): { x: number; y: number; z: number; t: number } {
  const t = Math.max(0, Math.min(1, (now - d.at) / DUST_MS));
  const gone = (DUST_MS / 1000) * (t - t * t / 2); // slowing down
  return { x: d.x + d.vx * gone, y: d.y + d.vy * gone, z: 0.02 + 0.14 * t, t };
}

/** Top-down: the marks on the floor, under everyone. */
export function drawMarks2D(ctx: CanvasRenderingContext2D, ox: number, oy: number, s: number, k: number, now: number) {
  if (!marks.length) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineWidth = 3 * k;
  ctx.strokeStyle = '#1d1c24';
  for (let level = 1; level <= 4; level++) { // a few strengths, one stroke each
    ctx.globalAlpha = level * 0.085;
    ctx.beginPath();
    for (const m of marks) {
      if (Math.ceil(markStrength(m, now) * 4) !== level) continue;
      ctx.moveTo(ox + m.x0 * s, oy + m.y0 * s);
      ctx.lineTo(ox + m.x1 * s, oy + m.y1 * s);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** Top-down: the dust, over everyone. */
export function drawDust2D(ctx: CanvasRenderingContext2D, ox: number, oy: number, s: number, k: number, now: number) {
  if (!dust.length) return;
  ctx.save();
  ctx.fillStyle = '#e9e2d3';
  for (const d of dust) {
    const at = dustAt(d, now);
    const r = Math.round(2 + 3 * at.t) * k;
    ctx.globalAlpha = 0.75 * (1 - at.t);
    ctx.fillRect(Math.round(ox + at.x * s - r), Math.round(oy + (at.y - at.z) * s - r + k), 2 * r, 2 * r - 2 * k);
    ctx.fillRect(Math.round(ox + at.x * s - r + k), Math.round(oy + (at.y - at.z) * s - r), 2 * r - 2 * k, 2 * r);
  }
  ctx.restore();
}

/** First person: a bit of dust as a small picture that thins out, one for each part of its life. */
const DUST_STAGES = 4;
/** In which order pixels go as it thins out: evenly spread, without stripes. */
const THIN = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const dustPictures: Texture[] = [];
export function dustTexture(t: number): Texture {
  const stage = Math.min(DUST_STAGES - 1, Math.floor(t * DUST_STAGES));
  return (dustPictures[stage] ??= (() => {
    const p = new Pixels(12, 12), light = pack(rgb('#efe9dc')), shade = pack(rgb('#cfc7b6'));
    p.oval(shade, 6, 6, 5.5, 5.5);
    p.oval(light, 5.5, 5, 4, 4);
    for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) if (THIN[(y % 4) * 4 + (x % 4)] < stage * 4) p.data[y * 12 + x] = 0;
    return { w: 12, h: 12, data: p.data };
  })());
}
/** How wide a bit of dust is (tiles). */
export const dustSize = (t: number) => 0.1 + 0.16 * t;
