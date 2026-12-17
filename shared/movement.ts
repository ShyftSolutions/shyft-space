/** How fast a body walks, in tiles per second. The server's speed check (in a match or not) uses the same numbers. */
export const WALK_SPEED = 3.6;
/** The multiplier while Shift is held. */
export const RUN_MULT = 1.8;

/**
 * The server checks how far each move goes, in a match or not, against a distance allowance: it fills at one and a half
 * times running speed per second of server time and holds at most one second of that plus 0.3 tiles (about 10 tiles).
 * Each accepted move spends its length from the last accepted position; a refused move spends nothing. Messages that
 * arrive in bunches (jitter, a hiccup, a 1.5 s stall) still pass, while a jump across the map does not, and waiting
 * never buys more than about a second of running.
 */
export const ALLOWANCE_RATE = WALK_SPEED * RUN_MULT * 1.5;
/** The most the allowance holds, in tiles. */
export const ALLOWANCE_CAP = ALLOWANCE_RATE + 0.3;

/** Where the last accepted move ended, how many tiles may still be spent, and when that was worked out (ms). */
export interface Allowance {
  x: number;
  y: number;
  tiles: number;
  at: number;
}

/** A full allowance at a place the server put someone (joining, a teleport, the first move of a connection). */
export function freshAllowance(x: number, y: number, now: number): Allowance {
  return { x, y, tiles: ALLOWANCE_CAP, at: now };
}

/** The allowance after a move to `to` at `now`, or null when the move is longer than what is left (it then spends nothing). */
export function spendAllowance(a: Allowance, to: { x: number; y: number }, now: number): Allowance | null {
  const elapsed = Math.max(0, now - a.at) / 1000;
  const tiles = Math.min(ALLOWANCE_CAP, a.tiles + elapsed * ALLOWANCE_RATE);
  const length = Math.hypot(to.x - a.x, to.y - a.y);
  if (length > tiles) return null;
  return { x: to.x, y: to.y, tiles: tiles - length, at: Math.max(now, a.at) };
}
