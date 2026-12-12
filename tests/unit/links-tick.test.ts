import { afterEach, describe, expect, it, vi } from 'vitest';
import { LinkEngine } from '../../server/links';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the link tick', () => {
  it('logs an error thrown during one tick and still runs the next', () => {
    vi.useFakeTimers();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const engine = new LinkEngine(() => [], () => {});
    let runs = 0;
    engine.beforeUpdate = () => {
      runs++;
      if (runs === 1) throw new Error('boom');
    };
    engine.start(50);
    vi.advanceTimersByTime(50);
    vi.advanceTimersByTime(50);
    engine.stop();
    expect(runs).toBe(2);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toContain('link tick');
  });
});
