import { describe, expect, it } from 'vitest';
import { CART_REVERSE_SPEED, CART_TOP_SPEED, cartAt, cartSlip, cartSpeed, stepCart, type CartInput, type CartState, type CartWorld } from '../../shared/cart';
import { bodyBlocked, deskAt, getWorld, isBlocking } from '../../shared/map';
import { ALLOWANCE_RATE, RUN_MULT, WALK_SPEED, freshAllowance, spendAllowance } from '../../shared/movement';

const open: CartWorld = { blocked: () => false, refused: () => false };
const GAS: CartInput = { gas: 1, steer: 0 };
const IDLE: CartInput = { gas: 0, steer: 0 };

function drive(s: CartState, input: CartInput | ((t: number) => CartInput), seconds: number, fps = 60, world = open, each?: (s: CartState, t: number) => void) {
  for (let i = 0; i < Math.round(seconds * fps); i++) {
    s = stepCart(s, typeof input === 'function' ? input(i / fps) : input, 1 / fps, world).state;
    each?.(s, (i + 1) / fps);
  }
  return s;
}

describe('driving a go-cart', () => {
  it('is faster than running, reaches full speed in about half a second and never goes over it', () => {
    expect(CART_TOP_SPEED).toBeGreaterThan(WALK_SPEED * RUN_MULT);
    expect(CART_TOP_SPEED).toBeLessThan(ALLOWANCE_RATE);
    let full = 0, most = 0;
    const weave = (t: number): CartInput => ({ gas: 1, steer: t < 1 ? 0 : Math.sin(t * 5) });
    drive(cartAt(0, 0, 0.3), weave, 8, 60, open, (s, t) => {
      most = Math.max(most, cartSpeed(s));
      if (!full && cartSpeed(s) > CART_TOP_SPEED * 0.97) full = t;
    });
    expect(full).toBeGreaterThan(0.3);
    expect(full).toBeLessThan(0.6);
    expect(most).toBeLessThanOrEqual(CART_TOP_SPEED + 1e-9);
  });

  it('rolls out a short way when let go, then stands quite still', () => {
    const fast = drive(cartAt(0, 0, 0), GAS, 1);
    const soon = drive(fast, IDLE, 0.2);
    expect(cartSpeed(soon)).toBeGreaterThan(1);
    const done = drive(fast, IDLE, 1);
    expect(cartSpeed(done)).toBe(0);
    expect(done.x - fast.x).toBeGreaterThan(1);
    expect(done.x - fast.x).toBeLessThan(3);
  });

  it('brakes, then reverses slowly', () => {
    const fast = drive(cartAt(0, 0, 0), GAS, 1);
    const back = drive(fast, { gas: -1, steer: 0 }, 2);
    expect(back.vx).toBeCloseTo(-CART_REVERSE_SPEED, 5);
  });

  it('slides sideways in a fast turn and grips again after it', () => {
    let most = 0;
    const turned = drive(drive(cartAt(0, 0, 0), GAS, 1), { gas: 1, steer: 1 }, 0.6, 60, open, (s) => (most = Math.max(most, cartSlip(s.a, s.vx, s.vy))));
    expect(most).toBeGreaterThan(2);
    const after = drive(turned, GAS, 1);
    expect(cartSlip(after.a, after.vx, after.vy)).toBeLessThan(0.1);
  });

  it('swings round to a direction from above, the short way', () => {
    const east = drive(cartAt(0, 0, 0), { gas: 0, steer: 0, aim: 0 }, 1);
    const north = drive(east, { gas: 0, steer: 0, aim: -Math.PI / 2 }, 0.6);
    expect(Math.sin(north.a)).toBeCloseTo(-1, 3);
    expect(north.a).toBeLessThan(0);
    expect(north.vy).toBeLessThan(-4);
  });

  it('ends in nearly the same place at 30 and at 144 frames a second', () => {
    // The keys change on a whole frame at both rates, so only the driving itself is compared.
    const lap = (t: number): CartInput => ({ gas: t < 2.5 - 1e-6 ? 1 : 0, steer: t > 1 - 1e-6 && t < 2 - 1e-6 ? 1 : 0 });
    const a = drive(cartAt(0, 0, 0), lap, 4, 30), b = drive(cartAt(0, 0, 0), lap, 4, 144);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.2); // after about 17 tiles
  });

  it('never goes through a wall, also with 100 ms frames, and bounces off a little', () => {
    // A wall half a body thick, met head on and at a slant.
    const wall: CartWorld = { blocked: (x) => x > 5 && x < 5.3, refused: () => false };
    for (const a of [0, 0.7, -1.2]) {
      let back = false;
      drive(cartAt(0, 0, a), GAS, 6, 10, wall, (s) => {
        expect(s.x).toBeLessThanOrEqual(5);
        if (s.vx < -0.5) back = true;
      });
      if (a === 0) expect(back).toBe(true);
    }
  });

  it('stays out of every wall and piece of furniture of the real office', () => {
    const w = getWorld();
    const world: CartWorld = { blocked: bodyBlocked, refused: () => false };
    let s = cartAt(w.spawn.x, w.spawn.y, 0);
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 400; i++) {
      s = stepCart({ ...s }, { gas: 1, steer: 0, aim: Math.floor(i / 8) * 2.399 + rnd() * 0.2 }, 0.1, world).state;
      expect(bodyBlocked(s.x, s.y)).toBe(false);
      expect(isBlocking(Math.floor(s.x), Math.floor(s.y))).toBe(false);
    }
  });

  it('asks the door rule at every small step and is pushed back, without asking again every frame', () => {
    const desk = getWorld().desks[0];
    let asked = 0, refusals = 0;
    const locked: CartWorld = {
      blocked: () => false,
      refused: (x, y, nx, ny) => {
        asked++;
        const into = deskAt(nx, ny)?.id === desk.id && deskAt(x, y)?.id !== desk.id;
        if (into) refusals++;
        return into;
      },
    };
    const seat = { x: desk.seat.x + 0.5, y: desk.seat.y + 0.5 };
    const s = cartAt(seat.x - 8, seat.y, 0);
    let longest = 0, last = s;
    drive(s, GAS, 3, 10, locked, (q) => {
      expect(deskAt(q.x, q.y)?.id).not.toBe(desk.id);
      longest = Math.max(longest, Math.hypot(q.x - last.x, q.y - last.y));
      last = q;
    });
    expect(longest).toBeGreaterThan(0.5); // frames moved most of a tile, yet no corner of the desk was crossed
    expect(asked).toBeGreaterThan(100);
    expect(refusals).toBeGreaterThan(0);
    expect(refusals).toBeLessThan(8); // three seconds of gas against it
  });
});

describe('a go-cart and the server’s move check', () => {
  /** Places sent every 63 ms at full speed; `arrives` says when the server sees each. */
  const refusals = (seconds: number, arrives: (t: number) => number) => {
    let a = freshAllowance(0, 0, 0), refused = 0;
    for (let t = 63; t <= seconds * 1000; t += 63) {
      const next = spendAllowance(a, { x: (CART_TOP_SPEED * t) / 1000, y: 0 }, arrives(t));
      if (next) a = next;
      else refused++;
    }
    return refused;
  };

  it('takes every move of ten seconds straight on', () => {
    expect(refusals(10, (t) => t)).toBe(0);
  });

  it('takes every move when the network stands still for a second and then delivers all at once', () => {
    expect(refusals(10, (t) => (t > 4000 && t < 5000 ? 5000 : t))).toBe(0);
  });
});
