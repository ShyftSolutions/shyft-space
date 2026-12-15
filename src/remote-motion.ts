// How other people move on your screen. The server sends each person's place a few times a second; showing the newest
// one with an easing chase makes them surge. Instead each place is kept with the time it arrived, and the picture is
// drawn DELAY_MS in the past, interpolated between the two places around that moment. Nothing is guessed ahead of the
// newest place: with no newer sample a person stays where they were last seen. All pure: time is passed in.
import { RUN_MULT, WALK_SPEED } from '../shared/movement';
import type { Dir } from './art';

/** How far in the past people are shown (ms): enough to always have a place on each side of the shown moment. */
export const DELAY_MS = 100;
/** How many samples a person keeps. */
export const RING_SIZE = 8;
/** A jump longer than this (tiles) between two samples is a teleport: no glide. */
export const SNAP_TILES = 3;
/** While holding at the newest sample, the last speed is kept this long (ms), so one late packet does not stutter the legs. */
export const HOLD_SPEED_MS = 150;
/** The sender sends at most every 66 ms; two samples further apart than HOLD_SPEED_MS mean they stood still in between. */
export const SEND_INTERVAL_MS = 66;
/** Above this speed (tiles/s) a person counts as walking. */
export const MOVING_SPEED = 0.2;
/** The fastest speed shown to the legs. */
export const MAX_SPEED = WALK_SPEED * RUN_MULT;

/** A person's recent places, oldest first (logically), stored in fixed arrays that are reused. */
export interface Motion {
  /** Sample times (ms), strictly increasing: the receive time, nudged towards an even rhythm while the person keeps sending (see `pushSample`). */
  t: Float64Array;
  x: Float64Array;
  y: Float64Array;
  a: Float64Array;
  /** The sender's own `moving` flag at that sample; it only decides when the speed drops to 0 at a stop. */
  moving: Uint8Array;
  /** Physical index of the oldest sample. */
  head: number;
  count: number;
  /** Speed (tiles/s) over the segment that ends at the newest sample. */
  lastSpeed: number;
  /** When the newest message really arrived (ms); `t` of the newest sample may differ by the jitter that was smoothed away. */
  lastRecv: number;
  /** The rhythm of sending (ms) as learned from the last messages. */
  interval: number;
}

/** Where to draw someone; one object is reused for every call. */
export interface MotionOut {
  x: number;
  y: number;
  a: number;
  /** Tiles per second, 0 to MAX_SPEED. */
  speed: number;
}

export function createMotion(): Motion {
  return {
    t: new Float64Array(RING_SIZE),
    x: new Float64Array(RING_SIZE),
    y: new Float64Array(RING_SIZE),
    a: new Float64Array(RING_SIZE),
    moving: new Uint8Array(RING_SIZE),
    head: 0,
    count: 0,
    lastSpeed: 0,
    lastRecv: 0,
    interval: SEND_INTERVAL_MS,
  };
}

/** A frame's time differs from the steady clock by more than this (ms) only after a pause. */
const CLOCK_SNAP_MS = 50;
const CLOCK_GAIN = 0.05;

/**
 * The time to show other people at, for a frame `dtMs` after the last one. Frames are shown at an even rhythm, but their
 * code starts a few ms late, each time differently; reading the clock there (`now`) makes an even walk step unevenly.
 * So the time moves on by the frame's length and only drifts towards `now`. After a pause it is `now` at once, and also
 * for a frame of 50 ms or more, whose length the game loop cuts off.
 */
export function steadyClock(prev: number, dtMs: number, now: number): number {
  const next = prev + dtMs;
  const off = now - next;
  if (dtMs >= CLOCK_SNAP_MS || Math.abs(off) > CLOCK_SNAP_MS) return now;
  return next + off * CLOCK_GAIN;
}

const slot = (m: Motion, i: number) => (m.head + i) % RING_SIZE;

/** When the movement towards sample `i + 1` starts: its own time, or one send interval before the next one if they stood still in between. */
function segmentStart(m: Motion, i: number): number {
  const tNext = m.t[slot(m, i + 1)];
  const tHere = m.t[slot(m, i)];
  return tNext - tHere > HOLD_SPEED_MS ? tNext - SEND_INTERVAL_MS : tHere;
}

function segmentSpeed(dist: number, ms: number): number {
  const v = (dist / ms) * 1000;
  return v > MAX_SPEED ? MAX_SPEED : v;
}

/** How much of a late or early arrival moves the sample's time (phase) and the learned rhythm (frequency). */
const PHASE_GAIN = 0.2;
const RHYTHM_GAIN = 0.03;

/**
 * Adds a place received at time `t` (ms). A message at the same moment as the newest, or earlier, replaces it; a jump
 * over SNAP_TILES clears the ring. While someone keeps sending (gaps of at most HOLD_SPEED_MS) the sample's time is
 * the arrival time pulled towards the learned rhythm of sending, so network jitter of a few tens of ms does not turn
 * into a speed that wobbles; after a longer gap the time is the arrival time itself.
 */
export function pushSample(m: Motion, t: number, x: number, y: number, a: number, moving: boolean): void {
  let at = t;
  let replaced = false;
  if (m.count > 0) {
    const last = slot(m, m.count - 1);
    if (t <= m.lastRecv) {
      at = m.t[last]; // the newer message of the same moment wins
      m.count--;
      replaced = true;
    }
  }
  if (m.count > 0) {
    const last = slot(m, m.count - 1);
    if (Math.hypot(x - m.x[last], y - m.y[last]) > SNAP_TILES) m.count = 0;
  }
  if (!replaced) {
    if (m.count > 0 && t - m.lastRecv <= HOLD_SPEED_MS) {
      const prev = m.t[slot(m, m.count - 1)];
      const predicted = prev + m.interval;
      const err = t - predicted;
      at = predicted + PHASE_GAIN * err;
      if (at <= prev) at = prev + 1;
      m.interval = Math.min(HOLD_SPEED_MS, Math.max(SEND_INTERVAL_MS / 2, m.interval + RHYTHM_GAIN * err));
    } else {
      m.interval = SEND_INTERVAL_MS;
    }
    m.lastRecv = t;
  }
  if (m.count === RING_SIZE) {
    m.head = (m.head + 1) % RING_SIZE;
    m.count--;
  }
  const slotAt = slot(m, m.count);
  m.t[slotAt] = at;
  m.x[slotAt] = x;
  m.y[slotAt] = y;
  m.a[slotAt] = a;
  m.moving[slotAt] = moving ? 1 : 0;
  if (m.count > 0) {
    const prev = slot(m, m.count - 1);
    const start = at - m.t[prev] > HOLD_SPEED_MS ? at - SEND_INTERVAL_MS : m.t[prev];
    m.lastSpeed = segmentSpeed(Math.hypot(x - m.x[prev], y - m.y[prev]), at - start);
  } else {
    m.lastSpeed = 0;
  }
  m.count++;
}

function holdAt(m: Motion, i: number, speed: number, out: MotionOut): void {
  const s = slot(m, i);
  out.x = m.x[s];
  out.y = m.y[s];
  out.a = m.a[s];
  out.speed = speed;
}

/** The place at time `t` (ms) into `out`. False when there is no sample at all (the caller keeps the last known place). */
export function sampleAt(m: Motion, t: number, out: MotionOut): boolean {
  const n = m.count;
  if (n === 0) return false;
  if (n === 1) {
    holdAt(m, 0, 0, out);
    return true;
  }
  const newest = slot(m, n - 1);
  if (t >= m.t[newest]) {
    const fresh = m.moving[newest] === 1 && t - m.t[newest] <= HOLD_SPEED_MS;
    holdAt(m, n - 1, fresh ? m.lastSpeed : 0, out);
    return true;
  }
  for (let i = n - 2; i >= 0; i--) {
    const start = segmentStart(m, i);
    if (t < start) continue;
    const a = slot(m, i), b = slot(m, i + 1);
    const span = m.t[b] - start;
    if (t >= m.t[b]) { // a stretch of standing still after a gap: hold at the later sample
      holdAt(m, i + 1, 0, out);
      return true;
    }
    const f = (t - start) / span;
    out.x = m.x[a] + (m.x[b] - m.x[a]) * f;
    out.y = m.y[a] + (m.y[b] - m.y[a]) * f;
    const da = m.a[b] - m.a[a];
    out.a = m.a[a] + Math.atan2(Math.sin(da), Math.cos(da)) * f;
    out.speed = segmentSpeed(Math.hypot(m.x[b] - m.x[a], m.y[b] - m.y[a]), span);
    return true;
  }
  holdAt(m, 0, 0, out); // before everything kept: the oldest place
  return true;
}

/**
 * Which side of an avatar faces the camera, from `rel` (their facing minus the bearing to the camera, in -pi..pi):
 * within 45 degrees is 'down', beyond 135 is 'up', negative is 'right', else 'left'. `last` is what was shown before:
 * it stays while `rel` is within `margin` of its own region, so a person turning slowly across a border does not flicker.
 */
export function hysteresisDir(rel: number, last: Dir | undefined, margin: number): Dir {
  const r = Math.abs(rel);
  if (last !== undefined) {
    const q = Math.PI / 4;
    if (last === 'down' && r < q + margin) return 'down';
    if (last === 'up' && r > 3 * q - margin) return 'up';
    if (last === 'right' && rel < 0 && r > q - margin && r < 3 * q + margin) return 'right';
    if (last === 'left' && rel >= 0 && r > q - margin && r < 3 * q + margin) return 'left';
  }
  if (r < Math.PI / 4) return 'down';
  if (r > (3 * Math.PI) / 4) return 'up';
  return rel < 0 ? 'right' : 'left';
}
