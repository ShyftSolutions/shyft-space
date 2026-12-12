import { afterEach, describe, expect, it, vi } from 'vitest';
import { isUuid } from '../../shared/member';
import { getMemberId, newMemberUuid } from '../../src/join';
import { readLocal, writeLocal } from '../../src/storage';

// The test runner has no localStorage, which is exactly a browser that blocks site data.
describe('getMemberId without storage', () => {
  it('gives the same id every time in one page, so the player and the join message agree', () => {
    const first = getMemberId();
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(getMemberId()).toBe(first);
    expect(getMemberId()).toBe(first);
  });
});

describe('storage helpers', () => {
  it('read null and ignore writes when there is no storage, without throwing', () => {
    expect(() => writeLocal('k', 'v')).not.toThrow();
    expect(readLocal('k')).toBeNull();
    expect(() => writeLocal('k', null)).not.toThrow();
  });
});

// A plain http page at a LAN address is not a secure context: crypto.randomUUID does not exist there.
describe('newMemberUuid without crypto.randomUUID', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('still makes a version 4 id the server accepts, and a different one each time', () => {
    vi.stubGlobal('crypto', { getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto), randomUUID: undefined });
    const a = newMemberUuid();
    const b = newMemberUuid();
    expect(isUuid(a)).toBe(true);
    expect(a[14]).toBe('4');
    expect('89ab').toContain(a[19]);
    expect(a).toBe(a.toLowerCase());
    expect(b).not.toBe(a);
  });
});
