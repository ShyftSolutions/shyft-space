import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCrossTab, type LockManagerLike } from '../../src/reach-crosstab';

/** An in-memory lock manager that honours `ifAvailable`: the callback gets null while the name is held. */
function fakeLocks(): LockManagerLike {
  const held = new Set<string>();
  return {
    async request(name, _options, cb) {
      if (held.has(name)) return cb(null);
      held.add(name);
      try {
        return await cb({ name });
      } finally {
        held.delete(name);
      }
    },
  };
}

describe('cross-tab claims', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('lets exactly one of two tabs claim the same name at once', async () => {
    const locks = fakeLocks();
    const a = createCrossTab(locks);
    const b = createCrossTab(locks);
    const results = await Promise.all([a.claim('chime', 3000), b.claim('chime', 3000)]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('releases after the hold time', async () => {
    const locks = fakeLocks();
    const a = createCrossTab(locks);
    const b = createCrossTab(locks);
    expect(await a.claim('chime', 3000)).toBe(true);
    expect(await b.claim('chime', 3000)).toBe(false);
    await vi.advanceTimersByTimeAsync(2999);
    expect(await b.claim('chime', 3000)).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(await b.claim('chime', 3000)).toBe(true);
  });

  it('does not let different names block each other', async () => {
    const locks = fakeLocks();
    const a = createCrossTab(locks);
    expect(await a.claim('chime', 3000)).toBe(true);
    expect(await a.claim('os:ring:x', 3000)).toBe(true);
  });

  it('always says yes without Web Locks', async () => {
    const a = createCrossTab(undefined);
    expect(await a.claim('chime', 3000)).toBe(true);
    expect(await a.claim('chime', 3000)).toBe(true);
  });

  it('says yes when the lock manager throws or rejects', async () => {
    const throwing: LockManagerLike = {
      request: () => {
        throw new Error('nope');
      },
    };
    const rejecting: LockManagerLike = { request: () => Promise.reject(new Error('nope')) };
    expect(await createCrossTab(throwing).claim('chime', 3000)).toBe(true);
    expect(await createCrossTab(rejecting).claim('chime', 3000)).toBe(true);
  });
});
