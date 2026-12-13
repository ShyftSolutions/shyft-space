import { describe, expect, it } from 'vitest';
import { INTENDED, OPENS, OPEN_ORDER, WHERES, selectWheres, statesFor } from '../../tools/e2e/ui-states.mjs';

describe('the UI sweep state table', () => {
  it('lists every open in the walking order, once', () => {
    expect([...OPEN_ORDER].sort()).toEqual(Object.keys(OPENS).sort());
    expect(new Set(OPEN_ORDER).size).toBe(OPEN_ORDER.length);
  });

  it('gives every open a way in, a way out and a way to tell it is open', () => {
    for (const [id, o] of Object.entries(OPENS)) {
      expect(typeof o.open, id).toBe('function');
      expect(typeof o.close, id).toBe('function');
      expect(typeof o.isOpen, id).toBe('function');
      expect(o.probe.sel, id).toBeTruthy();
    }
  });

  it('only lets a place offer opens that exist, and has a unique id and a way in for each place', () => {
    const ids = WHERES.map((w) => w.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const w of WHERES) {
      expect(typeof w.enter, w.id).toBe('function');
      for (const o of w.opens) expect(OPENS[o as keyof typeof OPENS], `${w.id} → ${o}`).toBeDefined();
    }
  });

  it('lists intended overlaps with a reason each', () => {
    for (const [a, b, why] of INTENDED) {
      expect(a && b && why).toBeTruthy();
    }
  });

  it('walks a place alone, then each open, then each pair, in order', () => {
    const where = { id: 't', label: 't', opens: ['status', 'admin', 'pets'], enter: async () => {} };
    expect(statesFor(where).map((s) => s.id)).toEqual(['none', 'status', 'status+admin', 'status+pets', 'admin', 'admin+pets', 'pets']);
  });

  it('walks a timed place singles first, so the important states come before the phase ends', () => {
    const where = { id: 't', label: 't', opens: ['status', 'admin', 'pets'], enter: async () => {}, live: async () => true };
    expect(statesFor(where).map((s) => s.id)).toEqual(['none', 'status', 'admin', 'pets', 'status+admin', 'status+pets', 'admin+pets']);
  });

  it('does not walk the pair of a share and the call it needs', () => {
    const ids = statesFor({ id: 't', label: 't', opens: ['call', 'share', 'status'], enter: async () => {} }).map((s) => s.id);
    expect(ids).toContain('share');
    expect(ids).not.toContain('call+share');
  });

  it('narrows to the opens named, with every other open as their partner', () => {
    const ids = statesFor({ id: 't', label: 't', opens: ['status', 'admin', 'pets'], enter: async () => {} }, ['admin']).map((s) => s.id);
    expect(ids).toEqual(['none', 'status+admin', 'admin', 'admin+pets']);
  });

  it('picks the quick places by default, all with --full, and a named place or group alone', () => {
    expect(selectWheres([], false).every((w) => w.quick)).toBe(true);
    expect(selectWheres([], true)).toHaveLength(WHERES.length);
    expect(selectWheres(['match'], false).map((w) => w.id)).toEqual(['match-lobby', 'match-buy', 'match-play']);
    expect(selectWheres(['fp-office', 'status'], false).map((w) => w.id)).toEqual(['fp-office']);
    expect(selectWheres(['arena'], false).every((w) => w.quick)).toBe(true);
  });

  it('covers the places the sweep is for: top-down, first person, a match, the studio and the Character screen', () => {
    const ids = WHERES.map((w) => w.id);
    for (const id of ['office', 'desk', 'private', 'music', 'fp-office', 'fp-private', 'build', 'studio', 'character', 'match-lobby', 'match-buy', 'match-play', 'share-large']) expect(ids).toContain(id);
  });
});
