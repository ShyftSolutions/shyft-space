import { afterEach, describe, expect, it, vi } from 'vitest';
import { LinkEngine } from '../../server/links';
import type { PlayerState } from '../../shared/protocol';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** An engine whose recomputes are counted. */
function counted(coalesceMs = 50, players: () => PlayerState[] = () => []) {
  const engine = new LinkEngine(players, () => {}, { coalesceMs });
  const runs = { n: 0 };
  engine.beforeUpdate = () => {
    runs.n++;
  };
  return { engine, runs };
}

describe('moves in the same place are worked out together', () => {
  it('recomputes at once when none ran in the last window (leading edge)', () => {
    vi.useFakeTimers();
    const { engine, runs } = counted();
    engine.markDirty();
    expect(runs.n).toBe(1);
  });

  it('turns many changes inside one window into one recompute at its end, so the last state always gets one', () => {
    vi.useFakeTimers();
    const { engine, runs } = counted();
    engine.markDirty();
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(4);
      engine.markDirty();
    }
    expect(runs.n).toBe(1);
    vi.advanceTimersByTime(50);
    expect(runs.n).toBe(2);
    vi.advanceTimersByTime(500);
    expect(runs.n).toBe(2);
  });

  it('sends the links of the last positions after a busy window', () => {
    vi.useFakeTimers();
    const pos = { x: 20.5, y: 19.5 };
    const player = (id: string, x: number, y: number) => ({ id, x, y, status: { kind: 'available' } }) as PlayerState;
    const sent: { to: string; peers: string[] }[] = [];
    const engine = new LinkEngine(
      () => [player('a', 20.5, 19.5), player('b', pos.x, pos.y)],
      (to, msg) => {
        if (msg.t === 'links') sent.push({ to, peers: msg.links.map((l) => l.peer) });
      },
      { coalesceMs: 50 },
    );
    engine.markDirty(); // together
    expect(sent.at(-1)).toEqual({ to: 'b', peers: ['a'] });
    pos.x = 30.5; // walks away, inside the window
    engine.markDirty();
    expect(engine.hasLink('a', 'b')).toBe(true);
    vi.advanceTimersByTime(50);
    expect(engine.hasLink('a', 'b')).toBe(false);
    expect(sent.at(-1)).toEqual({ to: 'b', peers: [] });
  });

  it('counts every recompute, immediate ones too, as the start of a window', () => {
    vi.useFakeTimers();
    const { engine, runs } = counted();
    engine.update(); // e.g. someone joins
    vi.advanceTimersByTime(10);
    engine.markDirty();
    expect(runs.n).toBe(1);
    vi.advanceTimersByTime(40);
    expect(runs.n).toBe(2);
  });

  it('drops the pending recompute when an immediate one runs inside the window', () => {
    vi.useFakeTimers();
    const { engine, runs } = counted();
    engine.markDirty(); // a move: at once
    vi.advanceTimersByTime(10);
    engine.markDirty(); // another: pending
    vi.advanceTimersByTime(10);
    engine.update(); // a join: at once, covers the pending one
    expect(runs.n).toBe(2);
    vi.advanceTimersByTime(200);
    expect(runs.n).toBe(2);
  });

  it('behaves as before in a quiet office: a lone walker every 67 ms recomputes on every move', () => {
    vi.useFakeTimers();
    const { engine, runs } = counted();
    for (let i = 1; i <= 15; i++) {
      engine.markDirty();
      expect(runs.n).toBe(i);
      vi.advanceTimersByTime(67);
    }
  });

  it('recomputes on every change with a window of 0', () => {
    vi.useFakeTimers();
    const { engine, runs } = counted(0);
    for (let i = 1; i <= 5; i++) engine.markDirty();
    expect(runs.n).toBe(5);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('logs a pending recompute that throws, clears it, and recomputes on the next move', () => {
    vi.useFakeTimers();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { engine, runs } = counted();
    let fail = false;
    engine.beforeUpdate = () => {
      runs.n++;
      if (fail) {
        fail = false;
        throw new Error('boom');
      }
    };
    engine.markDirty();
    engine.markDirty();
    fail = true;
    vi.advanceTimersByTime(50); // the pending one throws, outside any handler
    expect(runs.n).toBe(2);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toContain('links');
    vi.advanceTimersByTime(100);
    engine.markDirty();
    expect(runs.n).toBe(3);
    engine.markDirty();
    vi.advanceTimersByTime(50);
    expect(runs.n).toBe(4);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('leaves no timer behind when stopped', () => {
    vi.useFakeTimers();
    const { engine, runs } = counted();
    engine.markDirty();
    engine.markDirty();
    expect(vi.getTimerCount()).toBe(1);
    engine.stop();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(100);
    expect(runs.n).toBe(1);
  });
});
