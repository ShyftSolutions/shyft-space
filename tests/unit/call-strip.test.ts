import { describe, expect, it } from 'vitest';
import { stripShown } from '../../src/callStrip';

// Whether the call panel shows while the Pointing board is open (it shrinks to one row of small tiles).
describe('stripShown', () => {
  const base = { compact: true, tiles: 2, sharing: false, foldShown: false };

  it('shows in a call of two or more', () => {
    expect(stripShown(base)).toBe(true);
    expect(stripShown({ ...base, tiles: 5 })).toBe(true);
  });
  it('hides when you are alone (only your own tile), not sharing, nothing folded', () => {
    expect(stripShown({ ...base, tiles: 1 })).toBe(false);
  });
  it('shows alone while you are sharing', () => {
    expect(stripShown({ ...base, tiles: 1, sharing: true })).toBe(true);
  });
  it('shows alone while a folded share is waiting', () => {
    expect(stripShown({ ...base, tiles: 1, foldShown: true })).toBe(true);
  });
  it('shows alone while a share is docked beside the board (it lives in the strip\'s page)', () => {
    expect(stripShown({ ...base, tiles: 1, dockedShown: true })).toBe(true);
    expect(stripShown({ ...base, tiles: 0, dockedShown: true })).toBe(true);
  });
  it('a docked share counts like a folded one: neither shows it for nobody else, once it is gone', () => {
    expect(stripShown({ ...base, tiles: 1, dockedShown: false })).toBe(false);
  });
  it('treats no tiles like alone', () => {
    expect(stripShown({ ...base, tiles: 0 })).toBe(false);
  });
  it('never hides the normal panel (board closed), even alone', () => {
    expect(stripShown({ compact: false, tiles: 1, sharing: false, foldShown: false })).toBe(true);
    expect(stripShown({ compact: false, tiles: 0, sharing: false, foldShown: false })).toBe(true);
  });
});
