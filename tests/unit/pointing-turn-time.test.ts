import { describe, expect, it } from 'vitest';
import { liveTurnMs, turnText } from '../../src/pointing/turn-time';
import { lobby, started, view } from './pointing-board-fixture';

describe('turnText', () => {
  it('shows m:ss up to 59:59, then h:mm:ss', () => {
    expect(turnText(0)).toBe('0:00');
    expect(turnText(999)).toBe('0:00');
    expect(turnText(1_000)).toBe('0:01');
    expect(turnText(30_000)).toBe('0:30');
    expect(turnText(61_000)).toBe('1:01');
    expect(turnText(3_599_999)).toBe('59:59');
    expect(turnText(3_600_000)).toBe('1:00:00');
    expect(turnText(3_725_000)).toBe('1:02:05');
    expect(turnText(11 * 3_600_000 + 59_000)).toBe('11:00:59');
  });

  it('treats negative and non-finite input as zero', () => {
    expect(turnText(-5_000)).toBe('0:00');
    expect(turnText(Number.NaN)).toBe('0:00');
  });
});

describe('liveTurnMs', () => {
  it('is the saved total for everyone but the holder', () => {
    const v = view(started());
    v.head.turnSince = 1_000;
    v.participants.find((p) => p.pid === 'p3')!.turnMs = 4_000;
    expect(liveTurnMs(v, 'p3', 9_000)).toBe(4_000);
    expect(liveTurnMs(v, 'p1', 9_000)).toBe(0);
  });

  it('adds the running segment for the holder', () => {
    const v = view(started());
    expect(v.head.turn).toBe('p2');
    v.head.turnSince = 1_000;
    v.participants.find((p) => p.pid === 'p2')!.turnMs = 30_000;
    expect(liveTurnMs(v, 'p2', 6_000)).toBe(35_000);
  });

  it('adds nothing while no clock runs', () => {
    const v = view(started());
    delete v.head.turnSince;
    v.participants.find((p) => p.pid === 'p2')!.turnMs = 30_000;
    expect(liveTurnMs(v, 'p2', 99_000)).toBe(30_000);
    expect(liveTurnMs(view(lobby()), 'p2', 99_000)).toBe(0);
  });

  it('never goes below the saved total when this clock is behind the server (skew)', () => {
    const v = view(started());
    v.head.turnSince = 50_000;
    v.participants.find((p) => p.pid === 'p2')!.turnMs = 7_000;
    expect(liveTurnMs(v, 'p2', 40_000)).toBe(7_000);
  });

  it('is zero for someone who is not listed', () => {
    expect(liveTurnMs(view(started()), 'nobody', 1_000)).toBe(0);
  });
});
