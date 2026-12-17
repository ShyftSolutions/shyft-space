// Looking up and down in first person: the tilt (pitch), how the mouse changes it, where it puts the horizon, and the
// "invert" setting. Pure, so the arithmetic is tested without a browser; the tilt itself lives in main.ts and is never shared.
import { deviceStorage } from './storage';

/** The most the view tilts either way: 60 degrees. */
export const PITCH_MAX = Math.PI / 3;

/** Radians of tilt per pixel of mouse movement; the same as turning. */
export const LOOK_SENS = 0.0028;

/** Keeps a tilt within the limits; anything that isn't a number counts as level. */
export function clampPitch(p: number): number {
  if (!Number.isFinite(p)) return 0;
  return Math.max(-PITCH_MAX, Math.min(PITCH_MAX, p));
}

/** In a go-cart the cockpit stays put on the screen, so looking up and down is limited: this far either way, on top of the cart's resting tilt. */
export const CART_LOOK_UP = (14 * Math.PI) / 180;
export const CART_LOOK_DOWN = (10 * Math.PI) / 180;
export interface PitchLimits { up: number; down: number }
export const CART_LOOK: PitchLimits = { up: CART_LOOK_UP, down: CART_LOOK_DOWN };

/** The tilt after the mouse moved `movementY` pixels: moving it up looks up, unless inverted. `limits` (a cart) narrows the range, with no dead zone: it stops at the limit. */
export function mouseLook(pitch: number, movementY: number, invert: boolean, sens = LOOK_SENS, limits?: PitchLimits): number {
  const p = clampPitch(pitch - movementY * sens * (invert ? -1 : 1));
  return limits ? Math.max(-limits.down, Math.min(limits.up, p)) : p;
}

/** How long (ms) getting into a cart takes to ease a steeper view into the cart's range. */
export const CART_EASE_MS = 200;

/** The tilt `dtMs` later for someone in a cart: inside the range it stays; outside it eases in over about `CART_EASE_MS` (at once when `still`). Pure. */
export function easeIntoCart(pitch: number, dtMs: number, still: boolean, limits: PitchLimits = CART_LOOK): number {
  const target = Math.max(-limits.down, Math.min(limits.up, pitch));
  if (target === pitch) return pitch;
  if (still) return target;
  const next = target + (pitch - target) * Math.exp(-Math.max(0, dtMs) / (CART_EASE_MS / 4));
  return Math.abs(next - target) < 0.01 ? target : next;
}

/** The screen row of the horizon in a picture `h` rows tall; `K` is the renderer's pixels per world unit at distance 1. */
export function horizonRow(h: number, K: number, pitch: number): number {
  return h / 2 + K * Math.tan(pitch);
}

export const INVERT_KEY = 'shyft.invertLook';

const storage = deviceStorage;

/** Whether the device remembers "invert mouse up/down"; off unless it was ticked. */
export function readInvert(store: Pick<Storage, 'getItem'> | undefined = storage()): boolean {
  try {
    return store?.getItem(INVERT_KEY) === '1';
  } catch {
    return false;
  }
}

/** Remembers the setting on this device; storage that refuses is ignored. */
export function writeInvert(on: boolean, store: Pick<Storage, 'setItem' | 'removeItem'> | undefined = storage()) {
  try {
    if (on) store?.setItem(INVERT_KEY, '1');
    else store?.removeItem(INVERT_KEY);
  } catch {
    /* nothing to do: the setting just won't be remembered */
  }
}
