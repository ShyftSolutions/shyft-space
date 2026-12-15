import { describe, expect, it } from 'vitest';
import { parseCsv } from '../../shared/pointing-csv';
import type { PointingReport } from '../../shared/pointing-report';
import { durationText, exportFile, statsLine } from '../../src/pointing/ended';

const END = Date.UTC(2026, 11, 13, 17, 30);

function report(extra: Partial<PointingReport> = {}): PointingReport {
  return {
    id: 'r1',
    roomName: 'Meeting Room B',
    createdAt: END - 38 * 60_000,
    endedAt: END,
    deleteAt: END + 12 * 3_600_000,
    scale: 'fibonacci',
    stats: { durationMs: 38 * 60_000, totalPoints: 47, tasksPointed: 12, participants: 3 },
    columns: [{ id: 'c1', label: '1', points: 1, tasks: 1 }],
    tasks: [
      { id: 't1', key: 'A-1', title: 'First, with comma', column: 'c1', label: '1', points: 1, tag: { name: 'Bug', color: 'red' }, comments: [], jira: null },
      { id: 't2', key: 'A-2', title: 'Second', column: 'c1', label: '1', points: 1, tag: null, comments: [], jira: null },
    ],
    queue: [],
    people: [],
    ...extra,
  };
}

describe('durationText', () => {
  it('reads like a person would say it', () => {
    expect(durationText(20_000)).toBe('under a minute');
    expect(durationText(60_000)).toBe('1 minute');
    expect(durationText(38 * 60_000 + 20_000)).toBe('38 minutes');
    expect(durationText(60 * 60_000)).toBe('1 hour');
    expect(durationText(65 * 60_000)).toBe('1 hour 5 minutes');
    expect(durationText(3 * 3_600_000 + 61_000)).toBe('3 hours 1 minute');
  });
});

describe('statsLine', () => {
  it('names tickets, points, time and people', () => {
    expect(statsLine(report().stats)).toBe('12 tickets, 47 points, 38 minutes, 3 people');
  });
  it('uses singular words for one', () => {
    expect(statsLine({ durationMs: 60_000, totalPoints: 1, tasksPointed: 1, participants: 1 })).toBe('1 ticket, 1 point, 1 minute, 1 person');
  });
});

describe('exportFile', () => {
  it('has the shared header and one row per sized ticket, named by the room and the day it ended', () => {
    const f = exportFile(report());
    expect(f.name).toBe('meeting-room-b-2026-12-13-report.csv');
    const rows = parseCsv(f.text);
    expect(rows[0]).toEqual(['ID', 'Title', 'Column', 'Points', 'Tag']);
    expect(rows).toHaveLength(3);
    expect(rows[1]).toEqual(['A-1', 'First, with comma', '1', '1', 'Bug']);
  });
});
