import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COVER_LIMIT_MS, OfficeCover } from '../../src/office-cover';

const make = () => {
  const log: string[] = [];
  return { log, cover: new OfficeCover((up) => log.push(up ? 'up' : 'down'), () => log.push('late')) };
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('the cover over the first office', () => {
  it('is up from joining until the first office is there, and says nothing more then', () => {
    const { log, cover } = make();
    expect(cover.up).toBe(false);
    cover.raise();
    expect(cover.up).toBe(true);
    cover.lift();
    expect(cover.up).toBe(false);
    vi.advanceTimersByTime(COVER_LIMIT_MS * 2);
    expect(log).toEqual(['up', 'down']);
  });

  it('comes down by itself when nothing ever answers', () => {
    const { log, cover } = make();
    cover.raise();
    vi.advanceTimersByTime(COVER_LIMIT_MS - 1);
    expect(cover.up).toBe(true);
    vi.advanceTimersByTime(1);
    expect(cover.up).toBe(false);
    expect(log).toEqual(['up', 'down', 'late']);
    cover.lift(); // the office comes after all
    expect(log).toEqual(['up', 'down', 'late']);
  });

  it('never comes back: a reconnect or a new office keeps showing the one you are in', () => {
    const { log, cover } = make();
    cover.raise();
    cover.lift();
    cover.raise();
    expect(cover.up).toBe(false);
    vi.advanceTimersByTime(COVER_LIMIT_MS * 2);
    expect(log).toEqual(['up', 'down']);
  });
});
