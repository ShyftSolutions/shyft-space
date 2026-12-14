import { describe, expect, it } from 'vitest';
import { FrameStats, SLOW_FRAME_MS, percentile, perfRequested, perfText } from '../../src/perf-hud';

describe('percentile', () => {
  it('takes the nearest rank of a sorted list', () => {
    const v = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(percentile(v, 0.5)).toBe(5);
    expect(percentile(v, 0.95)).toBe(10);
    expect(percentile(v, 0.1)).toBe(1);
    expect(percentile(v, 1)).toBe(10);
  });
  it('is 0 for an empty list', () => expect(percentile([], 0.5)).toBe(0));
});

describe('FrameStats', () => {
  it('is empty before any frame', () => {
    expect(new FrameStats().summary()).toEqual({ count: 0, fps: 0, p50: 0, p95: 0, max: 0, slow: 0, work: 0 });
  });

  it('gives a known p50, p95, max, slow count, fps and main-thread mean', () => {
    const s = new FrameStats();
    // 18 frames at 16 ms, one at 34 and one at 70: sorted, rank 10 (p50) is 16, rank 19 (p95) is 34, max is 70.
    for (let i = 0; i < 18; i++) s.push(16, 5);
    s.push(34, 9);
    s.push(70, 20);
    const r = s.summary();
    expect(r.count).toBe(20);
    expect(r.p50).toBe(16);
    expect(r.p95).toBe(34);
    expect(r.max).toBe(70);
    expect(r.slow).toBe(2);
    expect(r.fps).toBeCloseTo(1000 / ((18 * 16 + 34 + 70) / 20), 6);
    expect(r.work).toBeCloseTo((18 * 5 + 9 + 20) / 20, 6);
  });

  it('counts a frame exactly at the limit as not slow', () => {
    const s = new FrameStats();
    s.push(SLOW_FRAME_MS, 1);
    s.push(SLOW_FRAME_MS + 0.1, 1);
    expect(s.summary().slow).toBe(1);
  });

  it('keeps only the newest frames', () => {
    const s = new FrameStats(4);
    for (const v of [100, 100, 10, 10, 10, 10]) s.push(v, v);
    const r = s.summary();
    expect(r.count).toBe(4);
    expect(r.max).toBe(10);
    expect(r.work).toBe(10);
  });
});

describe('perfRequested and perfText', () => {
  it('shows only when the page has ?perf', () => {
    expect(perfRequested('')).toBe(false);
    expect(perfRequested('?x=1')).toBe(false);
    expect(perfRequested('?perf')).toBe(true);
    expect(perfRequested('?a=1&perf=1')).toBe(true);
  });

  it('names the call state and the numbers', () => {
    const s = new FrameStats();
    s.push(16.7, 6);
    expect(perfText(s.summary(), true)).toContain('in call: yes');
    expect(perfText(s.summary(), false)).toContain('in call: no');
    expect(perfText(s.summary(), false)).toContain('p95 16.7 ms');
    expect(perfText(new FrameStats().summary(), false)).toContain('waiting');
  });
});
