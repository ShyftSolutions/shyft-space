import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { boardKey } from '../../src/pointing/keys';
import { keyTarget } from '../../src/hudKeys';

// What the office does with a key while the Pointing board is open.
describe('boardKey', () => {
  const k = (code: string, key = '', mods: { metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean } = {}) => boardKey({ code, key, ...mods });

  it('Escape and P close the board', () => {
    expect(k('Escape', 'Escape')).toBe('close');
    expect(k('KeyP', 'p')).toBe('close');
  });

  it('M, C and V stay with the office (mic, camera, view)', () => {
    expect(k('KeyM', 'm')).toBe('office');
    expect(k('KeyC', 'c')).toBe('office');
    expect(k('KeyV', 'v')).toBe('office');
  });

  it('everything else belongs to the board, so nothing walks and Tab moves focus inside it', () => {
    for (const [code, key] of [
      ['KeyW', 'w'], ['KeyA', 'a'], ['KeyS', 's'], ['KeyD', 'd'],
      ['ArrowUp', 'ArrowUp'], ['ArrowDown', 'ArrowDown'], ['ArrowLeft', 'ArrowLeft'], ['ArrowRight', 'ArrowRight'],
      ['Space', ' '], ['Enter', 'Enter'], ['Tab', 'Tab'], ['KeyG', 'g'], ['KeyB', 'b'], ['KeyX', 'x'], ['KeyF', 'f'],
      ['Equal', '+'], ['Minus', '-'], ['ShiftLeft', 'Shift'],
    ]) {
      expect(k(code, key), code).toBe('board');
    }
  });

  it('a key with Ctrl, Alt or Meta is a browser shortcut, never an office or close key', () => {
    expect(k('KeyP', 'p', { ctrlKey: true })).toBe('board');
    expect(k('KeyM', 'm', { metaKey: true })).toBe('board');
    expect(k('KeyV', 'v', { altKey: true })).toBe('board');
  });
});

// With the board open, the board's keys and the overlay's focus rule (F1, src/hudKeys.ts) agree.
describe('the board and the key rule F1', () => {
  const ctx = { focus: 'bar' as const, focusFromKeyboard: true, pointerLocked: false, typing: false, builderActive: false, overlayOpen: true };

  it('M, C and V (the office keys the board lets through) are the game\'s even with a bar button focused', () => {
    for (const key of ['KeyM', 'KeyC', 'KeyV']) expect(keyTarget({ ...ctx, key }), key).toBe('game');
  });

  it('Space and Enter on a focused bar button press it (the board never covers the bar, so mic, camera and Share stay reachable)', () => {
    for (const key of ['Space', 'Enter']) expect(keyTarget({ ...ctx, key }), key).toBe('control');
  });

  it('src/main.ts handles the board keys before the F1 rule, and counts the open board as an open overlay for Esc', () => {
    const main = fs.readFileSync(path.resolve(__dirname, '../../src/main.ts'), 'utf8');
    expect(main.indexOf('const action = boardKey(e);')).toBeGreaterThan(-1);
    expect(main.indexOf('const action = boardKey(e);')).toBeLessThan(main.indexOf('const who = keyTarget({'));
    const open = main.slice(main.indexOf('function hudOverlayOpen()'));
    expect(open.slice(0, open.indexOf('\n}'))).toMatch(/pointingBoard\.isOpen/);
  });
});
