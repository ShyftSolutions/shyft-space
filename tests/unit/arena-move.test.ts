import { describe, expect, it } from 'vitest';
import { RUN_MULT, WALK_SPEED, freshAllowance, spendAllowance } from '../../shared/movement';

// A match player's moves are checked with the same distance allowance as everyone else's (server/app.ts).
describe('the speed check for match players', () => {
  const RUN = WALK_SPEED * RUN_MULT;
  /** A small seeded generator, so the delays are the same every run. */
  const seeded = (seed: number) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);

  /** Moves sent every `every` ms at `speed` tiles a second; `arrives` says when the server sees the move sent at `t`. Returns how many were refused. */
  function refusals(seconds: number, speed: number, arrives: (t: number) => number, every = 66) {
    let a = freshAllowance(0, 5, 0), refused = 0;
    for (let t = every; t <= seconds * 1000; t += every) {
      const next = spendAllowance(a, { x: (speed * t) / 1000, y: 5 }, arrives(t));
      if (next) a = next;
      else refused++;
    }
    return refused;
  }

  it('never refuses running, for a minute, when arrival delays swing up to 300 ms and the order is kept', () => {
    const random = seeded(7);
    let last = 0;
    const arrives = (t: number) => (last = Math.max(last, t + random() * 300));
    expect(refusals(60, RUN, arrives)).toBe(0);
  });

  it('never refuses running when the connection stalls for a second and delivers everything at once', () => {
    expect(refusals(20, RUN, (t) => (t > 8000 && t < 9000 ? 9000 : t))).toBe(0);
  });

  it('refuses a jump of 15 tiles', () => {
    expect(spendAllowance(freshAllowance(0, 5, 0), { x: 15, y: 5 }, 100)).toBeNull();
    expect(spendAllowance(freshAllowance(0, 5, 0), { x: 15, y: 5 }, 60_000)).toBeNull(); // waiting buys no more than a second of running
  });

  it('refuses steady running at twice the speed within 3 seconds', () => {
    let a = freshAllowance(0, 5, 0), firstRefused = -1;
    for (let t = 66; t <= 10_000 && firstRefused < 0; t += 66) {
      const next = spendAllowance(a, { x: (RUN * 2 * t) / 1000, y: 5 }, t);
      if (next) a = next;
      else firstRefused = t;
    }
    expect(firstRefused).toBeGreaterThan(0);
    expect(firstRefused).toBeLessThanOrEqual(3000);
  });
});
