import { describe, expect, it } from 'vitest';
import { callDebugOn } from '../../src/call-debug';

describe('callDebugOn', () => {
  it('is on only when the address has calldebug', () => {
    expect(callDebugOn('?calldebug')).toBe(true);
    expect(callDebugOn('?admin=x&calldebug=1')).toBe(true);
    expect(callDebugOn('')).toBe(false);
    expect(callDebugOn('?admin=x')).toBe(false);
  });
});
