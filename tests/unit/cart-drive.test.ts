// When Shift is for the go-cart, what the held keys ask of it, and how it stops (src/cart-drive.ts).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CartWorld } from '../../shared/cart';
import { CART_PER_SECOND } from '../../shared/cart';
import { CART_CHANGE_MS, CartDriver, SHIFT_HOLD_MS, ShiftTap, cartKeys, holdTogglesCart, shiftFocusFree } from '../../src/cart-drive';

/** Plays keys against the rule the way src/main.ts does: every key down is told first, then Shift starts a tap if no modifier is held. */
function play(steps: [at: number, what: 'down' | 'up', code: string, modifier?: boolean][], until = 1000): number[] {
  const tap = new ShiftTap(), summoned: number[] = [];
  for (let t = 0; t <= until; t += 10) {
    for (const [at, what, code, modifier] of steps) {
      if (at !== t) continue;
      if (what === 'down') {
        tap.key(code);
        if (/^Shift/.test(code) && !modifier) tap.press(t);
      } else if (/^Shift/.test(code) && tap.release()) summoned.push(t);
    }
    if (tap.heldLongEnough(t)) summoned.push(t);
  }
  return summoned;
}

describe('Shift and the go-cart', () => {
  it('comes when Shift is let go', () => {
    expect(play([[0, 'down', 'ShiftLeft'], [90, 'up', 'ShiftLeft']])).toEqual([90]);
  });
  it('comes once when Shift is held, after a moment, and not again on letting go', () => {
    expect(play([[0, 'down', 'ShiftRight'], [700, 'up', 'ShiftRight']])).toEqual([SHIFT_HOLD_MS]);
  });
  it('a held Shift never puts your own cart away, a tap does', () => {
    expect(holdTogglesCart(false)).toBe(true);
    expect(holdTogglesCart(true)).toBe(false);
    const tap = new ShiftTap();
    tap.press(0);
    expect(tap.heldLongEnough(SHIFT_HOLD_MS)).toBe(true); // the hold is used up, so letting go is not a tap
    expect(tap.release()).toBe(false);
    tap.press(1000);
    expect(tap.release()).toBe(true);
  });
  it('is left to the game with the focus on a bar button, not in a panel or on a button reached with Tab elsewhere', () => {
    const f = { inBar: false, inPanel: false, inCallPanel: false, focusVisible: false };
    expect(shiftFocusFree({ ...f, inBar: true })).toBe(true);
    expect(shiftFocusFree({ ...f, inBar: true, focusVisible: true })).toBe(true);
    expect(shiftFocusFree(f)).toBe(true); // a clicked button
    expect(shiftFocusFree({ ...f, inPanel: true })).toBe(false);
    expect(shiftFocusFree({ ...f, focusVisible: true })).toBe(false);
    expect(shiftFocusFree({ ...f, inPanel: true, inCallPanel: true })).toBe(true);
  });
  it('comes while driving keys are held or pressed', () => {
    expect(play([[0, 'down', 'KeyW'], [50, 'down', 'ShiftLeft'], [80, 'down', 'ArrowLeft'], [120, 'up', 'ShiftLeft']])).toEqual([120]);
  });
  it('stays away for ? (Shift and /)', () => {
    expect(play([[0, 'down', 'ShiftLeft'], [100, 'down', 'Slash'], [160, 'up', 'Slash'], [400, 'up', 'ShiftLeft']])).toEqual([]);
  });
  it('stays away for Shift+Tab', () => {
    expect(play([[0, 'down', 'ShiftLeft'], [60, 'down', 'Tab'], [90, 'up', 'Tab'], [130, 'up', 'ShiftLeft']])).toEqual([]);
  });
  it('stays away for Cmd+Shift+4, whichever goes down first', () => {
    expect(play([[0, 'down', 'ShiftLeft'], [80, 'down', 'MetaLeft'], [190, 'down', 'Digit4'], [500, 'up', 'ShiftLeft']])).toEqual([]);
    expect(play([[0, 'down', 'MetaLeft'], [80, 'down', 'ShiftLeft', true], [190, 'down', 'Digit4'], [500, 'up', 'ShiftLeft']])).toEqual([]);
  });
  it('stays away for Ctrl, Alt and letters typed as capitals', () => {
    for (const code of ['ControlLeft', 'AltLeft', 'KeyH', 'Space']) expect(play([[0, 'down', 'ShiftLeft'], [50, 'down', code], [300, 'up', 'ShiftLeft']])).toEqual([]);
  });
  it('changes less often than the server allows', () => {
    const d = new CartDriver();
    let n = 0;
    for (let t = 5000; t < 6000; t += 10) if (d.mayChange(t)) n++;
    expect(n).toBeLessThanOrEqual(CART_PER_SECOND);
    expect(d.mayChange(6000 + CART_CHANGE_MS)).toBe(true);
  });
});

describe('the driving keys', () => {
  const held = (...down: string[]) => (...codes: string[]) => codes.some((c) => down.includes(c));
  it('first person: gas, brake and steering, with every steering key', () => {
    expect(cartKeys('3d', held('KeyW', 'KeyA'))).toEqual({ gas: 1, steer: -1 });
    expect(cartKeys('3d', held('ArrowDown', 'ArrowRight'))).toEqual({ gas: -1, steer: 1 });
    expect(cartKeys('3d', held('KeyE'))).toEqual({ gas: 0, steer: 1 });
  });
  it('top-down: a direction, or none', () => {
    expect(cartKeys('2d', held('KeyW')).aim).toBeCloseTo(-Math.PI / 2);
    expect(cartKeys('2d', held('ArrowLeft', 'KeyS')).aim).toBeCloseTo((3 * Math.PI) / 4);
    expect(cartKeys('2d', held()).aim).toBeNull();
  });
});

describe('the cart between frames', () => {
  const open: CartWorld = { blocked: () => false, refused: () => false };
  const me = () => ({ x: 0, y: 0, a: 0, moving: false });
  it('counts as moving while it rolls with no key held, and not once it stands', () => {
    const d = new CartDriver(), p = me();
    for (let i = 0; i < 30; i++) d.step(p, { gas: 1, steer: 0 }, 1 / 60, open, i * 16);
    d.step(p, { gas: 0, steer: 0 }, 1 / 60, open, 500);
    expect(p.moving).toBe(true);
    for (let i = 0; i < 60; i++) d.step(p, { gas: 0, steer: 0 }, 1 / 60, open, 520 + i * 16);
    expect(p.moving).toBe(false);
  });
  it('does not roll on after a stop', () => {
    const d = new CartDriver(), p = me();
    for (let i = 0; i < 60; i++) d.step(p, { gas: 1, steer: 0 }, 1 / 60, open, i * 16);
    Object.assign(p, { x: 20, y: 20 }); // the server put them somewhere else
    d.stop();
    d.step(p, { gas: 0, steer: 0 }, 1 / 60, open, 1000);
    expect(p).toMatchObject({ x: 20, y: 20, moving: false });
  });
  it('shakes the view for a moment after a hard hit only', () => {
    const d = new CartDriver(), p = me();
    const wall: CartWorld = { blocked: (x) => x > 4, refused: () => false };
    let most = 0;
    for (let i = 0; i < 60; i++) {
      d.step(p, { gas: 1, steer: 0 }, 1 / 60, wall, i * 16);
      most = Math.max(most, Math.abs(d.shake(i * 16 + 8)));
    }
    expect(most).toBeGreaterThan(0.002);
    expect(most).toBeLessThan(0.05);
    expect(d.shake(5000)).toBe(0);
  });
});

describe('the cart in src/main.ts', () => {
  const main = fs.readFileSync(path.resolve(__dirname, '../../src/main.ts'), 'utf8');
  it('stands still when the Pointing board opens: rolling on could end the call of the room you are in', () => {
    expect(main).toMatch(/onOpenChange: \(open\) => \{\s*if \(open\) \{[^}]*\bstopCart\(\);/);
  });
  it('stands still when the server moves you and when the connection changes', () => {
    for (const why of ['correct', 'teleport']) expect(main, why).toMatch(new RegExp(`stopWalk\\('${why}'\\);\\s*stopCart\\(\\);`));
    expect(main).toMatch(/sendGate\.lose\(\);[^\n]*\n\s*stopCart\(\);/);
  });
});
