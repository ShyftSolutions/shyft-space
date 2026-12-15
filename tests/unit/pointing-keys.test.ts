import { describe, expect, it } from 'vitest';
import { boardKey } from '../../src/pointing/keys';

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
