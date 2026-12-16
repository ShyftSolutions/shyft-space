// How other people move on your screen. The server sends each person's place a few times a second; showing the newest
// one with an easing chase makes them surge. Instead each place is kept with the time it arrived, and the picture is
// drawn DELAY_MS or more in the past, interpolated between the two places around that moment. Nothing is guessed ahead of the
// newest place: with no newer sample a person stays where they were last seen. After a network stall the places of that
// time arrive in one bunch; they are walked through at an even speed, never timed more than MAX_AHEAD_MS after the moment
// they arrived, so the person catches up instead of jumping or standing still. All pure: time is passed in.
import { RUN_MULT, WALK_SPEED } from '../shared/movement';
import type { Dir } from './art';

/** How far in the past people are shown (ms), at the least: enough to have a place on each side of the shown moment for someone who reports every 66 ms. */
export const DELAY_MS = 100;
/** How many samples a person keeps. Enough for the places of a stall of about a second, at the fastest rhythm of sending. */
export const RING_SIZE = 16;
/** A jump longer than this (tiles) between two samples is a teleport: no glide. */
export const SNAP_TILES = 3;
/** While holding at the newest sample, the last speed is kept this long (ms), so one late packet does not stutter the legs. */
export const HOLD_SPEED_MS = 150;
/** A page sends its own place at most this often (ms). A little under two frames at 30 a second (and four at 60), so a frame that starts early does not have to wait for the next one. */
export const SEND_GAP_MS = 63;
/** The rhythm expected of someone who has not walked yet; two samples further apart than HOLD_SPEED_MS mean they stood still in between. */
export const SEND_INTERVAL_MS = 66;
/** Above this speed (tiles/s) a person counts as walking. */
export const MOVING_SPEED = 0.2;
/** The fastest speed shown to the legs. */
export const MAX_SPEED = WALK_SPEED * RUN_MULT;

/** A person's recent places, oldest first (logically), stored in fixed arrays that are reused. */
export interface Motion {
  /** Sample times (ms), strictly increasing: the receive time, nudged towards an even rhythm while the person keeps sending (see `pushSample`). */
  t: Float64Array;
  /** When the movement towards each sample began (ms): the time of the one before it, or one gap of their rhythm earlier if they stood still in between. */
  from: Float64Array;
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
  /** The rhythm of sending (ms) as learned from the last gaps; kept while they stand still, for their next walk. */
  interval: number;
  /** How many gaps the rhythm was learned from. */
  learned: number;
  /** How far in the past they are shown now (ms), see `shownTime`. */
  delay: number;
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
    from: new Float64Array(RING_SIZE),
    x: new Float64Array(RING_SIZE),
    y: new Float64Array(RING_SIZE),
    a: new Float64Array(RING_SIZE),
    moving: new Uint8Array(RING_SIZE),
    head: 0,
    count: 0,
    lastSpeed: 0,
    lastRecv: 0,
    interval: SEND_INTERVAL_MS,
    learned: 0,
    delay: DELAY_MS,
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

/** Someone who reports less often is shown further in the past: this many of their own gaps, so the next place is there in time. */
const DELAY_GAPS = 1.5;
/** The delay changes by at most this much of the time that passes: a walk is shown that much slower or faster meanwhile. */
const DELAY_RATE = 0.15;

/**
 * The moment to show this person at (for `sampleAt`), for a frame `dtMs` long at the steady clock's `clock`: at least
 * DELAY_MS in the past, more for someone whose places arrive at a slower rhythm. Call it once a frame.
 */
export function shownTime(m: Motion, clock: number, dtMs: number): number {
  const want = Math.max(DELAY_MS, m.interval * DELAY_GAPS);
  const step = dtMs * DELAY_RATE;
  m.delay += Math.min(step, Math.max(-step, want - m.delay));
  return clock - m.delay;
}

const slot = (m: Motion, i: number) => (m.head + i) % RING_SIZE;

function segmentSpeed(dist: number, ms: number): number {
  const v = (dist / ms) * 1000;
  return v > MAX_SPEED ? MAX_SPEED : v;
}

/** How much of a late or early arrival stays in the sample's time, and the most that is smoothed away (ms): a gap that is off by more is a real one. */
const PHASE_GAIN = 0.2;
const MAX_NUDGE_MS = 16;
/** How much the newest gap counts in the learned rhythm; the first ones count more, so a slow sender is known within a few steps. */
const RHYTHM_GAIN = 0.1;
/** A shorter gap (ms) is a late message with the next one right behind it, which says nothing about the rhythm. */
const MIN_GAP_MS = SEND_GAP_MS / 2;
/** After a network stall the places of that time arrive all at once; they are spread out so the person catches up at about this many times their speed instead of jumping. */
const CATCH_UP = 2;
/** The newest place is never timed later than this (ms) after the moment it really arrived: a long stall's bunch is walked through within it, not one slot of half a rhythm each. */
export const MAX_AHEAD_MS = 250;
/** Between two places of a bunch that is re-timed at least this much time (ms) is kept, so the times stay strictly increasing. */
const MIN_STEP_MS = 1;

function stepLength(m: Motion, k: number): number {
  const a = slot(m, k - 1), b = slot(m, k);
  return Math.hypot(m.x[b] - m.x[a], m.y[b] - m.y[a]);
}

/**
 * The places that are still ahead of `t` (the newest ones, after the newest place was timed too far ahead) are re-timed
 * to fit within MAX_AHEAD_MS after `t`, spread by the distance between them: one even speed along the path they really
 * took. Each one's `from` is the time of the one before; the first one waits where the person was until `t`.
 */
function retime(m: Motion, t: number): void {
  let first = m.count - 1;
  while (first > 0 && m.t[slot(m, first - 1)] > t) first--;
  if (first === 0) return; // nothing before them to walk from
  const n = m.count - first;
  let total = 0;
  for (let k = first; k < m.count; k++) total += stepLength(m, k);
  let at = Math.max(t, m.t[slot(m, first - 1)]);
  const end = t + MAX_AHEAD_MS;
  const spare = end - at - n * MIN_STEP_MS;
  for (let k = first; k < m.count; k++) {
    const s = slot(m, k);
    m.from[s] = at;
    at = k === m.count - 1 ? end : at + MIN_STEP_MS + spare * (total > 0 ? stepLength(m, k) / total : 1 / n);
    m.t[s] = at;
  }
}

/**
 * Adds a place received at time `t` (ms). A message at the same moment as the newest, or earlier, in the same place
 * replaces it (the newer angle and `moving` win); in another place it is a place of its own. A jump over SNAP_TILES
 * clears the ring and the new place is timed at `t`. While someone keeps sending (gaps of at most HOLD_SPEED_MS) the sample's time is the arrival time
 * pulled towards their own rhythm of sending, so network jitter of a few tens of ms does not turn into a speed that
 * wobbles; after a longer gap the time is the arrival time itself. A place is never timed closer than half of their
 * rhythm after the one before, so a bunch that was held up is walked through, not jumped; but the newest is never timed
 * more than MAX_AHEAD_MS after `t`: if it would be, the places still ahead are re-timed to fit (see `retime`). A bunch
 * so large that places not yet shown would fall out of the ring is too old to replay: the old places are forgotten
 * and the newest is shown at once.
 */
export function pushSample(m: Motion, t: number, x: number, y: number, a: number, moving: boolean): void {
  let at = t;
  let from = t;
  if (m.count > 0) {
    const last = slot(m, m.count - 1);
    const prev = m.t[last];
    const gap = t - m.lastRecv;
    if (gap <= 0 && x === m.x[last] && y === m.y[last]) { // the newer message of the same moment and place wins
      at = prev;
      from = m.from[last];
      m.count--;
    } else if (gap <= HOLD_SPEED_MS) {
      if (gap >= MIN_GAP_MS) m.interval += Math.max(RHYTHM_GAIN, 1 / ++m.learned) * (gap - m.interval);
      const nudge = (1 - PHASE_GAIN) * (prev + m.interval - t);
      at = Math.max(prev + m.interval / CATCH_UP, t + Math.min(MAX_NUDGE_MS, Math.max(-MAX_NUDGE_MS, nudge)));
      from = prev;
    } else {
      at = Math.max(prev + m.interval / CATCH_UP, t);
      from = Math.max(prev, at - m.interval);
    }
  }
  if (t > m.lastRecv) m.lastRecv = t;
  if (m.count > 0) {
    const last = slot(m, m.count - 1);
    if (Math.hypot(x - m.x[last], y - m.y[last]) > SNAP_TILES) { // a teleport: shown at once, not after the time the place before it was due
      m.count = 0;
      at = t;
      from = t;
    }
  }
  if (m.count === RING_SIZE) {
    if (m.t[slot(m, 1)] > t) { // places not yet shown would be dropped: too old to replay
      m.count = 0;
      at = t;
      from = t;
    } else {
      m.head = (m.head + 1) % RING_SIZE;
      m.count--;
    }
  }
  const s = slot(m, m.count);
  m.t[s] = at;
  m.from[s] = from;
  m.x[s] = x;
  m.y[s] = y;
  m.a[s] = a;
  m.moving[s] = moving ? 1 : 0;
  m.count++;
  if (at > t + MAX_AHEAD_MS) retime(m, t);
  if (m.count > 1) { // the speed over the newest segment, as it is timed now
    const newest = slot(m, m.count - 1);
    m.lastSpeed = segmentSpeed(stepLength(m, m.count - 1), m.t[newest] - m.from[newest]);
  } else {
    m.lastSpeed = 0;
  }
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
    const a = slot(m, i), b = slot(m, i + 1);
    const start = m.from[b];
    if (t < start) continue;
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
