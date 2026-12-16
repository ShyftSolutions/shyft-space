// One person walks 3 s, stands 1.5 s, and so on; another watches. The walker's own picture runs at different rates, so
// their places arrive at different rhythms. However slow their picture is, the watcher must see a walk at least as even as
// the old rule gave (ease 12 times a second towards the newest place, with a sender that waited 66 ms).
import { describe, expect, it } from 'vitest';
import { WALK_SPEED } from '../../shared/movement';
import { DELAY_MS, MOVING_SPEED, SEND_GAP_MS, createMotion, pushSample, sampleAt, shownTime, steadyClock } from '../../src/remote-motion';

const FRAME = 1000 / 60;
const PER_MS = WALK_SPEED / 1000;
const CYCLE = 4500, WALK = 3000, TOTAL = 45000;
const LATENCY = 30;
const OLD_SEND_GAP = 66;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Length (ms) of the walker's next frame at time `t`. */
type Frames = (t: number, rand: () => number) => number;
const steady = (fps: number, wobble: number): Frames => (_t, rand) => 1000 / fps + (rand() * 2 - 1) * wobble;
/** Changes every 1.1 s, so also in the middle of a walk. */
const changing = (rates: number[]): Frames => (t, rand) => 1000 / rates[Math.floor(t / 1100) % rates.length] + (rand() * 2 - 1) * 2;
const anyRate = (rates: number[]): Frames => (_t, rand) => 1000 / rates[Math.floor(rand() * rates.length)];

interface Report { at: number; x: number; moving: boolean }

function reports(frames: Frames, sendGap: number, netJitter: number, seed: number): Report[] {
  const rand = rng(seed), net = rng(seed + 1000);
  const list: Report[] = [];
  let x = 0, last = -1e9, wasMoving = false;
  for (let t = 0; t < TOTAL; ) {
    const step = frames(t, rand);
    t += step;
    const moving = t % CYCLE < WALK;
    if (moving) x += PER_MS * Math.min(step, 50); // the game loop cuts a frame off at 50 ms
    if ((moving || wasMoving) && t - last >= sendGap) {
      list.push({ at: t + LATENCY + net() * netJitter, x, moving });
      last = t;
      wasMoving = moving;
    }
  }
  return list.sort((a, b) => a.at - b.at);
}

interface Seen {
  /** How far the shown speed is off the real one, as a share of it (root mean square). */
  off: number;
  /** Share of the frames in which a walking person does not move. */
  standing: number;
  /** Share of the frames in which a walking person's legs stand. */
  legsStill: number;
  /** The fastest single step, in real steps. */
  fastest: number;
  backwards: number;
  /** Frames in which a shown place was not a finite number. */
  notFinite: number;
}

/** What the watcher's browser does around a stall: the clock reads in 0.1 ms steps, and the real places are known. */
interface Extra {
  /** The time of a report is passed to `pushSample` rounded down to 0.1 ms, as the browser's clock gives it. */
  round?: boolean;
  /** When the stall ends (ms, time of the first bunch); the frames after it are looked at, see `Seen.resumed` and `Seen.lost`. */
  end?: number;
  /** The reports as they would have arrived with no stall: what the real place is. */
  truth?: Report[];
}

interface After extends Seen {
  /** Whether some frame up to a moment after `end` (the delay itself and two frames) shows a step of at least half a real step. */
  resumed: boolean;
  /** How far the shown place is from the real one (tiles) in the first frame 800 ms after `end`. */
  lost: number;
  /** The same, in the first frame 700 ms after `end`. */
  lost700: number;
}

/** Looks at the part of each walk from `from` to `to` (ms into it, on the walker's own clock). */
function watch(list: Report[], rule: 'new' | 'old', from: number, to: number, seed: number, extra: Extra = {}): After {
  const late = rng(seed + 2000);
  const m = createMotion(), o = { x: 0, y: 0, a: 0, speed: 0 };
  let clock = 0, next = 0, shown = 0, tx = 0, prev = 0;
  let n = 0, sum = 0, stood = 0, legs = 0, fastest = 0, backwards = 0, notFinite = 0, resumed = false, lost = 0, lost700 = 0, real = 0, seenTruth = 0, checked = false, checked700 = false;
  for (let f = 1; f * FRAME < TOTAL; f++) {
    const now = f * FRAME + late() * 3;
    for (; next < list.length && list[next].at <= now; next++) {
      pushSample(m, extra.round ? Math.floor(list[next].at * 10) / 10 : list[next].at, list[next].x, 0, 0, list[next].moving);
      tx = list[next].x;
    }
    clock = steadyClock(clock, FRAME, now);
    if (rule === 'new') {
      if (sampleAt(m, shownTime(m, clock, FRAME), o)) shown = o.x;
    } else shown += (tx - shown) * Math.min(1, (FRAME / 1000) * 12);
    const ratio = (shown - prev) / (PER_MS * FRAME);
    prev = shown;
    if (!Number.isFinite(shown)) notFinite++;
    if (ratio < -1e-6) backwards++;
    if (extra.truth && extra.end !== undefined) {
      for (; seenTruth < extra.truth.length && extra.truth[seenTruth].at <= now; seenTruth++) real = extra.truth[seenTruth].x;
      if (now >= extra.end + 700 && !checked700) { lost700 = Math.abs(real - shown); checked700 = true; }
      if (now >= extra.end + 800 && !checked) { lost = Math.abs(real - shown); checked = true; }
      if (now >= extra.end && now <= extra.end + DELAY_MS + 2 * FRAME && ratio >= 0.5) resumed = true;
    }
    const phase = (now - LATENCY - 130) % CYCLE;
    if (next === 0 || phase < from || phase > to) continue;
    n++;
    sum += (ratio - 1) ** 2;
    if (ratio < 0.05) stood++;
    if (rule === 'new' && o.speed <= MOVING_SPEED) legs++;
    fastest = Math.max(fastest, ratio);
  }
  return { off: Math.sqrt(sum / n), standing: stood / n, legsStill: legs / n, fastest, backwards, notFinite, resumed, lost, lost700 };
}

const SEEDS = [9, 23, 42, 77];
function seen(frames: Frames, rule: 'new' | 'old', sendGap: number, from: number, to: number, netJitter = 10): Seen {
  const all = SEEDS.map((s) => watch(reports(frames, sendGap, netJitter, s), rule, from, to, s));
  const mean = (k: keyof Seen) => all.reduce((a, r) => a + r[k], 0) / all.length;
  return { off: mean('off'), standing: mean('standing'), legsStill: mean('legsStill'), fastest: Math.max(...all.map((r) => r.fastest)), backwards: mean('backwards'), notFinite: mean('notFinite') };
}

const SENDERS: [string, Frames][] = [
  ['144 a second', steady(144, 0.5)],
  ['60 a second', steady(60, 1)],
  ['50 a second', steady(50, 1.5)],
  ['40 a second', steady(40, 2)],
  ['30 a second, even to 1 ms', steady(30, 1)],
  ['30 a second, even to 3 ms', steady(30, 3)],
  ['24 a second', steady(24, 3)],
  ['20 a second', steady(20, 4)],
  ['15 a second', steady(15, 4)],
  ['60, 20, 30 in turn', changing([60, 20, 30])],
  ['60 and 20 in turn', changing([60, 20])],
  ['every frame 16, 33 or 50 ms', anyRate([60, 30, 20])],
];
const PARTS: [string, number, number][] = [['the whole walk', 150, 2900], ['its first second', 150, 1000]];

const line = (s: Seen) => `off ${s.off.toFixed(2)} standing ${(s.standing * 100).toFixed(0)}% legs ${(s.legsStill * 100).toFixed(0)}% max ${s.fastest.toFixed(1)}`;

describe('someone walking, seen by another, whatever the rate of their own picture', () => {
  // The second sender is a page that still waits 66 ms: at 30 a second its gaps are 66 and 100 ms mixed.
  for (const gap of [SEND_GAP_MS, OLD_SEND_GAP]) {
    for (const [part, from, to] of PARTS) {
      it.each(SENDERS)(`reports at least ${gap} ms apart, ${part}: %s`, (name, frames) => {
        const before = seen(frames, 'old', OLD_SEND_GAP, from, to);
        const now = seen(frames, 'new', gap, from, to);
        if (process.env.SHOW) console.log(`${gap} | ${part} | ${name} | new ${line(now)} | old ${line(before)}`);
        expect(now.off).toBeLessThan(before.off);
        expect(now.standing).toBeLessThanOrEqual(0.03);
        expect(now.backwards).toBe(0);
      });
    }
  }
});

describe('someone walking on a network that delays each report by up to 40 ms', () => {
  it.each(SENDERS.filter(([name]) => /^(60|30|20)/.test(name)))('%s', (_name, frames) => {
    const before = seen(frames, 'old', OLD_SEND_GAP, 150, 2900, 40);
    const now = seen(frames, 'new', SEND_GAP_MS, 150, 2900, 40);
    expect(now.off).toBeLessThan(before.off);
    expect(now.standing).toBeLessThanOrEqual(0.03);
    expect(now.backwards).toBe(0);
  });
});

describe('someone walking when the network stops for a moment, so that the reports of that time arrive in one bunch', () => {
  const STALL_FROM = 1200;
  /**
   * What was sent during the stall arrives at its end, `apart` ms between two reports, and nothing overtakes it. A short
   * stall happens once in every walk; a long one (`every` infinite) only once, in the first.
   */
  function stalled(list: Report[], ms: number, apart: number, every = CYCLE): Report[] {
    let last = -1;
    return list.map((r) => {
      const phase = (r.at - LATENCY) % every;
      const held = phase >= STALL_FROM && phase < STALL_FROM + ms;
      last = Math.max(held ? r.at - phase + STALL_FROM + ms : r.at, last + apart);
      return { ...r, at: last };
    });
  }
  const endOf = (ms: number) => LATENCY + STALL_FROM + ms;

  describe.each([0.02, 0.05, 0.1, 0.2])('the bunch arrives %d ms apart, the time read in 0.1 ms steps', (apart) => {
    it.each([150, 200, 400, 600, 800, 1000])('%i ms: they catch up at a run, never backwards, and move again at once', (ms) => {
      const runs = SEEDS.map((s) => {
        const list = reports(steady(60, 1), SEND_GAP_MS, 10, s);
        const bunch = stalled(list, ms, apart);
        return {
          now: watch(bunch, 'new', 150, 2900, s, { round: true, end: endOf(ms), truth: list }),
          before: watch(stalled(reports(steady(60, 1), OLD_SEND_GAP, 10, s), ms, apart), 'old', 150, 2900, s),
        };
      });
      if (process.env.SHOW) for (const b of runs) console.log(`stall ${ms} apart ${apart} | new ${line(b.now)} resumed ${b.now.resumed} back700 ${b.now.lost700.toFixed(2)} | old ${line(b.before)}`);
      for (const { now } of runs) {
        if (ms >= 600) expect(now.lost700).toBeLessThan(0.6); // back at their real place, not frozen for half a second
        expect(now.fastest).toBeLessThan(ms <= 400 ? 2.5 : 4.5);
        expect(now.backwards).toBe(0);
        expect(now.resumed).toBe(true);
      }
      if (ms <= 400) {
        const off = (k: 'now' | 'before') => runs.reduce((a, b) => a + b[k].off, 0) / runs.length;
        expect(off('now')).toBeLessThan(off('before'));
      }
    });

    it.each([2000, 6000])('%i ms: never backwards, always a number, and back at their real place within 800 ms', (ms) => {
      for (const s of SEEDS) {
        const list = reports(steady(60, 1), SEND_GAP_MS, 10, s);
        const now = watch(stalled(list, ms, apart, Infinity), 'new', 150, 2900, s, { round: true, end: endOf(ms), truth: list });
        if (process.env.SHOW) console.log(`stall ${ms} apart ${apart} | ${line(now)} lost ${now.lost.toFixed(2)} not finite ${now.notFinite}`);
        expect(now.backwards).toBe(0);
        expect(now.notFinite).toBe(0);
        expect(now.lost).toBeLessThan(0.6);
      }
    });
  });
});

describe('shownTime: how far in the past someone is shown', () => {
  /** Reports every `gap` ms for `count` times from `start`, with a frame's `shownTime` in between; returns the delays seen. */
  function walk(m: ReturnType<typeof createMotion>, start: number, gap: number, count: number): number[] {
    const delays: number[] = [];
    for (let i = 0; i < count; i++) {
      const t = start + i * gap;
      pushSample(m, t, 2 + i * gap * PER_MS, 5, 0, i < count - 1);
      for (let at = t; at < t + gap; at += FRAME) delays.push(at - shownTime(m, at, FRAME));
    }
    return delays;
  }

  it('100 ms for someone who reports every 66 ms, 150 ms for someone who reports every 100 ms', () => {
    expect(walk(createMotion(), 1000, 1000 / 15, 40).at(-1)).toBeCloseTo(DELAY_MS, 0);
    expect(walk(createMotion(), 1000, 100, 40).at(-1)).toBeCloseTo(150, 0);
  });

  it('changes gently: never by more than 15% of the time that passes', () => {
    const m = createMotion();
    const delays = [...walk(m, 1000, 100, 20), ...walk(m, 3000, 1000 / 15, 40)];
    expect(Math.max(...delays)).toBeGreaterThan(140);
    for (let i = 1; i < delays.length; i++) expect(Math.abs(delays[i] - delays[i - 1])).toBeLessThanOrEqual(0.15 * FRAME + 1e-6);
  });

  it('keeps the rhythm someone had while they stand still, so their next walk is right from its first step', () => {
    const m = createMotion();
    walk(m, 1000, 100, 20);
    expect(m.interval).toBeCloseTo(100, 0);
    const delays = walk(m, 8000, 100, 5);
    expect(m.interval).toBeCloseTo(100, 0);
    for (const d of delays) expect(d).toBeCloseTo(150, 0);
  });

  it('reports that arrive in a bunch after a late one do not count as a faster rhythm', () => {
    const m = createMotion();
    walk(m, 1000, 100, 20);
    for (let i = 0; i < 5; i++) pushSample(m, 3500 + i, 9 + i * 0.36, 5, 0, true);
    expect(m.interval).toBeCloseTo(100, 0);
  });
});
