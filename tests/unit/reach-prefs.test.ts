import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS, REACH_KEY, loadReachPrefs, saveReachPrefs } from '../../src/reach-prefs';

function memory(initial?: string | null) {
  let value: string | null = initial ?? null;
  return {
    get: (key: string) => (key === REACH_KEY ? value : null),
    set: (key: string, v: string | null) => {
      if (key === REACH_KEY) value = v;
    },
    peek: () => value,
  };
}

describe('reach prefs', () => {
  it('has the documented defaults and key', () => {
    expect(REACH_KEY).toBe('shyft.reach.v1');
    expect(DEFAULT_PREFS).toEqual({ notify: true, sound: true, volume: 0.5, hideNames: false, offerDone: false });
  });

  it('loads defaults when there is no key, bad JSON, or a throwing store', () => {
    expect(loadReachPrefs(memory())).toEqual(DEFAULT_PREFS);
    expect(loadReachPrefs(memory('{not json'))).toEqual(DEFAULT_PREFS);
    expect(loadReachPrefs(memory('"a string"'))).toEqual(DEFAULT_PREFS);
    expect(loadReachPrefs(memory('null'))).toEqual(DEFAULT_PREFS);
    const throwing = {
      get: () => {
        throw new Error('blocked');
      },
      set: () => {
        throw new Error('blocked');
      },
    };
    expect(loadReachPrefs(throwing)).toEqual(DEFAULT_PREFS);
    expect(() => saveReachPrefs(DEFAULT_PREFS, throwing)).not.toThrow();
  });

  it('clamps the volume and falls back per field on wrong types', () => {
    expect(loadReachPrefs(memory('{"volume":7}')).volume).toBe(1);
    expect(loadReachPrefs(memory('{"volume":-3}')).volume).toBe(0);
    expect(loadReachPrefs(memory('{"volume":"loud"}')).volume).toBe(0.5);
    expect(loadReachPrefs(memory('{"volume":null}')).volume).toBe(0.5);
    expect(loadReachPrefs(memory('{"notify":"yes"}')).notify).toBe(true);
    expect(loadReachPrefs(memory('{"sound":1,"hideNames":"no","offerDone":0}'))).toEqual(DEFAULT_PREFS);
    expect(loadReachPrefs(memory('{"notify":false,"hideNames":true}'))).toEqual({ ...DEFAULT_PREFS, notify: false, hideNames: true });
  });

  it('round-trips through save then load', () => {
    const store = memory();
    const prefs = { notify: false, sound: false, volume: 0.25, hideNames: true, offerDone: true };
    saveReachPrefs(prefs, store);
    expect(loadReachPrefs(store)).toEqual(prefs);
  });
});
