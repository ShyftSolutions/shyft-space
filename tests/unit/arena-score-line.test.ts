import { describe, expect, it } from 'vitest';
import { clockText, phaseParts } from '../../src/arena/scoreLine';

describe('the arena score line: the words and the countdown are separate parts', () => {
  it('clockText rounds up to the second and never goes negative', () => {
    expect(clockText(9000)).toBe('0:09');
    expect(clockText(8001)).toBe('0:09');
    expect(clockText(61000)).toBe('1:01');
    expect(clockText(-5)).toBe('0:00');
  });
  it('buy and play carry the countdown in its own part; the words never hold the digits', () => {
    expect(phaseParts('buy', 1, 9000)).toEqual({ words: 'Round 1 · Buy', clock: '0:09' });
    expect(phaseParts('play', 3, 75000)).toEqual({ words: 'Round 3', clock: '1:15' });
  });
  it('the other phases have no countdown (its part is hidden)', () => {
    expect(phaseParts('lobby', 0, 0).clock).toBe('');
    expect(phaseParts('roundEnd', 2, 0)).toEqual({ words: 'Round 2 over', clock: '' });
    expect(phaseParts('matchEnd', 5, 0)).toEqual({ words: 'Match over', clock: '' });
  });
});
