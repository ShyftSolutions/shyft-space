// A small frame-time readout, shown only on a page opened with `?perf` (or `#perf`) and then remembered on that device until `?perf=0`. It keeps a rolling window of frame times in memory,
// shows them in a corner box about twice a second, and stores and sends nothing.

/** Frames over this many milliseconds count as a dropped frame (two refreshes at 60 Hz). */
export const SLOW_FRAME_MS = 33;

export interface PerfSummary {
  /** Frames in the window. */
  count: number;
  /** Frames per second, from the mean frame time. */
  fps: number;
  p50: number;
  p95: number;
  max: number;
  /** Frames over `SLOW_FRAME_MS`. */
  slow: number;
  /** Mean main-thread milliseconds per frame (update plus render). */
  work: number;
}

/** The value below which a fraction `p` (0..1) of the sorted list falls (nearest rank). */
export function percentile(sorted: readonly number[], p: number): number {
  if (!sorted.length) return 0;
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil(p * sorted.length)));
  return sorted[rank - 1];
}

/** A rolling window of the last `capacity` frames: the time between frames and the time the page spent working on each. */
export class FrameStats {
  private readonly frames: number[] = [];
  private readonly work: number[] = [];
  constructor(private readonly capacity = 240) {}

  push(frameMs: number, workMs: number): void {
    this.frames.push(frameMs);
    this.work.push(workMs);
    if (this.frames.length > this.capacity) {
      this.frames.shift();
      this.work.shift();
    }
  }

  summary(): PerfSummary {
    const n = this.frames.length;
    if (!n) return { count: 0, fps: 0, p50: 0, p95: 0, max: 0, slow: 0, work: 0 };
    const sorted = [...this.frames].sort((a, b) => a - b);
    const mean = this.frames.reduce((s, v) => s + v, 0) / n;
    return {
      count: n,
      fps: mean > 0 ? 1000 / mean : 0,
      p50: percentile(sorted, 0.5),
      p95: percentile(sorted, 0.95),
      max: sorted[n - 1],
      slow: this.frames.filter((v) => v > SLOW_FRAME_MS).length,
      work: this.work.reduce((s, v) => s + v, 0) / n,
    };
  }
}

/** The readout text for one summary. */
export function perfText(s: PerfSummary, inCall: boolean): string {
  if (!s.count) return 'perf: waiting for frames';
  return [
    `${s.fps.toFixed(0)} fps (${s.count} frames)`,
    `frame p50 ${s.p50.toFixed(1)} ms · p95 ${s.p95.toFixed(1)} ms · max ${s.max.toFixed(1)} ms`,
    `over ${SLOW_FRAME_MS} ms: ${s.slow}`,
    `main thread ${s.work.toFixed(1)} ms/frame`,
    `in call: ${inCall ? 'yes' : 'no'}`,
  ].join('\n');
}

export interface PerfHud {
  /** One finished frame: the time since the last one, the time spent in update and render, and whether you are linked to someone. */
  frame(frameMs: number, workMs: number, inCall: boolean, now: number): void;
}

/** Whether this page was opened with `?perf`. */
export const perfRequested = (search: string): boolean => new URLSearchParams(search).has('perf');

/** The localStorage key that keeps the readout on for this device. */
export const PERF_KEY = 'shyft.perf';

export interface PerfDecision {
  on: boolean;
  /** What to do with the remembered choice: write it, clear it, or leave it. */
  store: 'on' | 'clear' | 'keep';
}

/** Which of the page's `?perf` / `#perf` (or `=0`, the off switch) and the remembered value decide whether the readout shows. */
export function perfDecision(search: string, hash: string, stored: string | null): PerfDecision {
  const q = new URLSearchParams(search);
  const h = new URLSearchParams(hash.replace(/^#/, ''));
  const flags = [q, h].filter((p) => p.has('perf'));
  if (flags.some((p) => p.get('perf') === '0')) return { on: false, store: 'clear' };
  if (flags.length) return { on: true, store: 'on' };
  return { on: stored === '1', store: 'keep' };
}

/** Adds the corner box to the page and returns the recorder. Call it only when `perfRequested`. */
export function createPerfHud(parent: HTMLElement = document.body, refreshMs = 500): PerfHud {
  const stats = new FrameStats();
  const box = document.createElement('pre');
  box.id = 'perfHud';
  box.setAttribute('role', 'status');
  box.setAttribute('aria-label', 'Frame time readout');
  box.textContent = perfText(stats.summary(), false);
  parent.append(box);
  let shownAt = -Infinity;
  return {
    frame(frameMs, workMs, inCall, now) {
      stats.push(frameMs, workMs);
      if (now - shownAt < refreshMs) return;
      shownAt = now;
      box.textContent = perfText(stats.summary(), inCall);
    },
  };
}
