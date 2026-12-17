// How someone sitting looks, for both views: where their picture goes and the picture itself. Who sits where is worked out in
// shared/seating.ts. The seated picture is made from the standing one (lowered, its middle cropped and its legs bent), so it works
// for built-in characters, outfits and members' own sprite sheets alike. A person's real place is never touched: only `sit` is set.
import type { World } from '../shared/world';
import { turnPoint } from '../shared/layout';
import { SIT_EASE_MS, restStep, whoSits, type Rest, type Seat } from '../shared/seating';
import { hopHeight } from '../shared/jump';
import { makeCanvas, toTexture, type Avatar, type Dir, type Texture } from './art';
import { TILE } from './scale';
import type { Player } from './types';

/** How someone sitting down, sitting or standing up is drawn. The views read these in place of the person's own place and facing. */
export interface Sit {
  seat: Seat;
  /** 0 = standing, 1 = seated. */
  k: number;
  x: number;
  y: number;
  a: number;
  /** Whether the seated picture is shown (from halfway on). */
  seated: boolean;
  /** First person: how far the picture's bottom edge is above the floor (tiles; below it when negative). */
  z: number;
  /** The side first person showed last, as `Player.face3d`. */
  face3d?: Dir;
}

/** The row of a seated picture where the body ends and the legs begin; the head then starts as high in the picture as when standing. */
export const HIP_ROW = 22;
/** The feet of a frame are drawn this many rows above its bottom edge (top-down), as for someone standing. */
const FEET_ROWS = 2;
/** How tall a person's picture is in first person, in tiles. */
const PICTURE_3D = 0.62;
/** Rows of the body that are cropped away (behind the arms, above the waist), and how many rows the legs take. */
const CROP = 3;
const LEG_ROWS = 7;
/** How far the knees come forward, seen from the side (pixels). */
const KNEE = 5;
/** How much lower your own eyes are while you sit, in first person (tiles). */
export const EYE_DROP = 0.07;
/** How far forward of the middle of the seat someone sits (tiles). */
const FORWARD = 0.08;
/** In first person a seated person is in front of their own chair by this much (tiles), except seen from behind: then its back hides them. */
const IN_FRONT = 0.35;

const opaque = (c: number) => c >>> 24 > 127;

function mirrored(t: Texture): Texture {
  const data = new Uint32Array(t.data.length);
  for (let y = 0; y < t.h; y++) for (let x = 0; x < t.w; x++) data[y * t.w + x] = t.data[y * t.w + t.w - 1 - x];
  return { w: t.w, h: t.h, data };
}

/** The seated picture of a standing one, the same size, with the waist at `HIP_ROW`. Pure. */
export function seatedTexture(standing: Texture, dir: Dir): Texture {
  if (dir === 'left') return mirrored(seatedTexture(mirrored(standing), 'right'));
  const { w, h, data: src } = standing;
  const data = new Uint32Array(src.length);
  let feet = h - 1;
  while (feet > 0 && !src.subarray(feet * w, (feet + 1) * w).some(opaque)) feet--;
  const hip = feet - LEG_ROWS + 1;
  const copy = (from: number, to: number) => {
    if (from >= 0 && from < h && to >= 0 && to < h) data.set(src.subarray(from * w, (from + 1) * w), to * w);
  };
  // The head and shoulders come down by the rows cropped out of the body; the waist and hands stay where they are.
  const handRows = 3;
  for (let i = 1; i <= HIP_ROW; i++) copy(i <= handRows ? hip - i : hip - i - CROP, HIP_ROW - i);
  if (dir === 'up') {
    copy(hip, HIP_ROW); // the waist; the legs are in front of the body
    return { w, h, data };
  }
  if (dir === 'down') {
    // Thighs toward the viewer are short: a lap, then the shins and shoes.
    copy(hip, HIP_ROW);
    copy(hip + 1, HIP_ROW + 1);
    for (let i = 0; i < 3; i++) copy(feet - 2 + i, HIP_ROW + 2 + i);
    return { w, h, data };
  }
  // From the side: the thighs are drawn out forward, and the shins and shoes hang from the knees.
  const row = (hip + 1) * w;
  let front = w - 1;
  while (front > 0 && !opaque(src[row + front])) front--;
  const edge = src[row + front];
  for (let i = 0; i < 3; i++) {
    const from = (hip + Math.min(i, 1)) * w, to = (HIP_ROW + i) * w;
    for (let x = 0; x < w; x++) {
      const sx = x < front ? x : x < front + KNEE ? front - 1 : x - KNEE;
      data[to + x] = src[from + sx];
    }
  }
  for (let x = front + 1; x < Math.min(w, front + KNEE); x++) if (!opaque(data[(HIP_ROW - 1) * w + x])) data[(HIP_ROW - 1) * w + x] = edge;
  for (let y = hip + 3; y <= feet; y++) {
    const to = (HIP_ROW + y - hip) * w;
    for (let x = KNEE; x < w; x++) data[to + x] = src[y * w + x - KNEE];
  }
  const under = (HIP_ROW + 3) * w;
  for (let x = 0; x < w; x++) if (!opaque(data[under + x]) && opaque(data[under - w + x])) data[under + x] = edge;
  return { w, h, data };
}

type Seated = Partial<Record<Dir, { tex: Texture; canvas: HTMLCanvasElement }>>;
const pictures = new WeakMap<Avatar, Seated>();

/** The seated picture of an avatar, made once per side. */
function seatedPicture(avatar: Avatar, dir: Dir): { tex: Texture; canvas: HTMLCanvasElement } {
  let all = pictures.get(avatar);
  if (!all) pictures.set(avatar, (all = {}));
  let one = all[dir];
  if (!one) {
    const tex = seatedTexture(avatar.tex[dir][0], dir);
    const [canvas, ctx] = makeCanvas(tex.w, tex.h);
    ctx.putImageData(new ImageData(new Uint8ClampedArray(tex.data.buffer as ArrayBuffer), tex.w, tex.h), 0, 0);
    all[dir] = one = { tex: toTexture(canvas), canvas };
  }
  return one;
}

/** The picture to draw of someone, for the view that wants a canvas and the one that wants a texture. */
export const bodyCanvas = (p: Player, dir: Dir, frame: number): HTMLCanvasElement => (p.sit?.seated ? seatedPicture(p.avatar, dir).canvas : p.avatar.frames[dir][frame]);
export const bodyTexture = (p: Player, dir: Dir, frame: number): Texture => (p.sit?.seated ? seatedPicture(p.avatar, dir).tex : p.avatar.tex[dir][frame]);

/** How much nearer than their place someone's picture counts in first person, so their own chair does not cover their lap. */
export const inFront = (p: Player, dir: Dir): number => (p.sit?.seated && dir !== 'up' ? IN_FRONT * p.sit.k : 0);
/** How much lower this person's own eyes are, in tiles. */
export const eyeDrop = (p: Player): number => EYE_DROP * (p.sit?.k ?? 0);

/** Top-down: how many pixels below the middle of the seat the waist is drawn, so the body meets the seat (or the chair's back) as that view draws it. */
export function waistBelow(seat: Seat): number {
  const { item, obj } = seat.object;
  if (!item.id.startsWith('item:')) return item.id === 'sofa' ? (seat.rot === 2 ? 3 : 1) : seat.rot === 2 ? 5 : seat.rot === 0 ? -3 : 1;
  // Furniture made from parts is drawn half a pixel higher per pixel of height (src/item2d.ts).
  const onSeat = Math.round(5 - seat.z * TILE * 0.5);
  if (seat.rot !== 2) return onSeat;
  // Seen from behind, the body ends where the top of the chair's back begins.
  const [fw, fd] = item.footprint;
  let back = onSeat;
  for (const b of item.model) {
    if (b.z + b.h <= seat.z + 0.05) continue;
    const top = Math.min(turnPoint(b.x, b.y, fw, fd, obj.rot)[1], turnPoint(b.x + b.w, b.y + b.d, fw, fd, obj.rot)[1]);
    if (top > 0.5) back = Math.min(back, Math.round((top - 0.5) * TILE - (b.z + b.h) * TILE * 0.5));
  }
  return back;
}

/** First person: how high the waist is. People are small next to the chairs, so they sink into the seat a little. */
export const waistHeight = (seatZ: number): number => (seatZ > 0.45 ? seatZ - 0.05 : Math.min(0.2, Math.max(0.08, seatZ - 0.08)));

const rests = new WeakMap<Player, Rest>();
const ease = (t: number) => t * t * (3 - 2 * t);
/** How far into sitting down each person is, before easing. */
const progress = new WeakMap<Sit, number>();

export interface SeatingOptions {
  /** Rounds are being played in the office: nobody is shown sitting, its players or anyone else. */
  match: boolean;
  /** Who is in a match, its lobby and its end included: they stand, and after it until they have walked. */
  playing(id: string): boolean;
  /** Less motion: no ease, seated or standing at once. */
  still: boolean;
}

/** People who played in a match and have not walked since: they are put back where they were, which may be a chair. */
const played = new WeakSet<Player>();

let last = 0;

/** Works out who sits, and how everyone is drawn, for a frame at `now` (ms, a steady clock). Call it once a frame before drawing. */
export function stepSeating(people: readonly Player[], world: World, now: number, { match, playing, still }: SeatingOptions): void {
  const dt = Math.max(0, now - last);
  last = now;
  const resting: { id: string; rest: Rest }[] = [];
  for (const p of people) {
    if (playing(p.id)) played.add(p);
    else if (p.moving) played.delete(p);
  }
  const never = (p: Player) => match || played.has(p) || !!p.cart; // someone in a go-cart has their own seat
  for (const p of people) {
    const rest = restStep(rests.get(p), { x: p.x, y: p.y, moving: p.moving || hopHeight(p.jumpAt, Date.now()) > 0 || never(p) }, now);
    rests.set(p, rest);
    resting.push({ id: p.id, rest });
  }
  const seats = whoSits(world, resting, now);
  for (const p of people) {
    const seat = seats.get(p.id);
    if (seat && p.sit?.seat.id !== seat.id) p.sit = { seat, k: 0, x: p.x, y: p.y, a: p.a, seated: false, z: 0 };
    else if (seat && p.sit) p.sit.seat = seat; // the office was changed around them
    const sit = p.sit;
    if (!sit) continue;
    const step = still ? 1 : dt / SIT_EASE_MS;
    const t = Math.min(1, Math.max(0, (progress.get(sit) ?? 0) + (seat ? step : -step)));
    progress.set(sit, t);
    if (t === 0 && !seat || never(p)) {
      p.sit = undefined;
      continue;
    }
    place(sit, p, ease(t));
  }
}

function place(sit: Sit, p: Player, k: number): void {
  const { seat } = sit;
  sit.k = k;
  sit.seated = k >= 0.5;
  sit.a = sit.seated ? seat.a : p.a;
  const x = seat.x + Math.cos(seat.a) * FORWARD, y = seat.y + Math.sin(seat.a) * FORWARD;
  sit.x = p.x + (x - p.x) * k;
  sit.y = p.y + (y - p.y) * k;
  sit.z = (waistHeight(seat.z) - ((TILE - HIP_ROW) / TILE) * PICTURE_3D) * k;
}

/** Top-down: where someone's picture goes, as the place (in tiles) their feet would be at if they stood. */
export function drawnAt(p: Player): { x: number; y: number } {
  const { sit } = p;
  if (!sit) return p;
  const { seat, k } = sit;
  // The waist is at HIP_ROW of a frame whose feet line is FEET_ROWS from its bottom edge.
  const y = seat.y + (waistBelow(seat) + TILE - FEET_ROWS - HIP_ROW) / TILE;
  return { x: p.x + (seat.x - p.x) * k, y: p.y + (y - p.y) * k };
}
