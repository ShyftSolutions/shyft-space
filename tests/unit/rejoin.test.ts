import { describe, expect, it } from 'vitest';
import { RejoinQuiet } from '../../src/rejoin';

describe('RejoinQuiet', () => {
  it('treats nobody as returning before a loss', () => {
    const q = new RejoinQuiet();
    expect(q.isReturning('a', 0)).toBe(false);
  });

  it('treats people lost with the connection as returning for 30 s after the reconnect', () => {
    const q = new RejoinQuiet();
    q.lost(['a', 'b'], 1000);
    q.back(60_000);
    expect(q.isReturning('a', 60_000)).toBe(true);
    expect(q.isReturning('b', 89_999)).toBe(true);
    expect(q.isReturning('c', 61_000)).toBe(false); // really new
  });

  it('stops after 30 s', () => {
    const q = new RejoinQuiet();
    q.lost(['a'], 0);
    q.back(1000);
    expect(q.isReturning('a', 31_000)).toBe(false);
  });

  it('is quiet only once per person: a later join of the same id is a real join', () => {
    const q = new RejoinQuiet();
    q.lost(['a'], 0);
    q.back(1000);
    expect(q.isReturning('a', 2000)).toBe(true);
    expect(q.isReturning('a', 3000)).toBe(false);
  });

  it('keeps the people when the loss is reported again with nobody left (failed retries)', () => {
    const q = new RejoinQuiet();
    q.lost(['a'], 0);
    q.lost([], 1000);
    q.lost([], 5000);
    q.back(6000);
    expect(q.isReturning('a', 7000)).toBe(true);
  });

  it('does not count anyone as returning while still offline', () => {
    const q = new RejoinQuiet();
    q.lost(['a'], 0);
    expect(q.isReturning('a', 1000)).toBe(false);
  });

  it('a second loss starts over and its window begins at the next reconnect', () => {
    const q = new RejoinQuiet();
    q.lost(['a'], 0);
    q.back(1000);
    q.lost(['b'], 5000);
    q.back(100_000);
    expect(q.isReturning('b', 110_000)).toBe(true);
  });

  it('ignores the old people once their window has passed', () => {
    const q = new RejoinQuiet();
    q.lost(['a'], 0);
    q.back(1000);
    expect(q.isReturning('x', 40_000)).toBe(false); // expired: forgets everyone
    q.lost(['b'], 50_000);
    q.back(51_000);
    expect(q.isReturning('a', 52_000)).toBe(false);
    expect(q.isReturning('b', 52_000)).toBe(true);
  });

  it('forget drops a person: after they left again, their next join is news', () => {
    const q = new RejoinQuiet();
    q.lost(['A'], 0);
    q.back(1000);
    q.forget('A');
    expect(q.isReturning('A', 2000)).toBe(false);
  });

  it('forget leaves the other people returning', () => {
    const q = new RejoinQuiet();
    q.lost(['A', 'B'], 0);
    q.back(1000);
    q.forget('A');
    expect(q.isReturning('A', 2000)).toBe(false);
    expect(q.isReturning('B', 2000)).toBe(true);
  });

  it('a name from a loss long ago is dropped when a new loss comes after the window has passed', () => {
    const q = new RejoinQuiet();
    const h = 3 * 3600_000;
    q.lost(['ben'], 0);
    q.back(1000);
    q.lost(['ana'], h);
    q.back(h + 1000);
    expect(q.isReturning('ben', h + 5000)).toBe(false);
    expect(q.isReturning('ana', h + 5000)).toBe(true);
  });
});
