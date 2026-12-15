import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../shared/pointing';
import { clampImportRow, type ImportRow } from '../../shared/pointing-csv';
import { importSummary, splitParts } from '../../src/pointing/import-parts';

const bytes = (rows: ImportRow[]) => new TextEncoder().encode(JSON.stringify({ rows })).length;

function rows(n: number, fill: string): ImportRow[] {
  return Array.from({ length: n }, (_, i) => {
    const row = clampImportRow({
      key: `K-${i}`, title: `Ticket ${i}`, description: fill.repeat(LIMITS.description),
      issueType: 'Story', status: 'To Do', priority: 'High', extra: { estimate: '3', project: 'P', assignee: 'Sam' },
    });
    return row!;
  });
}

describe('splitParts', () => {
  for (const [name, fill] of [['ASCII', 'x'], ['two-byte', 'é'], ['three-byte', '日'], ['four-byte', '😀']] as const) {
    it(`500 rows of ${name} 5 000-character descriptions stay in order within both caps`, () => {
      const all = rows(500, fill);
      const parts = splitParts(all);
      expect(parts.flat()).toEqual(all);
      for (const part of parts) {
        expect(part.length).toBeGreaterThan(0);
        expect(part.length).toBeLessThanOrEqual(LIMITS.importPartRows);
        expect(bytes(part)).toBeLessThanOrEqual(LIMITS.importPartBytes);
      }
    });
  }

  it('short rows fill a part up to the row cap', () => {
    const all = rows(250, '').map((r) => ({ ...r, description: '' }));
    expect(splitParts(all).map((p) => p.length)).toEqual([100, 100, 50]);
  });

  it('no rows, no parts', () => {
    expect(splitParts([])).toEqual([]);
  });

  it('a single row can never be over the byte cap once clamped', () => {
    const worst = clampImportRow({
      key: '😀'.repeat(LIMITS.key), title: '😀'.repeat(LIMITS.title), description: '😀'.repeat(LIMITS.description),
      issueType: '😀'.repeat(LIMITS.issueType), status: '😀'.repeat(LIMITS.status), priority: '😀'.repeat(LIMITS.priority),
      extra: { estimate: '😀'.repeat(LIMITS.estimate), project: '😀'.repeat(LIMITS.project), assignee: '😀'.repeat(LIMITS.assignee) },
    })!;
    expect(bytes([worst])).toBeLessThan(LIMITS.importPartBytes);
  });
});

describe('importSummary', () => {
  it('says how many of the rows are in', () => {
    expect(importSummary({ total: 500, added: 200 })).toBe('Imported 200 of 500');
    expect(importSummary({ total: 500, added: 500 })).toBe('Imported 500 of 500');
  });
  it('adds the rows that did not fit', () => {
    expect(importSummary({ total: 500, added: 480, truncated: 20 })).toBe('Imported 480 of 500 · 20 did not fit');
  });
  it('a failed part stops the count and says why, in the shared words', () => {
    expect(importSummary({ total: 500, added: 200, failed: 403 })).toBe('Imported 200 of 500. Only the host can do that.');
    expect(importSummary({ total: 500, added: 0, failed: 409 })).toBe('Imported 0 of 500. There is no session in this room yet.');
    expect(importSummary({ total: 500, added: 100, failed: 413 })).toBe('Imported 100 of 500. Those tickets were too big to send.');
    expect(importSummary({ total: 500, added: 100, failed: 429 })).toBe('Imported 100 of 500. Too many changes at once. Wait a moment and try again.');
    expect(importSummary({ total: 500, added: 100, failed: 500 })).toBe('Imported 100 of 500. Something went wrong.');
  });
});

describe('importSummary with unusable rows', () => {
  it('names the rows the server could not use', () => {
    expect(importSummary({ total: 10, added: 8, skipped: 2 })).toBe('Imported 8 of 10 · 2 could not be used');
    expect(importSummary({ total: 10, added: 7, skipped: 1, truncated: 2 })).toBe('Imported 7 of 10 · 1 could not be used · 2 did not fit');
  });
});
