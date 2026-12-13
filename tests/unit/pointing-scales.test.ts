import { describe, expect, it } from 'vitest';
import {
  BUILTIN_TAGS,
  DEFAULT_TAG,
  LIMITS,
  SCALES,
  TAG_COLORS,
  TIMINGS,
  columnLabel,
  jiraLink,
  scaleValue,
} from '../../shared/pointing';

describe('scaleValue', () => {
  it('reads each scale by column position', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => scaleValue('fibonacci', i))).toEqual([
      1, 2, 3, 5, 8, 13, 21, 34, 55, 89,
    ]);
    expect(scaleValue('powers_of_2', 0)).toBe(1);
    expect(scaleValue('powers_of_2', 9)).toBe(512);
    expect(scaleValue('linear', 4)).toBe(5);
    expect(scaleValue('tshirt', 5)).toBe(13);
  });

  it('extends Fibonacci by addition past the list', () => {
    expect(scaleValue('fibonacci', 10)).toBe(144);
    expect(scaleValue('fibonacci', 11)).toBe(233);
    expect(scaleValue('fibonacci', 14)).toBe(987);
  });

  it('repeats the last value of the other scales past their list', () => {
    expect(scaleValue('tshirt', 9)).toBe(13);
    expect(scaleValue('powers_of_2', 40)).toBe(512);
    expect(scaleValue('linear', 12)).toBe(10);
  });

  it('treats a negative or broken index as the first column', () => {
    expect(scaleValue('fibonacci', -3)).toBe(1);
    expect(scaleValue('linear', Number.NaN)).toBe(1);
  });

  it('stays finite for very large positions', () => {
    expect(Number.isFinite(scaleValue('fibonacci', 100_000))).toBe(true);
  });

  it('lists the four scales', () => {
    expect(Object.keys(SCALES).sort()).toEqual(['fibonacci', 'linear', 'powers_of_2', 'tshirt']);
  });
});

describe('columnLabel', () => {
  it('is the Fibonacci value by position', () => {
    expect(columnLabel(0)).toBe('1');
    expect(columnLabel(4)).toBe('8');
    expect(columnLabel(10)).toBe('144');
  });
});

describe('tags and limits', () => {
  it('has the three built-in tags in order, Ready for Dev the default', () => {
    expect(BUILTIN_TAGS.map((t) => [t.name, t.color, t.builtin])).toEqual([
      ['Ready for Dev', 'green', true],
      ['Needs Updates', 'yellow', true],
      ['Blocked', 'red', true],
    ]);
    expect(DEFAULT_TAG).toBe(BUILTIN_TAGS[0].id);
    for (const t of BUILTIN_TAGS) expect(TAG_COLORS).toContain(t.color);
    expect(TAG_COLORS).toHaveLength(8);
  });

  it('carries the agreed limits and timings', () => {
    expect(LIMITS).toMatchObject({
      key: 50,
      title: 500,
      description: 5000,
      comment: 5000,
      tagName: 50,
      customTags: 20,
      tasks: 500,
      commentsPerTask: 50,
      jiraUrl: 2048,
      issueType: 50,
      status: 50,
      priority: 50,
      estimate: 20,
      project: 100,
      assignee: 100,
      importRows: 500,
      importPartRows: 100,
      importPartBytes: 1_000_000,
    });
    expect(TIMINGS).toEqual({
      AWAY_TURN_MS: 10_000,
      HOST_AWAY_MS: 120_000,
      IDLE_END_MS: 900_000,
      RETENTION_MS: 12 * 3600_000,
      JOIN_DWELL_MS: 3_000,
    });
  });
});

describe('jiraLink', () => {
  it('builds <base>/browse/<key> with the key encoded and the trailing slash trimmed', () => {
    expect(jiraLink('https://x.atlassian.net/', 'A 1')).toBe('https://x.atlassian.net/browse/A%201');
    expect(jiraLink('https://x.atlassian.net', 'PROJ-12')).toBe('https://x.atlassian.net/browse/PROJ-12');
    expect(jiraLink('http://jira.local/jira//', 'K-1')).toBe('http://jira.local/jira/browse/K-1');
  });

  it('refuses anything but http and https', () => {
    expect(jiraLink('javascript:x', 'A-1')).toBeNull();
    expect(jiraLink('ftp://x', 'A-1')).toBeNull();
    expect(jiraLink('data:text/html,hi', 'A-1')).toBeNull();
    expect(jiraLink('not a url', 'A-1')).toBeNull();
  });

  it('refuses an empty base or key, and an over-long base', () => {
    expect(jiraLink('', 'A-1')).toBeNull();
    expect(jiraLink('https://x.atlassian.net', '')).toBeNull();
    expect(jiraLink(`https://x.atlassian.net/${'a'.repeat(2048)}`, 'A-1')).toBeNull();
  });

  it('drops a query, a fragment and credentials', () => {
    expect(jiraLink('https://x.atlassian.net/?q=1#h', 'A-1')).toBe('https://x.atlassian.net/browse/A-1');
    expect(jiraLink('https://u:p@x.atlassian.net', 'A-1')).toBeNull();
  });
});
