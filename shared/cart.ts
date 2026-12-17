// How a go-cart drives. Pure: the keys, the time and the office's rules go in, the next state comes out, so it can be tested without a
// page. The browser moves its own cart with it and reports the place like any other move; the server's checks are the same as on foot.

/** The fastest a cart goes, in tiles a second. Below the server's allowance (shared/movement.ts), with room for a network hiccup of over a second. */
export const CART_TOP_SPEED = 7.5;
/** How fast it goes backwards. */
export const CART_REVERSE_SPEED = 3;
/** Most cart messages the server takes from one person in a second. */
export const CART_PER_SECOND = 4;

/** Speed gained, lost while braking, and lost while rolling out, in tiles a second, each second. */
const ACCEL = 17;
const BRAKE = 28;
const ROLL = 12;
/** How fast the sideways part of the speed goes (per second): low is slidey. Top-down the cart swings round by itself, so it grips better there. */
const GRIP = 5;
const GRIP_AIM = 8;
/** How fast the front turns, in radians a second: with the steering keys, and swinging round to a direction. */
const STEER_RATE = 2.9;
const SWING_RATE = 10;
/** The share of the speed a wall gives back, and the slowest hit that bounces at all. */
const BOUNCE = 0.3;
const BOUNCE_FROM = 2;
/** A closed door pushes back this fast, and the pedals do nothing for a moment, so it is not asked again every frame. */
const DOOR_PUSH = 2;
const DOOR_PAUSE = 0.4;
/** The longest single step (seconds): at top speed about 0.06 tiles, far less than a wall or a doorway. */
const MAX_STEP = 1 / 120;
/** Slower than this counts as standing. */
const STILL = 0.05;

export interface CartState {
  x: number;
  y: number;
  /** Where the front points (radians, as a person's facing). */
  a: number;
  vx: number;
  vy: number;
  /** Seconds left in which the pedals do nothing (after a closed door). */
  pause: number;
}

export interface CartInput {
  /** 1 = gas, -1 = brake, then reverse. */
  gas: number;
  /** -1 = left, 1 = right. */
  steer: number;
  /** Top-down: the direction to swing round to; the gas is then on by itself. */
  aim?: number | null;
}

/** What a cart asks before every small step. */
export interface CartWorld {
  /** A body standing here would be in a wall or furniture. */
  blocked(x: number, y: number): boolean;
  /** Going from here to there is not allowed (a locked desk, a closed or full room). */
  refused(x: number, y: number, nx: number, ny: number): boolean;
}

export interface CartStep {
  state: CartState;
  /** How hard it hit something, in tiles a second (0 = nothing). */
  bump: number;
  /** The step a door refused, if one did. */
  refusedAt: { x: number; y: number } | null;
}

export const cartAt = (x: number, y: number, a: number): CartState => ({ x, y, a, vx: 0, vy: 0, pause: 0 });
export const cartSpeed = (s: { vx: number; vy: number }): number => Math.hypot(s.vx, s.vy);

/** How fast a cart pointing at `a` slides sideways. */
export const cartSlip = (a: number, vx: number, vy: number): number => Math.abs(vy * Math.cos(a) - vx * Math.sin(a));

const toward = (v: number, goal: number, by: number) => (v < goal ? Math.min(goal, v + by) : Math.max(goal, v - by));
const turnBetween = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** Where the cart is `dt` seconds later. It moves in small steps and asks `world` before each, however long the frame was. */
export function stepCart(from: CartState, input: CartInput, dt: number, world: CartWorld): CartStep {
  const s = { ...from };
  let bump = 0;
  let refusedAt: CartStep['refusedAt'] = null;
  const steps = Math.max(1, Math.ceil(dt / MAX_STEP - 1e-9));
  const h = dt / steps;
  for (let i = 0; i < steps; i++) {
    const aiming = input.aim !== undefined && input.aim !== null;
    let gas = Math.max(-1, Math.min(1, input.gas));
    if (aiming) {
      const left = turnBetween(s.a, input.aim!);
      s.a += Math.max(-SWING_RATE * h, Math.min(SWING_RATE * h, left));
      gas = Math.max(0.15, Math.cos(left)); // easy on the gas until the front points the right way
    } else {
      s.a += input.steer * STEER_RATE * h;
    }
    if (s.pause > 0) {
      s.pause = Math.max(0, s.pause - h);
      gas = 0;
    }

    // Split the speed into what goes where the front points and what slides sideways.
    const c = Math.cos(s.a), n = Math.sin(s.a);
    let along = s.vx * c + s.vy * n;
    let side = s.vy * c - s.vx * n;
    if (gas > 0) along = toward(along, Math.max(along, CART_TOP_SPEED), (along < 0 ? BRAKE : ACCEL) * gas * h);
    else if (gas < 0) along = toward(along, -CART_REVERSE_SPEED, (along > 0 ? BRAKE : ACCEL) * -gas * h);
    else along = toward(along, 0, ROLL * h);
    side *= Math.exp(-(aiming ? GRIP_AIM : GRIP) * h);
    if (gas === 0) side = toward(side, 0, ROLL * h);
    s.vx = along * c - side * n;
    s.vy = along * n + side * c;
    const speed = cartSpeed(s);
    if (speed > CART_TOP_SPEED) {
      s.vx *= CART_TOP_SPEED / speed;
      s.vy *= CART_TOP_SPEED / speed;
    } else if (gas === 0 && speed < STILL) {
      s.vx = s.vy = 0;
    }

    // Walls and furniture, one direction at a time, so a cart slides along them.
    let nx = s.x + s.vx * h, ny = s.y;
    if (world.blocked(nx, ny)) {
      nx = s.x;
      bump = Math.max(bump, Math.abs(s.vx));
      s.vx = Math.abs(s.vx) > BOUNCE_FROM ? -s.vx * BOUNCE : 0;
    }
    ny = s.y + s.vy * h;
    if (world.blocked(nx, ny)) {
      ny = s.y;
      bump = Math.max(bump, Math.abs(s.vy));
      s.vy = Math.abs(s.vy) > BOUNCE_FROM ? -s.vy * BOUNCE : 0;
    }
    if (nx === s.x && ny === s.y) continue;
    if (world.refused(s.x, s.y, nx, ny)) {
      refusedAt = { x: nx, y: ny };
      const dx = nx - s.x, dy = ny - s.y, d = Math.hypot(dx, dy);
      bump = Math.max(bump, cartSpeed(s));
      s.vx = (-dx / d) * DOOR_PUSH;
      s.vy = (-dy / d) * DOOR_PUSH;
      s.pause = DOOR_PAUSE;
      continue;
    }
    s.x = nx;
    s.y = ny;
  }
  return { state: s, bump, refusedAt };
}
