import { describe, expect, it } from 'vitest';
import {
  LINK_DWELL_MS, LINK_MEMORY_MS, MAX_OPEN, STILL_DRIFT, computeLinks, nextRecent, pairKey, prevFrom, settledSince,
  type DwellInput, type LinkOptions, type LinkPlayer, type LinkResult, type OfficeInput, type WaitEntry,
} from '../../shared/proximity';

const player = (id: string, x: number, y: number, kind: LinkPlayer['status']['kind'] = 'available'): LinkPlayer => ({
  id, x, y, status: { kind },
});

/** One position message at walk speed (3.6 tiles/s every 66 ms) and at running speed (x 1.8). */
const WALK = 0.24;
const RUN = 0.43;
const STEP_MS = 66;

const linked = (r: LinkResult, a: string, b: string) =>
  r.links.some((l) => l.kind === 'conversation' && pairKey(l.a, l.b) === pairKey(a, b));

/** Calls `computeLinks` tick after tick as the server does, carrying `prev`, `waiting` and `recent` between calls. */
class Sim {
  prev = new Set<string>();
  waiting: ReadonlyMap<string, WaitEntry> = new Map();
  recent: ReadonlyMap<string, number> = new Map();
  constructor(private office: OfficeInput = {}, private opts: LinkOptions = {}) {}
  step(players: LinkPlayer[], now: number): LinkResult {
    const r = computeLinks(players, this.prev, this.opts, this.office, {
      now, dwellMs: LINK_DWELL_MS, waiting: this.waiting, recent: this.recent,
    });
    this.prev = prevFrom(r.links);
    this.waiting = r.waiting;
    this.recent = nextRecent(this.recent, r.conversations, now);
    return r;
  }
}

// The lobby (x 14-25, rows 19-26) and the corridor on row 17 (x 1-38) are open floor with no desks.
const Y = 19.5;

describe('the constants', () => {
  it('are half a second, one tile and two seconds', () => {
    expect(LINK_DWELL_MS).toBe(500);
    expect(STILL_DRIFT).toBe(1.0);
    expect(LINK_MEMORY_MS).toBe(2000);
  });
});

describe('settledSince', () => {
  const a = player('a', 15.5, Y);
  const b = player('b', 17.5, Y);

  it('starts a wait at `now` with the vector between the two', () => {
    expect(settledSince(undefined, a, b, 100)).toEqual({ since: 100, dx: 2, dy: 0 });
  });
  it('gives the same vector whichever side is passed first', () => {
    expect(settledSince(undefined, b, a, 100)).toEqual(settledSince(undefined, a, b, 100));
  });
  it('keeps the entry while the vector changed by at most the drift', () => {
    const entry = settledSince(undefined, a, b, 0);
    expect(settledSince(entry, a, player('b', 18.5, Y), 300)).toBe(entry);
    expect(settledSince(entry, player('a', 16.2, Y + 0.7), player('b', 18.2, Y + 0.7), 300)).toBe(entry);
  });
  it('restarts the wait when the vector changed by more than the drift', () => {
    const entry = settledSince(undefined, a, b, 0);
    const next = settledSince(entry, a, player('b', 18.6, Y), 300);
    expect(next.since).toBe(300);
    expect(next.dx).toBeCloseTo(3.1);
    expect(next.dy).toBe(0);
  });
  it('never restarts with an infinite drift (range-only wait)', () => {
    const entry = settledSince(undefined, a, b, 0);
    expect(settledSince(entry, a, player('b', 15.5, Y + 2.9), 300, Infinity)).toBe(entry);
  });
});

describe('a new open-floor pair waits before it links', () => {
  it('links two people standing 2 tiles apart after half a second, not before', () => {
    const sim = new Sim();
    const ps = [player('a', 15.5, Y), player('b', 17.5, Y)];
    for (const now of [0, 250, 499]) {
      const r = sim.step(ps, now);
      expect(linked(r, 'a', 'b'), `at ${now}`).toBe(false);
      expect(r.conversations).toEqual([]);
      expect(r.waiting.get(pairKey('a', 'b'))?.since).toBe(0);
    }
    expect(linked(sim.step(ps, 500), 'a', 'b')).toBe(true);
  });

  it('restarts the wait when the pair leaves range in between', () => {
    const sim = new Sim();
    sim.step([player('a', 15.5, Y), player('b', 17.5, Y)], 0);
    const away = sim.step([player('a', 15.5, Y), player('b', 19.5, Y)], 300);
    expect(away.waiting.has(pairKey('a', 'b'))).toBe(false);
    const back = [player('a', 15.5, Y), player('b', 17.5, Y)];
    for (const now of [400, 600, 899]) expect(linked(sim.step(back, now), 'a', 'b'), `at ${now}`).toBe(false);
    expect(linked(sim.step(back, 900), 'a', 'b')).toBe(true);
  });

  it('never links a pair standing 3.5 tiles apart (the extra tile is for linked pairs only)', () => {
    const sim = new Sim();
    const ps = [player('a', 15.5, Y), player('b', 19, Y)];
    for (let now = 0; now <= 5000; now += 200) expect(sim.step(ps, now).links).toEqual([]);
  });
});

describe('walking past never links', () => {
  it('a person walking straight past someone standing, one tile to the side', () => {
    const sim = new Sim();
    const b = player('b', 20.5, 18.5);
    let now = 0;
    for (let x = 15.5; x <= 25.5; x += WALK, now += STEP_MS) {
      expect(linked(sim.step([player('a', x, 17.5), b], now), 'a', 'b'), `a at ${x.toFixed(2)}`).toBe(false);
    }
  });

  it('two people walking towards and past each other, one tile to the side', () => {
    const sim = new Sim();
    let now = 0;
    for (let i = 0; i <= 42; i++, now += STEP_MS) {
      const r = sim.step([player('a', 15.5 + i * WALK, 17.5), player('b', 25.5 - i * WALK, 18.5)], now);
      expect(linked(r, 'a', 'b'), `step ${i}`).toBe(false);
    }
  });

  it('two people walking head-on along the same line', () => {
    const sim = new Sim();
    let now = 0;
    for (let i = 0; i <= 42; i++, now += STEP_MS) {
      const r = sim.step([player('a', 15.5 + i * WALK, Y), player('b', 25.5 - i * WALK, Y)], now);
      expect(linked(r, 'a', 'b'), `step ${i}`).toBe(false);
    }
  });

  it('a person circling someone standing, 2 tiles out', () => {
    const sim = new Sim();
    const b = player('b', 19.5, 22.5);
    let now = 0;
    for (let i = 0; i < 120; i++, now += STEP_MS) {
      const t = (i * WALK) / 2; // angle walked, at walk speed on a circle of radius 2
      const r = sim.step([player('a', 19.5 + 2 * Math.cos(t), 22.5 + 2 * Math.sin(t)), b], now);
      expect(linked(r, 'a', 'b'), `step ${i}`).toBe(false);
    }
  });
});

describe('walking together links', () => {
  // Columns 14 and 16 are open from row 1 to row 26; a walks down x 14.5, b 1.5 tiles to the right.
  const AX = 14.5, BX = 16;

  it('two people walking side by side, in step', () => {
    const sim = new Sim();
    let first: number | undefined;
    for (let i = 0, now = 0; i < 20; i++, now += STEP_MS) {
      const r = sim.step([player('a', AX, 2.5 + i * WALK), player('b', BX, 2.5 + i * WALK)], now);
      if (linked(r, 'a', 'b') && first === undefined) first = now;
    }
    expect(first).toBeGreaterThanOrEqual(500);
    expect(first).toBeLessThan(500 + STEP_MS);
  });

  // Each client sends its position on its own schedule, so the server sees one a message ahead of the other.
  for (const [speed, step] of [['walking', WALK], ['running', RUN]] as const) {
    it(`two people ${speed} side by side, out of step`, () => {
      const sim = new Sim();
      let ay = 2.5, by = 2.5, now = 0;
      let first: number | undefined;
      const check = () => {
        if (linked(sim.step([player('a', AX, ay), player('b', BX, by)], now), 'a', 'b') && first === undefined) first = now;
      };
      for (let i = 0; i < 20; i++) {
        ay += step;
        check();
        now += STEP_MS / 2;
        by += step;
        check();
        now += STEP_MS / 2;
      }
      expect(first).toBeGreaterThanOrEqual(500);
      expect(first).toBeLessThan(500 + STEP_MS);
    });

    it(`two people ${speed} side by side, with one a whole message late`, () => {
      const sim = new Sim();
      let ay = 2.5, by = 2.5, now = 0;
      let first: number | undefined;
      const check = () => {
        if (linked(sim.step([player('a', AX, ay), player('b', BX, by)], now), 'a', 'b') && first === undefined) first = now;
      };
      for (let i = 0; i < 20; i++) {
        ay += step;
        check();
        now += STEP_MS / 2;
        // b's message at step 3 arrives with the next one: b is two steps behind a for a moment.
        if (i !== 3) {
          by += i === 4 ? 2 * step : step;
          check();
        }
        now += STEP_MS / 2;
      }
      expect(first).toBeGreaterThanOrEqual(500);
      expect(first).toBeLessThan(500 + STEP_MS);
    });
  }

  // Where "together" ends at walk speed: the vector between two people whose paths differ by an angle t changes by
  // 2 x 1.8 x sin(t/2) tiles in half a second, which passes the 1-tile drift at about 32 degrees.
  const diverging = (deg: number) => {
    const sim = new Sim();
    const half = (deg / 2) * (Math.PI / 180);
    let ever = false;
    for (let i = 0, now = 0; i < 30; i++, now += STEP_MS) {
      const d = i * WALK;
      // Both head up the lobby from near the spawn point, a turned left and b turned right.
      const a = player('a', 19 - d * Math.sin(half), 25.5 - d * Math.cos(half));
      const b = player('b', 20.5 + d * Math.sin(half), 25.5 - d * Math.cos(half));
      ever ||= linked(sim.step([a, b], now), 'a', 'b');
    }
    return ever;
  };
  it('two people walking the same way but drifting apart at 25 degrees still link', () => {
    expect(diverging(25)).toBe(true);
  });
  it('two people drifting apart at 45 degrees do not', () => {
    expect(diverging(45)).toBe(false);
  });
});

describe('pairs that skip the wait', () => {
  const ps = [player('a', 15.5, Y), player('b', 17.5, Y)];
  const dwell = (over: Partial<DwellInput> = {}): DwellInput => ({
    now: 10_000, dwellMs: LINK_DWELL_MS, waiting: new Map(), recent: new Map(), ...over,
  });

  it('a pair linked on the last tick stays linked', () => {
    const r = computeLinks(ps, new Set([pairKey('a', 'b')]), {}, {}, dwell());
    expect(linked(r, 'a', 'b')).toBe(true);
  });
  it('a pair that was in one conversation less than 2 s ago links at once', () => {
    const r = computeLinks(ps, new Set(), {}, {}, dwell({ recent: new Map([[pairKey('a', 'b'), 10_000 - LINK_MEMORY_MS]]) }));
    expect(linked(r, 'a', 'b')).toBe(true);
  });
  it('a pair that was in one conversation more than 2 s ago waits', () => {
    const r = computeLinks(ps, new Set(), {}, {}, dwell({ recent: new Map([[pairKey('a', 'b'), 10_000 - LINK_MEMORY_MS - 1]]) }));
    expect(linked(r, 'a', 'b')).toBe(false);
    expect(r.waiting.has(pairKey('a', 'b'))).toBe(true);
  });

  it('two members of one conversation linked only through a third link at once when they step into range', () => {
    const sim = new Sim();
    const chain = [player('a', 15.5, Y), player('b', 18, Y), player('c', 20.5, Y)];
    for (const now of [0, 200, 400]) sim.step(chain, now);
    const r = sim.step(chain, 600);
    expect(r.conversations[0].members).toEqual(['a', 'b', 'c']);
    expect(linked(r, 'a', 'c')).toBe(false);
    const closer = sim.step([player('a', 15.5, Y), player('b', 18, Y), player('c', 18.4, Y)], 700);
    expect(linked(closer, 'a', 'c')).toBe(true);
  });
});

describe('everything else stays as today', () => {
  const dwell: DwellInput = { now: 0, dwellMs: LINK_DWELL_MS, waiting: new Map(), recent: new Map() };
  const same = (ps: LinkPlayer[], office: OfficeInput = {}) => {
    const today = computeLinks(ps, new Set(), {}, office);
    const withDwell = computeLinks(ps, new Set(), {}, office, dwell);
    expect(withDwell.links).toEqual(today.links);
    expect(withDwell.conversations).toEqual(today.conversations);
    expect(withDwell.links.length).toBeGreaterThan(0);
  };
  const SEAT_A = { x: 6.5, y: 12.5 };
  const SEAT_B = { x: 10.5, y: 12.5 };
  const DESK_A = 'desk-5-13';

  it('a private meeting room', () => {
    same([player('a', 2.5, 2.5), player('b', 11.5, 7.5)]);
  });
  it('a private (cubicle) desk', () => {
    same([player('a', SEAT_A.x, SEAT_A.y), player('b', 6.5, 11.5)], { cubiclePods: new Set(['pod-1']) });
  });
  it('a locked desk with its owner and a guest', () => {
    same([player('owner', SEAT_A.x, SEAT_A.y), player('guest', 6.5, 11.5)], { locked: new Map([[DESK_A, new Set(['owner', 'guest'])]]) });
  });
  it('ambient pod neighbours', () => {
    same([player('a', SEAT_A.x, SEAT_A.y), player('b', SEAT_B.x, SEAT_B.y)]);
  });
  it('two players of an Arena match', () => {
    same([player('a', 15.5, Y), player('b', 16.5, Y)], { match: new Set(['a', 'b']) });
  });

  it('a linked pair stays linked out to 4 tiles and drops beyond, on the same call as today', () => {
    const sim = new Sim();
    for (const now of [0, 500]) sim.step([player('a', 15.5, Y), player('b', 17.5, Y)], now);
    expect(linked(sim.step([player('a', 15.5, Y), player('b', 19.4, Y)], 600), 'a', 'b')).toBe(true);
    expect(linked(sim.step([player('a', 15.5, Y), player('b', 19.6, Y)], 700), 'a', 'b')).toBe(false);
  });

  it('omitting the dwell, or a dwell of 0, gives exactly today\'s result', () => {
    const ps = [player('a', 15.5, Y), player('b', 17.5, Y), player('c', 22, Y)];
    const today = computeLinks(ps);
    expect(today.waiting.size).toBe(0);
    expect(computeLinks(ps, new Set(), {}, {}, { ...dwell, dwellMs: 0 })).toEqual(today);
  });
});

describe('waiting people are not in the conversation', () => {
  it('someone waiting next to a linked pair is not a member yet', () => {
    const sim = new Sim();
    for (const now of [0, 500]) sim.step([player('a', 15.5, Y), player('b', 17, Y)], now);
    const r = sim.step([player('a', 15.5, Y), player('b', 17, Y), player('c', 14.5, Y)], 600);
    expect(r.conversations).toHaveLength(1);
    expect(r.conversations[0].members).toEqual(['a', 'b']);
    expect(r.links.some((l) => l.a === 'c' || l.b === 'c')).toBe(false);
    expect(linked(sim.step([player('a', 15.5, Y), player('b', 17, Y), player('c', 14.5, Y)], 1100), 'a', 'c')).toBe(true);
  });

  it('a ninth person settling next to a full group is in overflow only once the wait is over, and stays there', () => {
    const sim = new Sim();
    const crowd = Array.from({ length: MAX_OPEN }, (_, i) => player(`p${i}`, 15 + i * 0.2, Y));
    for (const now of [0, 500]) sim.step(crowd, now);
    const ninth = [...crowd, player(`p${MAX_OPEN}`, 15 + MAX_OPEN * 0.2, Y)];
    for (const now of [600, 900, 1099]) expect(sim.step(ninth, now).overflow.size, `at ${now}`).toBe(0);
    for (const now of [1100, 1300, 1500]) expect([...sim.step(ninth, now).overflow], `at ${now}`).toEqual([`p${MAX_OPEN}`]);
  });
});

describe('the wait only ever withholds a link', () => {
  // A small seeded generator, so a failure always reproduces.
  const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

  it('links with the wait are a subset of today\'s for the same prev, over random layouts', () => {
    // Open floor with no desks and at most MAX_OPEN people. Two cases fall outside a strict subset and are left out
    // on purpose: past the cap, a waiting pair can split a group so a ninth person fits; and seated pod neighbours
    // keep their ambient link while the person walking up to them still waits (both are links today's rule makes
    // without the waiting person).
    const rand = rng(42);
    for (let run = 0; run < 400; run++) {
      const n = 2 + Math.floor(rand() * (MAX_OPEN - 1));
      const ps = Array.from({ length: n }, (_, i) => player(`p${i}`, 14.2 + rand() * 11.6, 17.2 + rand() * 9.6));
      const prev = new Set<string>();
      const waiting = new Map<string, WaitEntry>();
      const recent = new Map<string, number>();
      const now = 10_000;
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const key = pairKey(ps[i].id, ps[j].id);
          if (rand() < 0.3) prev.add(key);
          if (rand() < 0.4) waiting.set(key, { since: now - rand() * 1000, dx: rand() * 4 - 2, dy: rand() * 4 - 2 });
          if (rand() < 0.2) recent.set(key, now - rand() * 4000);
        }
      }
      const today = new Set(computeLinks(ps, prev).links.map((l) => `${pairKey(l.a, l.b)}/${l.context}`));
      const dwelt = computeLinks(ps, prev, {}, {}, { now, dwellMs: LINK_DWELL_MS, waiting, recent });
      for (const l of dwelt.links) expect(today.has(`${pairKey(l.a, l.b)}/${l.context}`), `run ${run}`).toBe(true);
    }
  });
});

describe('nextRecent', () => {
  it('stamps every two members of each conversation and forgets pairs older than the memory', () => {
    const before = new Map([[pairKey('x', 'y'), 1000], [pairKey('x', 'z'), 3500]]);
    const r = nextRecent(before, [{ id: 'a', context: 'open', label: 'Nearby', members: ['a', 'b', 'c'] }], 4000);
    expect(r).toEqual(new Map([
      [pairKey('x', 'z'), 3500],
      [pairKey('a', 'b'), 4000], [pairKey('a', 'c'), 4000], [pairKey('b', 'c'), 4000],
    ]));
  });
});
