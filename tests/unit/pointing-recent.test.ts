import { describe, expect, it } from 'vitest';
import type { PastSummary } from '../../shared/pointing-report';
import { recentLine, recentList } from '../../src/pointing/recent';

const at = (h: number, m: number) => new Date(2026, 11, 14, h, m).getTime();
const past = (id: string, endedAt: number, tasks: number, points: number): PastSummary => ({ id, endedAt, deleteAt: endedAt + 12 * 3_600_000, tasks, points });

describe('recentLine', () => {
  it('reads "14:05 · 12 tickets · 47 points"', () => {
    expect(recentLine(past('a', at(14, 5), 12, 47))).toBe('14:05 · 12 tickets · 47 points');
  });

  it('says one ticket and one point in the singular, and pads the time', () => {
    expect(recentLine(past('a', at(9, 3), 1, 1))).toBe('09:03 · 1 ticket · 1 point');
  });

  it('a session with nothing sized still has a line', () => {
    expect(recentLine(past('a', at(0, 0), 0, 0))).toBe('00:00 · 0 tickets · 0 points');
  });
});

describe('recentList', () => {
  it('is empty when the room has no past sessions, so the button stays hidden', () => {
    expect(recentList([])).toEqual([]);
  });

  it('lists the newest session first, whatever order the server sent', () => {
    const list = recentList([past('old', at(9, 0), 3, 8), past('new', at(15, 30), 5, 13), past('mid', at(11, 0), 2, 5)]);
    expect(list.map((l) => l.id)).toEqual(['new', 'mid', 'old']);
    expect(list[0].text).toBe('15:30 · 5 tickets · 13 points');
  });

  it('does not change the list it was given', () => {
    const given = [past('a', at(9, 0), 1, 1), past('b', at(10, 0), 1, 1)];
    recentList(given);
    expect(given.map((p) => p.id)).toEqual(['a', 'b']);
  });
});
