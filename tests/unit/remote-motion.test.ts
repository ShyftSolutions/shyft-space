import { describe, expect, it } from 'vitest';
import { RUN_MULT, WALK_SPEED } from '../../shared/movement';
import {
  DELAY_MS,
  HOLD_SPEED_MS,
  MAX_AHEAD_MS,
  MAX_SPEED,
  MOVING_SPEED,
  RING_SIZE,
  createMotion,
  hysteresisDir,
  pushSample,
  sampleAt,
  steadyClock,
  type Motion,
  type MotionOut,
} from '../../src/remote-motion';
import type { Dir } from '../../src/art';

const out = (): MotionOut => ({ x: 0, y: 0, a: 0, speed: 0 });
const deg = (d: number) => (d * Math.PI) / 180;

/** Small deterministic random numbers, so the jitter is the same on every run. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Variance of an array. */
const variance = (xs: number[]) => {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length;
};

interface Arrival { at: number; x: number; y: number }

/** A walk along +x at `speed`, sent every `sendMs`, each message late by up to `jitterMs` either way. */
function walkArrivals(speed: number, seconds: number, sendMs: number, jitterMs: number, latencyMs: number, rand: () => number): Arrival[] {
  const list: Arrival[] = [];
  for (let t = 0; t <= seconds * 1000; t += sendMs) {
    const jitter = (rand() * 2 - 1) * jitterMs;
    list.push({ at: t + latencyMs + jitter, x: 2 + (speed * t) / 1000, y: 5 });
  }
  list.sort((a, b) => a.at - b.at);
  return list;
}

/** Today's `updateOthers`: ease 12/s toward the last received place. Returns the shown x each frame. */
function referenceShown(arrivals: Arrival[], frames: number, frameMs: number): number[] {
  const shown: number[] = [];
  let x = arrivals[0].x, tx = arrivals[0].x, next = 0;
  for (let f = 0; f < frames; f++) {
    const now = f * frameMs;
    while (next < arrivals.length && arrivals[next].at <= now) tx = arrivals[next++].x;
    const ease = Math.min(1, (frameMs / 1000) * 12);
    x += (tx - x) * ease;
    shown.push(x);
  }
  return shown;
}

function newShown(arrivals: Arrival[], frames: number, frameMs: number): { xs: number[]; speeds: number[] } {
  const m = createMotion();
  const o = out();
  const xs: number[] = [], speeds: number[] = [];
  let next = 0;
  for (let f = 0; f < frames; f++) {
    const now = f * frameMs;
    while (next < arrivals.length && arrivals[next].at <= now) {
      const s = arrivals[next++];
      pushSample(m, s.at, s.x, s.y, 0, true);
    }
    if (sampleAt(m, now - DELAY_MS, o)) { xs.push(o.x); speeds.push(o.speed); }
  }
  return { xs, speeds };
}

const frameSpeeds = (xs: number[], frameMs: number) => xs.slice(1).map((x, i) => (x - xs[i]) / (frameMs / 1000));

function ringOf(samples: [number, number, number, boolean?][]): Motion {
  const m = createMotion();
  for (const [t, x, y, moving] of samples) pushSample(m, t, x, y, 0, moving ?? true);
  return m;
}

describe('remote-motion: smooth shown positions', () => {
  it('15 Hz samples with +-20 ms jitter glide with far less speed variance than the old chase', () => {
    const frameMs = 1000 / 60;
    const frames = 6 * 60;
    const ratios: number[] = [];
    for (const seed of [7, 11, 23, 42, 99]) {
      const arrivals = walkArrivals(WALK_SPEED, 6, 1000 / 15, 20, 40, rng(seed));
      const oldSpeeds = frameSpeeds(referenceShown(arrivals, frames, frameMs), frameMs).slice(60);
      const { xs } = newShown(arrivals, frames, frameMs);
      const newSpeeds = frameSpeeds(xs, frameMs).slice(60);
      ratios.push(variance(newSpeeds) / variance(oldSpeeds));
    }
    console.log(`speed variance ratio (new / today's chase), seeds 7 11 23 42 99: ${ratios.map((r) => r.toFixed(4)).join(' ')}`);
    for (const r of ratios) expect(r).toBeLessThan(0.1);
  });

  it('with steady arrivals the shown speed is the walking speed', () => {
    const arrivals = walkArrivals(WALK_SPEED, 3, 1000 / 15, 0, 40, rng(1));
    const { xs } = newShown(arrivals, 180, 1000 / 60);
    const speeds = frameSpeeds(xs, 1000 / 60).slice(30);
    for (const s of speeds) expect(s).toBeCloseTo(WALK_SPEED, 1);
  });

  it('a late packet holds the place (no extrapolation), keeps the speed for 150 ms, then 0', () => {
    const m = ringOf([[0, 0, 0], [66, 0.24, 0], [132, 0.48, 0]]);
    const o = out();
    sampleAt(m, 132, o);
    expect(o.x).toBeCloseTo(0.48);
    expect(o.speed).toBeGreaterThan(3);
    sampleAt(m, 132 + HOLD_SPEED_MS, o);
    expect(o.x).toBeCloseTo(0.48);
    expect(o.speed).toBeGreaterThan(3);
    sampleAt(m, 132 + HOLD_SPEED_MS + 1, o);
    expect(o.x).toBeCloseTo(0.48);
    expect(o.speed).toBe(0);
    sampleAt(m, 5000, o);
    expect(o.x).toBeCloseTo(0.48);
    expect(o.speed).toBe(0);
  });

  it('a stop message ends the speed as soon as its sample is reached', () => {
    const m = ringOf([[0, 0, 0], [66, 0.24, 0], [132, 0.48, 0], [198, 0.72, 0, false]]);
    const o = out();
    sampleAt(m, 170, o);
    expect(o.speed).toBeGreaterThan(3); // still on the way to it
    sampleAt(m, 198, o);
    expect(o.x).toBeCloseTo(0.72);
    expect(o.speed).toBe(0);
    sampleAt(m, 198 + 60, o);
    expect(o.speed).toBe(0);
  });

  it('a stop is still within 150 ms of the stop message arriving (speed 0 inside the window)', () => {
    const m = ringOf([[0, 0, 0], [66, 0.24, 0], [132, 0.48, 0, false]]);
    const o = out();
    sampleAt(m, 132 + 10, o);
    expect(o.speed).toBe(0);
  });

  it('a jump of more than 3 tiles shows the new place at once', () => {
    const m = ringOf([[0, 1, 1], [66, 1.2, 1], [132, 1.4, 1], [198, 9, 9]]);
    const o = out();
    sampleAt(m, 198, o);
    expect(o.x).toBe(9);
    expect(o.y).toBe(9);
    sampleAt(m, 140, o); // older times than the jump no longer show the old place
    expect(o.x).toBe(9);
    expect(o.speed).toBe(0);
  });

  it('a shorter jump glides, with the speed capped at running speed', () => {
    const m = ringOf([[0, 1, 1], [66, 3.5, 1]]);
    const o = out();
    sampleAt(m, 33, o);
    expect(o.x).toBeGreaterThan(1);
    expect(o.x).toBeLessThan(3.5);
    expect(o.speed).toBeCloseTo(WALK_SPEED * RUN_MULT);
  });
});

describe('steadyClock', () => {
  const frameMs = 1000 / 60;

  it('frames that start 0-6 ms late still show an even walk', () => {
    const rand = rng(9);
    const arrivals = walkArrivals(WALK_SPEED, 8, 1000 / 15, 7, 15, rand);
    const run = (steady: boolean) => {
      const late = rng(5);
      const m = createMotion();
      const o = out();
      const xs: number[] = [];
      let next = 0, clock = 0;
      for (let f = 0; f < 440; f++) {
        const now = f * frameMs + late() * 6; // the moment the frame's code runs, not the moment it is shown
        while (next < arrivals.length && arrivals[next].at <= now) {
          const s = arrivals[next++];
          pushSample(m, s.at, s.x, s.y, 0, true);
        }
        clock = steadyClock(clock, frameMs, now);
        if (sampleAt(m, (steady ? clock : now) - DELAY_MS, o)) xs.push(o.x);
      }
      return variance(frameSpeeds(xs, frameMs).slice(60));
    };
    expect(run(false)).toBeGreaterThan(0.1); // the plain clock: speeds swing by about a third
    expect(run(true)).toBeLessThan(0.01);
  });

  it('follows the real time: at once after a pause or a long frame, slowly for a small difference', () => {
    expect(steadyClock(1000, 16, 5000)).toBe(5000);
    expect(steadyClock(1000, 50, 1066)).toBe(1066); // a frame of 50 ms is cut short by the game loop, so it says nothing
    const near = steadyClock(1000, 16, 1026);
    expect(near).toBeGreaterThan(1016);
    expect(near).toBeLessThan(1018);
    let clock = 0;
    for (let f = 1; f <= 300; f++) clock = steadyClock(clock, frameMs, f * frameMs + 10);
    expect(Math.abs(clock - (300 * frameMs + 10))).toBeLessThan(0.1);
  });
});

describe('remote-motion: starting after standing', () => {
  it('a sample 2 s older than the next is treated as one send interval older: no lurch from standing', () => {
    const rand = rng(3);
    // Standing at x=2 (heartbeat samples), then walking from t = 2000 ms.
    const arrivals: Arrival[] = [{ at: 0, x: 2, y: 5 }, { at: 2000, x: 2, y: 5 }];
    for (let k = 1; k < 30; k++) arrivals.push({ at: 2000 + k * 66.7 + (rand() - 0.5) * 20, x: 2 + (WALK_SPEED * k * 66.7) / 1000, y: 5 });
    arrivals.sort((a, b) => a.at - b.at);
    const frameMs = 1000 / 60;
    const m = createMotion();
    const o = out();
    let next = 0, prevX: number | null = null, worst = 0;
    for (let f = 0; f < 4 * 60; f++) {
      const now = f * frameMs;
      while (next < arrivals.length && arrivals[next].at <= now) {
        const s = arrivals[next++];
        pushSample(m, s.at, s.x, s.y, 0, true);
      }
      if (!sampleAt(m, now - DELAY_MS, o)) continue;
      if (prevX !== null) worst = Math.max(worst, o.x - prevX);
      prevX = o.x;
    }
    // jitter of 20 ms can make one segment shorter than 66 ms, so allow a little over 1.5x for the segment, not the stale gap
    expect(worst).toBeLessThan(1.5 * WALK_SPEED * RUN_MULT * (frameMs / 1000));
    expect(worst).toBeGreaterThan(0);
  });

  it('exactly: a stale first sample then one step moves no more than 1.5 x walk speed x dt per frame', () => {
    const m = createMotion();
    pushSample(m, 0, 2, 5, 0, false);
    pushSample(m, 2000, 2 + 0.24, 5, 0, true);
    pushSample(m, 2066, 2 + 0.48, 5, 0, true);
    const o = out();
    let prev: number | null = null, worst = 0;
    for (let t = 1900; t < 2300; t += 1000 / 60) {
      sampleAt(m, t, o);
      if (prev !== null) worst = Math.max(worst, o.x - prev);
      prev = o.x;
    }
    expect(worst).toBeLessThanOrEqual(1.5 * WALK_SPEED * (1 / 60) + 1e-9);
  });
});

describe('remote-motion: odd input', () => {
  it('two samples with the same receive time and the same place: no NaN, the newer wins', () => {
    const m = createMotion();
    pushSample(m, 500, 1, 1, 0, true);
    pushSample(m, 500, 1, 1, 1, false);
    expect(m.count).toBe(1);
    const o = out();
    for (const t of [0, 499, 500, 501, 1000]) {
      expect(sampleAt(m, t, o)).toBe(true);
      expect(Number.isFinite(o.x) && Number.isFinite(o.y) && Number.isFinite(o.a) && Number.isFinite(o.speed)).toBe(true);
      expect(o.a).toBeCloseTo(1);
    }
    pushSample(m, 600, 1.3, 1, 0, true);
    pushSample(m, 600, 1.3, 1, 0.5, true);
    expect(m.count).toBe(2);
    sampleAt(m, 700, o);
    expect(o.x).toBeCloseTo(1.3);
    expect(o.a).toBeCloseTo(0.5);
    expect(Number.isFinite(o.speed)).toBe(true);
  });

  it('two samples with the same receive time and another place: both are walked through, ending at the newest', () => {
    const m = createMotion();
    pushSample(m, 500, 1, 1, 0, true);
    pushSample(m, 500, 1.3, 1, 0, true);
    expect(m.count).toBe(2);
    const o = out();
    let last = 0;
    for (let t = 400; t <= 1000; t += 10) {
      expect(sampleAt(m, t, o)).toBe(true);
      expect(Number.isFinite(o.x) && Number.isFinite(o.y) && Number.isFinite(o.a) && Number.isFinite(o.speed)).toBe(true);
      expect(o.x).toBeGreaterThanOrEqual(last - 1e-9);
      last = o.x;
    }
    expect(o.x).toBeCloseTo(1.3);
    sampleAt(m, 516, o); // on the way from the first place to the second, not already at it
    expect(o.x).toBeGreaterThan(1);
    expect(o.x).toBeLessThan(1.3);
  });

  it('a burst of many samples at one receive time, each in another place, is walked through, finite, to the newest', () => {
    const m = createMotion();
    for (let i = 0; i < 20; i++) pushSample(m, 700, 1 + i * 0.1, 1, 0, true);
    const o = out();
    let last = 0;
    for (let t = 600; t <= 1500; t += 7) {
      sampleAt(m, t, o);
      expect(Number.isFinite(o.x) && Number.isFinite(o.speed)).toBe(true);
      expect(o.x).toBeGreaterThanOrEqual(last - 1e-9);
      last = o.x;
    }
    expect(o.x).toBeCloseTo(2.9);
  });

  it('a burst of many samples at one receive time, all in one place, keeps the newest', () => {
    const m = createMotion();
    for (let i = 0; i < 20; i++) pushSample(m, 700, 2, 1, i * 0.1, true);
    expect(m.count).toBe(1);
    const o = out();
    sampleAt(m, 800, o);
    expect(o.a).toBeCloseTo(1.9);
    expect(Number.isFinite(o.speed)).toBe(true);
  });

  it('a long gap between frames (hidden tab) gives no NaN and no lurch', () => {
    const m = ringOf([[0, 0, 0], [66, 0.24, 0], [132, 0.48, 0]]);
    const o = out();
    sampleAt(m, 60_000_000, o);
    expect(o.x).toBeCloseTo(0.48);
    expect(o.speed).toBe(0);
    sampleAt(m, -60_000_000, o);
    expect(o.x).toBeCloseTo(0);
    expect(Number.isFinite(o.x)).toBe(true);
  });

  it('the angle interpolates the short way across +-pi', () => {
    const m = createMotion();
    pushSample(m, 0, 1, 1, deg(170), true);
    pushSample(m, 66, 1.1, 1, deg(-170), true);
    const o = out();
    sampleAt(m, 33, o);
    expect(Math.abs(Math.cos(o.a) - Math.cos(deg(180)))).toBeLessThan(1e-6);
    sampleAt(m, 16, o);
    expect(Math.cos(o.a)).toBeLessThan(Math.cos(deg(170)) + 1e-9); // between 170 and 180 degrees, never swinging through 0
  });

  it('no samples: nothing to show (the caller keeps the last known place)', () => {
    const m = createMotion();
    expect(sampleAt(m, 100, out())).toBe(false);
  });

  it('one sample: shown at that place, speed 0', () => {
    const m = createMotion();
    pushSample(m, 100, 4, 5, 1.2, true);
    const o = out();
    expect(sampleAt(m, 50, o)).toBe(true);
    expect(sampleAt(m, 5000, o)).toBe(true);
    expect([o.x, o.y, o.a, o.speed]).toEqual([4, 5, 1.2, 0]);
  });
});

describe('remote-motion: the ring', () => {
  it('holds 16 samples and drops the oldest', () => {
    const m = createMotion();
    expect(RING_SIZE).toBe(16);
    for (let i = 0; i < 30; i++) pushSample(m, i * 66, 1 + i * 0.1, 1, 0, true);
    const o = out();
    sampleAt(m, (30 - 16) * 66 - 500, o); // before the oldest kept sample: held at it
    expect(o.x).toBeCloseTo(1 + 14 * 0.1);
    sampleAt(m, 29 * 66, o);
    expect(o.x).toBeCloseTo(3.9);
  });

  it('a bunch of places that arrive together is timed within MAX_AHEAD_MS, evenly, strictly increasing, each from the one before', () => {
    const m = createMotion();
    pushSample(m, 1000, 5, 5, 0, true);
    for (let i = 1; i <= 12; i++) pushSample(m, 3000 + i * 0.1, 5 + i * 0.2, 5, 0, true);
    const newest = (m.head + m.count - 1) % RING_SIZE;
    expect(m.t[newest]).toBeLessThanOrEqual(3001.2 + MAX_AHEAD_MS + 1e-9);
    for (let i = 1; i < m.count; i++) {
      const a = (m.head + i - 1) % RING_SIZE, b = (m.head + i) % RING_SIZE;
      expect(m.t[b]).toBeGreaterThan(m.t[a]);
      expect(Number.isFinite(m.t[b])).toBe(true);
      if (i > 2) expect(m.from[b]).toBe(m.t[a]); // the first one still ahead waits where it was until the bunch arrived
    }
    const o = out();
    sampleAt(m, 3000, o);
    expect(o.x).toBeLessThanOrEqual(5.2 + 1e-9); // no further than the first place of the bunch when it arrived
    let last = o.x, fastest = 0;
    for (let at = 3005; at <= 3300; at += 5) {
      sampleAt(m, at, o);
      fastest = Math.max(fastest, (o.x - last) / 5);
      last = o.x;
    }
    expect(o.x).toBeCloseTo(7.4);
    expect(fastest * 1000).toBeLessThan(2.4 / 0.25 * 1.2); // 2.4 tiles in 250 ms, one even speed
  });

  it('a bunch that holds a jump of more than 3 tiles: the place after the jump is timed at once and the person walks on', () => {
    const m = createMotion();
    pushSample(m, 1000, 5, 5, 0, true);
    for (let i = 1; i <= 8; i++) pushSample(m, 3000, 5 + i * 0.2, 5, 0, true);
    pushSample(m, 3000, 6.6 + 4, 5, 0, true); // a teleport
    for (let i = 1; i <= 6; i++) pushSample(m, 3000, 10.6 + i * 0.2, 5, 0, true);
    const newest = (m.head + m.count - 1) % RING_SIZE;
    expect(m.t[newest]).toBeLessThanOrEqual(3000 + MAX_AHEAD_MS + 1e-9);
    const o = out();
    sampleAt(m, 3000, o);
    const landed = o.x;
    expect(landed).toBeCloseTo(10.6);
    sampleAt(m, 3150, o);
    expect(o.x).toBeGreaterThan(landed + 0.2); // not standing at the new place
    sampleAt(m, 3000 + MAX_AHEAD_MS + 1, o);
    expect(o.x).toBeCloseTo(11.8);
  });

  it('a bunch of uneven steps (running, then walking) is walked through at one even speed', () => {
    const m = createMotion();
    pushSample(m, 1000, 5, 5, 0, true);
    let x = 5;
    for (let i = 1; i <= 12; i++) {
      x += i <= 6 ? 0.8 : 0.2;
      pushSample(m, 3000 + i * 0.1, x, 5, 0, true);
    }
    const speeds: number[] = [];
    for (let i = 2; i < m.count; i++) { // the places still ahead of the arrival of the last one
      const s = (m.head + i) % RING_SIZE, p = (m.head + i - 1) % RING_SIZE;
      expect(m.t[s]).toBeGreaterThan(3001.2);
      speeds.push(Math.hypot(m.x[s] - m.x[p], m.y[s] - m.y[p]) / (m.t[s] - m.from[s]));
    }
    expect(speeds.length).toBeGreaterThanOrEqual(6);
    expect(Math.max(...speeds) / Math.min(...speeds)).toBeLessThan(1.25);
  });

  it('a place repeated a moment later inside a bunch that is re-timed keeps the times strictly increasing', () => {
    const m = createMotion();
    pushSample(m, 1000, 5, 5, 0, true);
    for (let i = 1; i <= 8; i++) {
      pushSample(m, 3000 + i * 0.4, 5 + i * 0.2, 5, 0, true);
      if (i === 4) pushSample(m, 3000 + i * 0.4 + 0.2, 5 + i * 0.2, 5, 0, true); // the same place again 0.2 ms later
    }
    expect(m.count).toBe(10);
    for (let i = 1; i < m.count; i++) {
      const a = (m.head + i - 1) % RING_SIZE, b = (m.head + i) % RING_SIZE;
      expect(m.t[b]).toBeGreaterThan(m.t[a]);
    }
    const newest = (m.head + m.count - 1) % RING_SIZE;
    expect(m.t[newest]).toBeLessThanOrEqual(3004 + MAX_AHEAD_MS + 1e-9);
  });

  it('lastSpeed is the speed over the newest segment as it is timed after a bunch was re-timed', () => {
    const m = createMotion();
    pushSample(m, 1000, 5, 5, 0, true);
    for (let i = 1; i <= 12; i++) pushSample(m, 3000 + i * 0.1, 5 + i * 0.2, 5, 0, true);
    const newest = (m.head + m.count - 1) % RING_SIZE, before = (m.head + m.count - 2) % RING_SIZE;
    const expected = Math.min(MAX_SPEED, (0.2 / (m.t[newest] - m.from[newest])) * 1000);
    expect(m.from[newest]).toBe(m.t[before]);
    expect(m.lastSpeed).toBeCloseTo(expected);
    expect(m.lastSpeed).toBeGreaterThan(0);
  });

  it('a bunch too large for the ring to replay is forgotten: the newest place is shown at once', () => {
    const m = createMotion();
    pushSample(m, 1000, 5, 5, 0, true);
    for (let i = 1; i <= RING_SIZE + 1; i++) pushSample(m, 3000, 5 + i * 0.05, 5, 0, true);
    const o = out();
    sampleAt(m, 3000, o);
    expect(o.x).toBeCloseTo(5 + (RING_SIZE + 1) * 0.05);
    for (let t = 3000; t <= 3300; t += 10) {
      sampleAt(m, t, o);
      expect(Number.isFinite(o.x)).toBe(true);
      expect(o.x).toBeCloseTo(5 + (RING_SIZE + 1) * 0.05);
    }
  });

  it('reuses its storage: no new arrays or objects per sample', () => {
    const m = createMotion();
    const keys = Object.keys(m);
    const field = (k: string) => (m as unknown as Record<string, unknown>)[k];
    const stores = keys.filter((k) => typeof field(k) === 'object');
    expect(stores.length).toBe(6);
    const refs = stores.map(field);
    for (let i = 0; i < 50; i++) pushSample(m, i * 66, i * 0.1, 1, 0, true);
    expect(Object.keys(m)).toEqual(keys);
    stores.forEach((k, i) => expect(field(k)).toBe(refs[i]));
  });

  it('what drives moving is a speed above 0.2 tiles/s', () => {
    expect(MOVING_SPEED).toBe(0.2);
  });
});

describe('hysteresisDir', () => {
  const dirAt = (d: number, last?: Dir) => hysteresisDir(deg(d), last, deg(8));

  it('with no memory it uses today borders', () => {
    expect(dirAt(0)).toBe('down');
    expect(dirAt(44)).toBe('down');
    expect(dirAt(46)).toBe('left');
    expect(dirAt(-46)).toBe('right');
    expect(dirAt(134)).toBe('left');
    expect(dirAt(136)).toBe('up');
    expect(dirAt(-136)).toBe('up');
    expect(dirAt(180)).toBe('up');
  });

  it('never flips within 8 degrees of 45 or 135', () => {
    for (const sign of [1, -1]) {
      const side: Dir = sign > 0 ? 'left' : 'right';
      const starts: Dir[] = ['down', side, 'up'];
      for (const border of [45, 135]) {
        for (const start of starts) {
          // Settle on `start` well inside its own region, then wobble around the border.
          let last: Dir = start;
          const home = start === 'down' ? 0 : start === 'up' ? 180 : 90 * sign;
          last = hysteresisDir(deg(home), last, deg(8));
          expect(last).toBe(start);
          // the border touches `start` only if it is one of the two regions that meet there
          const touches = (border === 45 && (start === 'down' || start === side)) || (border === 135 && (start === 'up' || start === side));
          if (!touches) continue;
          for (let k = 0; k < 200; k++) {
            const wobble = border + 7.9 * Math.sin(k);
            const got = hysteresisDir(sign * deg(wobble), last, deg(8));
            if (Math.abs(wobble - border) < 8) expect(got).toBe(last);
            last = got;
          }
        }
      }
    }
  });

  it('switches once rel is past the margin', () => {
    expect(dirAt(52, 'down')).toBe('down'); // 7 over the border
    expect(dirAt(54, 'down')).toBe('left'); // 9 over
    expect(dirAt(-54, 'down')).toBe('right');
    expect(dirAt(38, 'left')).toBe('left');
    expect(dirAt(36, 'left')).toBe('down');
    expect(dirAt(128, 'left')).toBe('left');
    expect(dirAt(128, 'up')).toBe('up');
    expect(dirAt(-128, 'up')).toBe('up');
    expect(dirAt(126, 'up')).toBe('left');
    expect(dirAt(-126, 'up')).toBe('right');
  });

  it('switches at once when rel is far from the remembered direction', () => {
    expect(dirAt(180, 'down')).toBe('up');
    expect(dirAt(0, 'up')).toBe('down');
    expect(dirAt(-90, 'left')).toBe('right');
    expect(dirAt(90, 'right')).toBe('left');
    expect(dirAt(0, 'left')).toBe('down');
  });

  it('left and right do not share a border across 0 or 180', () => {
    expect(dirAt(-60, 'left')).toBe('right');
    expect(dirAt(60, 'right')).toBe('left');
  });
});
