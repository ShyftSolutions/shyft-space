import { describe, expect, it } from 'vitest';
import { adminKeyFrom } from '../../src/admin-key';

describe('adminKeyFrom', () => {
  it('reads the key from the hash and takes it out of the address', () => {
    expect(adminKeyFrom('', '#admin=letmein', null)).toEqual({
      key: 'letmein', cleanSearch: '', cleanHash: '', store: 'letmein',
    });
  });

  it('still reads the key from the query', () => {
    expect(adminKeyFrom('?admin=letmein', '', null)).toEqual({
      key: 'letmein', cleanSearch: '', cleanHash: '', store: 'letmein',
    });
  });

  it('lets the hash win when both are there, and cleans both', () => {
    expect(adminKeyFrom('?admin=old', '#admin=new', 'older')).toEqual({
      key: 'new', cleanSearch: '', cleanHash: '', store: 'new',
    });
  });

  it('uses the remembered key when the address has none, and leaves storage alone', () => {
    expect(adminKeyFrom('?perf', '#x', 'kept')).toEqual({
      key: 'kept', cleanSearch: '?perf', cleanHash: '#x', store: undefined,
    });
  });

  it('has no key when neither the address nor storage has one', () => {
    expect(adminKeyFrom('', '', null)).toEqual({ key: undefined, cleanSearch: '', cleanHash: '', store: undefined });
  });

  it('counts an empty remembered key as none', () => {
    expect(adminKeyFrom('', '', '').key).toBeUndefined();
  });

  it('forgets the key on an empty hash value', () => {
    expect(adminKeyFrom('', '#admin=', 'kept')).toEqual({
      key: undefined, cleanSearch: '', cleanHash: '', store: null,
    });
  });

  it('forgets the key on an empty query value', () => {
    expect(adminKeyFrom('?admin=', '', 'kept')).toEqual({
      key: undefined, cleanSearch: '', cleanHash: '', store: null,
    });
  });

  it('keeps other parameters exactly, in order', () => {
    expect(adminKeyFrom('?perf&admin=x', '', null).cleanSearch).toBe('?perf');
    expect(adminKeyFrom('?calldebug&admin=x&perf', '', null).cleanSearch).toBe('?calldebug&perf');
    expect(adminKeyFrom('', '#perf&admin=x', null).cleanHash).toBe('#perf');
    expect(adminKeyFrom('', '#perf', null).cleanHash).toBe('#perf');
    expect(adminKeyFrom('?a=1%202&admin=x&b=%7E', '', null).cleanSearch).toBe('?a=1%202&b=%7E');
  });

  it('does not touch a parameter that only starts with admin', () => {
    const r = adminKeyFrom('?administrator=1', '', null);
    expect(r).toEqual({ key: undefined, cleanSearch: '?administrator=1', cleanHash: '', store: undefined });
    expect(adminKeyFrom('?administrator=1&admin=x', '', null).cleanSearch).toBe('?administrator=1');
  });

  it('decodes + and %20 as before', () => {
    expect(adminKeyFrom('?admin=a+b', '', null).key).toBe('a b');
    expect(adminKeyFrom('', '#admin=a%20b', null).key).toBe('a b');
  });
});
