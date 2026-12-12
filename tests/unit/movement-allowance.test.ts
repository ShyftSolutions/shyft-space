import { describe, expect, it } from 'vitest';
import { ALLOWANCE_CAP, ALLOWANCE_RATE, RUN_MULT, WALK_SPEED, freshAllowance, spendAllowance, type Allowance } from '../../shared/movement';

const RUN = WALK_SPEED * RUN_MULT;

/**
 * An honest client sends its position 15 times a second while moving at `speed` along x; `arrives` maps when a message
 * was sent to when the server sees it. Returns how many moves the allowance refuses and how far the accepted ones got.
 */
function play(speed: number, arrives: (sentMs: number) => number, sends = 60) {
  let a: Allowance = freshAllowance(0, 0, 0);
  let refused = 0;
  let firstRefused = -1;
  for (let i = 1; i <= sends; i++) {
    const sent = (i * 1000) / 15;
    const next = spendAllowance(a, { x: (speed * sent) / 1000, y: 0 }, arrives(sent));
    if (!next) {
      refused++;
      if (firstRefused < 0) firstRefused = sent;
      continue;
    }
    a = next;
  }
  return { refused, firstRefused, reached: a.x };
}

const even = (t: number) => t;
const pairs = (t: number) => Math.ceil(t / 133.34 - 1e-9) * 133.34;
const hiccup = (t: number) => (t > 900 && t < 1100 ? 1100 : t);
const stall = (t: number) => (t > 1000 && t < 2500 ? 2500 : t);

describe('movement allowance (feature: move checks)', () => {
  it('fills at one and a half times running speed and holds about one second of it', () => {
    expect(ALLOWANCE_RATE).toBeCloseTo(RUN * 1.5, 6);
    expect(ALLOWANCE_CAP).toBeCloseTo(ALLOWANCE_RATE + 0.3, 6);
  });

  for (const [label, speed] of [['walking', WALK_SPEED], ['running', RUN]] as const) {
    for (const [how, arrives] of [['evenly', even], ['in pairs (67 ms jitter)', pairs], ['after one 200 ms hiccup', hiccup], ['after a 1.5 s stall, all at once', stall]] as const) {
      it(`accepts every move of an honest ${label} client whose messages arrive ${how}`, () => {
        const r = play(speed, arrives);
        expect(r.refused).toBe(0);
        expect(r.reached).toBeCloseTo(speed * 4, 6);
      });
    }
  }

  it('refuses twice running speed kept up within about 3.5 s, and over ten seconds lets through no more than the rate plus the cap', () => {
    // Starting from a full allowance the cheater gets the cap (about 10 tiles) for free, then is held to the fill rate.
    const r = play(RUN * 2, even, 150);
    expect(r.refused).toBeGreaterThan(0);
    expect(r.firstRefused).toBeLessThan(3500);
    expect(r.reached).toBeLessThanOrEqual(ALLOWANCE_RATE * 10 + ALLOWANCE_CAP + 1e-9);
  });

  it('refuses a 12-tile jump and spends nothing on it', () => {
    const a = freshAllowance(5, 5, 0);
    expect(spendAllowance(a, { x: 17, y: 5 }, 0)).toBeNull();
    expect(spendAllowance(a, { x: 5, y: 15 }, 0)).not.toBeNull(); // the full allowance is still there for 10 tiles
  });

  it('a minute standing still buys no more than the cap', () => {
    const a = freshAllowance(0, 0, 0);
    const later = 60_000;
    expect(spendAllowance(a, { x: ALLOWANCE_CAP + 0.01, y: 0 }, later)).toBeNull();
    const ok = spendAllowance(a, { x: ALLOWANCE_CAP - 0.01, y: 0 }, later);
    expect(ok).not.toBeNull();
    expect(ok!.tiles).toBeCloseTo(0.01, 6);
  });

  it('a move spends its length from the last accepted position, and time refills it', () => {
    const a = freshAllowance(0, 0, 0);
    const b = spendAllowance(a, { x: 3, y: 4 }, 0)!;
    expect(b).toMatchObject({ x: 3, y: 4, at: 0 });
    expect(b.tiles).toBeCloseTo(ALLOWANCE_CAP - 5, 6);
    const c = spendAllowance(b, { x: 3, y: 4 }, 100)!; // standing still: nothing spent, a tenth of a second filled
    expect(c.tiles).toBeCloseTo(ALLOWANCE_CAP - 5 + ALLOWANCE_RATE / 10, 6);
  });

  it('does not let a clock going backwards drain or fill the allowance', () => {
    const a = freshAllowance(0, 0, 1000);
    const b = spendAllowance(a, { x: 1, y: 0 }, 500)!;
    expect(b.tiles).toBeCloseTo(ALLOWANCE_CAP - 1, 6);
  });
});
