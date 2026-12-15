import { describe, expect, it } from 'vitest';
import { KEYS_SEEN_KEY, KEYS_SEEN_VALUE, keysCardFirstTime } from '../../src/hudText';

describe('keysCardFirstTime (the keys card opens by itself once per browser)', () => {
  it('shows it when the browser has no flag yet', () => {
    expect(keysCardFirstTime(null)).toBe(true);
  });
  it('does not show it again once the flag is stored', () => {
    expect(keysCardFirstTime(KEYS_SEEN_VALUE)).toBe(false);
  });
  it('shows it again for any value that is not the one this version writes', () => {
    expect(keysCardFirstTime('')).toBe(true);
    expect(keysCardFirstTime('0')).toBe(true);
    expect(keysCardFirstTime('true')).toBe(true);
  });
  it('with storage blocked nothing can be read back (null), so it shows on every load until closed', () => {
    for (let load = 0; load < 3; load++) expect(keysCardFirstTime(null)).toBe(true);
  });
  it('the flag has one fixed name', () => {
    expect(KEYS_SEEN_KEY).toBe('keysSeen');
    expect(KEYS_SEEN_VALUE).toBe('1');
  });
});
