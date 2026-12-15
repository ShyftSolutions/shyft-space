import { describe, expect, it } from 'vitest';
import { isGuestId } from '../../src/pointing/guest';

describe('isGuestId', () => {
  it('a browser-made UUID is a member', () => {
    expect(isGuestId('3f2b8c1e-5d4a-4e6f-9a7b-0c1d2e3f4a5b')).toBe(false);
    expect(isGuestId('3F2B8C1E-5D4A-4E6F-9A7B-0C1D2E3F4A5B')).toBe(false);
  });
  it('anything else is a guest, as the server decides it (the client never holds an eph- id)', () => {
    expect(isGuestId('not-a-uuid')).toBe(true);
    expect(isGuestId('eph-3')).toBe(true);
    expect(isGuestId('')).toBe(true);
  });
});
