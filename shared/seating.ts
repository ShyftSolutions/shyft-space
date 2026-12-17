// Sitting is purely for show, like a jump: someone who has stood still at a chair for a moment is drawn sitting on it. Every page
// works it out by itself from where people are and the office. Nobody's real place changes, so collision, who is near whom, desks
// and private rooms are untouched, and nothing is sent or saved.
//
// The rule: a chair you can walk onto seats whoever stands on its tile. A seat you cannot walk onto (a sofa, an armchair) seats
// whoever stopped right in front of it, or, when its front is taken up (a chair pushed against a table), right beside or behind it.
import { turnPoint, type Rot } from './layout';
import type { World, WorldObject } from './world';

/** How long someone stands still before they sit down (ms). */
export const SIT_AFTER_MS = 500;
/** Sitting down and standing up take this long (ms). */
export const SIT_EASE_MS = 200;
/** How far from the edge of a seat you cannot walk onto counts as right in front of it (tiles); its tile's middle does. */
export const SEAT_REACH = 0.6;
/** A shift smaller than this (tiles) is still standing still. */
const STILL = 0.02;

export interface Seat {
  /** The tile of the seat, as `x,y`: one person per seat. */
  id: string;
  /** The middle of the seat. */
  x: number;
  y: number;
  /** The way it faces: quarter turns (0 = south, 1 = west, 2 = north, 3 = east) and the same as an angle. */
  rot: Rot;
  a: number;
  /** How high the seat itself is above the floor, in tiles. */
  z: number;
  object: WorldObject;
}

/** One way onto a seat: standing on it (`dx` and `dy` are 0) or on the tile that lies that way from it. */
interface Way {
  seat: Seat;
  dx: number;
  dy: number;
}

const FRONT: Record<Rot, readonly [number, number]> = { 0: [0, 1], 1: [-1, 0], 2: [0, -1], 3: [1, 0] };
const ANGLE: Record<Rot, number> = { 0: Math.PI / 2, 1: Math.PI, 2: -Math.PI / 2, 3: 0 };

/** The height of the model at a point of the map: the top of the highest part there. */
function topAt(o: WorldObject, x: number, y: number): number {
  const [fw, fd] = o.item.footprint;
  let top = 0;
  for (const b of o.item.model) {
    const [ax, ay] = turnPoint(b.x, b.y, fw, fd, o.obj.rot);
    const [bx, by] = turnPoint(b.x + b.w, b.y + b.d, fw, fd, o.obj.rot);
    const lx = x - o.x, ly = y - o.y;
    if (lx >= Math.min(ax, bx) && lx <= Math.max(ax, bx) && ly >= Math.min(ay, by) && ly <= Math.max(ay, by)) top = Math.max(top, b.z + b.h);
  }
  return top;
}

function waysIn(w: World): Map<number, Way> {
  const ways = new Map<number, Way>();
  const open = (x: number, y: number) => x >= 0 && y >= 0 && x < w.w && y < w.h && w.block[y * w.w + x] === 0;
  /** The room and desk space a tile is in: nobody is shown on a seat in a place they are not in. */
  const place = (x: number, y: number) => {
    const area = w.areas.find((a) => a.rects.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1));
    const desk = w.desks.find((d) => d.tiles.some((t) => t.x === x && t.y === y));
    return `${area?.id ?? ''}|${desk?.id ?? ''}`;
  };
  const chairs = w.objects.filter((o) => o.item.group === 'chairs' && o.item.facing);
  const around: { way: Way; tile: number }[] = [];
  for (const o of chairs) {
    const rot = o.obj.rot;
    for (let y = o.y; y < o.y + o.d; y++) {
      for (let x = o.x; x < o.x + o.w; x++) {
        if (x < 0 || y < 0 || x >= w.w || y >= w.h) continue;
        const seat: Seat = { id: `${x},${y}`, x: x + 0.5, y: y + 0.5, rot, a: ANGLE[rot], z: topAt(o, x + 0.5, y + 0.5), object: o };
        if (open(x, y)) {
          ways.set(y * w.w + x, { seat, dx: 0, dy: 0 });
          continue;
        }
        const [fx, fy] = FRONT[rot];
        const free = ([dx, dy]: readonly [number, number]) => open(x + dx, y + dy) && place(x + dx, y + dy) === place(x, y);
        const front: [number, number] = [fx, fy];
        const others: [number, number][] = [[-fy, fx], [fy, -fx], [-fx, -fy]];
        for (const [dx, dy] of open(x + fx, y + fy) ? [front].filter(free) : others.filter(free)) {
          around.push({ way: { seat, dx, dy }, tile: (y + dy) * w.w + x + dx });
        }
      }
    }
  }
  // A chair on the very tile wins over one beside it.
  for (const { way, tile } of around) if (!ways.has(tile)) ways.set(tile, way);
  return ways;
}

const cache = new WeakMap<World, Map<number, Way>>();

/** The seat someone standing still at (x, y) sits down on, or null. */
export function seatAt(w: World, x: number, y: number): Seat | null {
  let ways = cache.get(w);
  if (!ways) cache.set(w, (ways = waysIn(w)));
  const tx = Math.floor(x), ty = Math.floor(y);
  if (tx < 0 || ty < 0 || tx >= w.w || ty >= w.h) return null;
  const way = ways.get(ty * w.w + tx);
  if (!way) return null;
  const { seat, dx, dy } = way;
  if (!dx && !dy) return seat;
  return (x - seat.x) * dx + (y - seat.y) * dy - 0.5 <= SEAT_REACH ? seat : null;
}

/** Where someone has been standing still, and since when (ms). */
export interface Rest {
  x: number;
  y: number;
  since: number;
}

/** `rest` a frame later: it starts again with every step. */
export function restStep(rest: Rest | undefined, p: { x: number; y: number; moving: boolean }, now: number): Rest {
  if (rest && !p.moving && Math.hypot(p.x - rest.x, p.y - rest.y) <= STILL) return rest;
  return { x: p.x, y: p.y, since: now };
}

/**
 * Who sits where now, by person id. Two people at one seat: the one nearer its middle has it (the smaller id when that is equal),
 * so every page picks the same one, and the other stays standing.
 */
export function whoSits(w: World, people: readonly { id: string; rest: Rest }[], now: number): Map<string, Seat> {
  const taken = new Map<string, { id: string; seat: Seat; d: number }>();
  for (const { id, rest } of people) {
    if (now - rest.since < SIT_AFTER_MS) continue;
    const seat = seatAt(w, rest.x, rest.y);
    if (!seat) continue;
    const d = Math.hypot(rest.x - seat.x, rest.y - seat.y);
    const has = taken.get(seat.id);
    if (!has || d < has.d || (d === has.d && id < has.id)) taken.set(seat.id, { id, seat, d });
  }
  return new Map([...taken.values()].map((t) => [t.id, t.seat]));
}
