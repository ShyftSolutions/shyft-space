import { describe, expect, it } from 'vitest';
import { foldText } from '../../src/shareStage';

// The one line a screen share folds to while the Pointing board is open.
describe('foldText', () => {
  it('names the sharer', () => {
    expect(foldText({ name: 'Ana', self: false })).toBe('Ana is sharing');
  });
  it('says "You are" for your own share', () => {
    expect(foldText({ name: 'You', self: true })).toBe('You are sharing');
  });
  it('counts the other shares that are running', () => {
    expect(foldText({ name: 'Ana', self: false }, 1)).toBe('Ana and 1 more are sharing');
    expect(foldText({ name: 'Ana', self: false }, 2)).toBe('Ana and 2 more are sharing');
    expect(foldText({ name: 'You', self: true }, 1)).toBe('You and 1 more are sharing');
  });
});
