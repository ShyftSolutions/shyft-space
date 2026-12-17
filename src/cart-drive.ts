// Your own go-cart: when Shift summons it, which keys drive it, and its speed between frames. The driving itself is in shared/cart.ts
// and how carts look in src/cart.ts. No page here, so the rules can be tested.
import { stepCart, type CartInput, type CartStep, type CartWorld } from '../shared/cart';
import type { ViewMode } from '../shared/protocol';

/** Holding Shift this long (ms) counts, without waiting for it to be let go. */
export const SHIFT_HOLD_MS = 200;
/** The least time (ms) between two changes, so the server (4 a second) always takes them. */
export const CART_CHANGE_MS = 300;

const isShift = (code: string) => code === 'ShiftLeft' || code === 'ShiftRight';
const isDriveKey = (code: string) => /^(Key[WASDQE]|Arrow(Up|Down|Left|Right))$/.test(code);

/** Holding Shift gets you into a go-cart, never out of it: in one, only a tap puts it away (people hold Shift to go faster). */
export const holdTogglesCart = (inCart: boolean) => !inCart;

/**
 * Whether the focused element leaves Shift to the game. A bar button does (closing the keys card leaves the focus there); an open panel
 * and a button reached with Tab do not. The call panel's own buttons keep the focus after a click, which is no reason to keep you on foot.
 */
export function shiftFocusFree(f: { inBar: boolean; inPanel: boolean; inCallPanel: boolean; focusVisible: boolean }): boolean {
  if (f.inBar) return true;
  return !(f.inPanel && !f.inCallPanel) && !f.focusVisible;
}

/**
 * Shift on its own gets you into a go-cart and out of it: when it is let go, or after a moment of holding it. Another key in between
 * (`?`, Shift+Tab, a screenshot's Cmd+Shift+4) means Shift was for that key; the driving keys may be held.
 */
export class ShiftTap {
  private since: number | null = null;

  /** Shift went down, and the keys are the game's. */
  press(now: number) {
    this.since = now;
  }
  /** Any key went down, whoever it was for. */
  key(code: string) {
    if (!isShift(code) && !isDriveKey(code)) this.since = null;
  }
  /** Shift was let go: true when that is a tap. */
  release(): boolean {
    const tap = this.since !== null;
    this.since = null;
    return tap;
  }
  /** Once a frame: true once, when it has been held long enough. */
  heldLongEnough(now: number): boolean {
    if (this.since === null || now - this.since < SHIFT_HOLD_MS) return false;
    this.since = null;
    return true;
  }
  cancel() {
    this.since = null;
  }
}

/** What the held keys ask of the cart. First person: gas, brake and steering. Top-down: the direction to go. */
export function cartKeys(mode: ViewMode, held: (...codes: string[]) => boolean): CartInput {
  const up = +held('KeyW', 'ArrowUp') - +held('KeyS', 'ArrowDown');
  if (mode === '3d') return { gas: up, steer: +held('KeyD', 'ArrowRight', 'KeyE') - +held('KeyA', 'ArrowLeft', 'KeyQ') };
  const across = +held('KeyD', 'ArrowRight') - +held('KeyA', 'ArrowLeft');
  return { gas: 0, steer: 0, aim: up || across ? Math.atan2(-up, across) : null };
}

/** Above this speed (tiles a second) the cart counts as moving, with or without a key held. */
const ROLLING = 0.1;
/** A hit at least this hard shakes the first-person view, for this long (ms). */
const SHAKE_FROM = 2.5;
const SHAKE_MS = 220;

export class CartDriver {
  private vx = 0;
  private vy = 0;
  private pause = 0;
  private hit = 0;
  private hitAt = -Infinity;
  private changedAt = -Infinity;

  /** Stands still at once: whenever something else decides where you are (the server, a lost connection, build mode...). */
  stop() {
    this.vx = this.vy = this.pause = 0;
  }
  get rolling(): boolean {
    return Math.hypot(this.vx, this.vy) > ROLLING;
  }
  /** Whether the cart may come or go now; a change counts from here. */
  mayChange(now: number): boolean {
    if (now - this.changedAt < CART_CHANGE_MS) return false;
    this.changedAt = now;
    return true;
  }
  /** Drives `who` for `dt` seconds. */
  step(who: { x: number; y: number; a: number; moving: boolean }, input: CartInput, dt: number, world: CartWorld, now: number): CartStep {
    const r = stepCart({ x: who.x, y: who.y, a: who.a, vx: this.vx, vy: this.vy, pause: this.pause }, input, dt, world);
    who.x = r.state.x;
    who.y = r.state.y;
    who.a = r.state.a;
    this.vx = r.state.vx;
    this.vy = r.state.vy;
    this.pause = r.state.pause;
    who.moving = this.rolling;
    if (r.bump >= SHAKE_FROM) {
      this.hit = r.bump;
      this.hitAt = now;
    }
    return r;
  }
  /** How far a hit tilts the first-person view right now (radians). */
  shake(now: number): number {
    const t = (now - this.hitAt) / SHAKE_MS;
    return t >= 0 && t < 1 ? Math.sin(t * Math.PI * 4) * (1 - t) * 0.004 * this.hit : 0;
  }
}
