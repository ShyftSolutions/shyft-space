// How go-carts look, in both views: someone seated in one (four sides, wheels turning), your own cockpit in first person, tyre marks and
// dust. All pictures are painted once, pixel by pixel, and kept. Who sits in one is `Player.cart`; how one drives is in shared/cart.ts.
import { cartSlip } from '../shared/cart';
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

const COCKPIT_W = 200;
const COCKPIT_H = 92;
/** How many of the cockpit's rows show when you look straight ahead; the rest is for looking down. */
const COCKPIT_ROWS = 68;
/** The steering wheel turns in this many steps to each side, up to this far. */
const STEER_STEPS = 8;
const STEER_MAX = 1.1;
const WHEEL_SIZE = 72;

/** The front of the cart as its driver sees it. Pure. */
export function cockpitTexture(shirt: string): Texture {
  const c = paintOf(shirt, ''), p = new Pixels(COCKPIT_W, COCKPIT_H);
  for (const left of [true, false]) { // the front wheels and the rods that turn them
    p.line(METAL_DARK, left ? 46 : 128, 26, left ? 72 : 154, 30, 3);
    const x = left ? 24 : 152;
    p.block(TYRE, x, 10, 24, 34);
    p.block(TYRE, x + 1, 9, 22, 36);
    for (let y = 13; y < 43; y += 5) p.rect(TREAD, x + 5, y, 14, 2);
  }
  for (let y = 6; y < COCKPIT_H; y++) { // the nose, wider toward you
    const half = 20 + (y - 6) * 0.62;
    const x0 = Math.round(100 - half), w = Math.round(half * 2);
    p.rect(c.main, x0, y, w, 1);
    p.rect(c.dark, x0, y, 3, 1);
    p.rect(c.dark, x0 + w - 3, y, 3, 1);
    const stripe = Math.round(half * 0.16);
    p.rect(WHITE, 100 - stripe, y, stripe * 2, 1);
  }
  p.rect(c.light, 80, 6, 40, 2);
  p.rect(METAL, 70, 1, 60, 4); // the bumper
  p.rect(METAL_DARK, 70, 4, 60, 1);
  p.outlined();
  p.block(SEAT, 70, 42, 60, COCKPIT_H - 42); // the dash under the wheel
  p.rect(SEAT_LIGHT, 72, 43, 56, 1);
  return { w: p.w, h: p.h, data: p.data };
}

/** The steering wheel with both hands on it, turned by `angle` (radians, clockwise). Pure. */
export function steeringTexture(angle: number, shirt: string, skin: string): Texture {
  const c = paintOf(shirt, skin), p = new Pixels(WHEEL_SIZE, WHEEL_SIZE), mid = WHEEL_SIZE / 2, r = 25, flat = 0.82;
  const at = (a: number, d: number) => [mid + Math.cos(a + angle) * d, mid - 4 + Math.sin(a + angle) * d * flat] as const;
  for (const a of [0, Math.PI, Math.PI / 2]) { // three spokes
    const [x, y] = at(a, r - 2);
    p.line(METAL, mid - 1, mid - 5, x - 1, y - 1, 3);
  }
  p.oval(SEAT, mid, mid - 4, r, r * flat, 0.8);
  p.oval(SEAT_LIGHT, mid, mid - 4, r - 1, (r - 1) * flat, 0.93);
  p.oval(c.main, mid, mid - 4, 6, 5);
  p.oval(c.light, mid, mid - 5, 3, 2);
  p.outlined();
  const hands = new Pixels(WHEEL_SIZE, WHEEL_SIZE);
  for (const side of [-1, 1]) {
    const [x, y] = at(side < 0 ? Math.PI + 0.15 : -0.15, r - 2);
    hands.line(c.main, x - 4, y + 5, mid + side * 30 - 4, WHEEL_SIZE, 9); // the sleeve
    hands.block(c.skin, Math.round(x - 5), Math.round(y - 5), 10, 10);
  }
  p.over(hands.outlined(), 0, 0);
  return { w: p.w, h: p.h, data: p.data };
}

const cockpits = new Map<string, HTMLCanvasElement>();
function cockpitPart(key: string, make: () => Texture): HTMLCanvasElement {
  let c = cockpits.get(key);
  if (!c) {
    if (cockpits.size > 60) cockpits.clear(); // after many changes of shirt
    cockpits.set(key, (c = toCanvas(make())));
  }
  return c;
}

/** The cockpit lowers by at most this many picture rows (of 180) when you look up, so it never leaves the view. */
const COCKPIT_DROP_MAX = 4;

/** Where the cockpit's top edge is (px) in a picture `h` high; `look` is how far the horizon is below the middle (positive: looking up). Pure. */
export function cockpitTop(h: number, look: number): number {
  const size = h / 180;
  return Math.round(h - COCKPIT_ROWS * size + Math.max(-(COCKPIT_H - COCKPIT_ROWS) * size, Math.min(COCKPIT_DROP_MAX * size, look)));
}

/** Draws your own cart over the first-person picture (`w` x `h`); `look` is how far the horizon is below the middle. */
export function drawCockpit(ctx: CanvasRenderingContext2D, w: number, h: number, look: number, p: Player) {
  const { shirt, skin } = p.look;
  const size = h / 180; // two picture pixels to one of the cockpit's, at the usual height
  const step = Math.round(Math.max(-1, Math.min(1, tracks.get(p)?.steer ?? 0)) * STEER_STEPS);
  const nose = cockpitPart(`nose${shirt}`, () => cockpitTexture(shirt));
  const wheel = cockpitPart(`wheel${step}${shirt}${skin}`, () => steeringTexture((step / STEER_STEPS) * STEER_MAX, shirt, skin));
  const top = cockpitTop(h, look);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(nose, Math.round((w - COCKPIT_W * size) / 2), top, COCKPIT_W * size, COCKPIT_H * size);
  ctx.drawImage(wheel, Math.round((w - WHEEL_SIZE * size) / 2), Math.round(top + 6 * size), WHEEL_SIZE * size, WHEEL_SIZE * size);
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
    if (!t) tracks.set(p, (t = { on, x: p.x, y: p.y, a: p.a, vx: 0, vy: 0, dist: 0, steer: 0, wheels: null, dustAt: 0 }));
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
      if (!still && Math.hypot(t.vx, t.vy) > DRIFT_SPEED && cartSlip(p.a, t.vx, t.vy) > DRIFT_SLIP) drift(p, t, now);
      else t.wheels = null;
    } else {
      t.vx = t.vy = 0;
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
