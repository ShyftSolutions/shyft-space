import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../shared/pointing';
import { type ImportRow, clampImportRow, importRows } from '../../shared/pointing-csv';
import { MAX_FILE_BYTES, dropVerdict, previewPlan, rowsToSend, runImport } from '../../src/pointing/import';

const row = (i: number, fill = 'x'): ImportRow =>
  clampImportRow({ key: `K-${i}`, title: `Ticket ${i}`, description: fill.repeat(LIMITS.description), issueType: '', status: '', priority: '', extra: {} })!;

describe('dropVerdict', () => {
  const base = { hasSession: true, canImport: true, size: 1000, name: 'sprint.csv', type: 'text/csv' };
  it('lets the host open a csv', () => expect(dropVerdict(base)).toEqual({ kind: 'open' }));
  it('tells anyone else in one line', () => expect(dropVerdict({ ...base, canImport: false })).toEqual({ kind: 'say', text: 'Only the host can import.' }));
  it('asks for a session first when there is none', () => {
    const v = dropVerdict({ ...base, hasSession: false, canImport: false });
    expect(v.kind).toBe('say');
    expect(v.kind === 'say' && v.text).toMatch(/New session/);
  });
  it('refuses a file over 20 MB before reading it', () => {
    expect(MAX_FILE_BYTES).toBe(20 * 1024 * 1024);
    expect(dropVerdict({ ...base, size: MAX_FILE_BYTES + 1 })).toEqual({ kind: 'say', text: 'This file is too large to import.' });
    expect(dropVerdict({ ...base, size: MAX_FILE_BYTES }).kind).toBe('open');
  });
  it('takes a csv by name or by type, and refuses other files', () => {
    expect(dropVerdict({ ...base, name: 'EXPORT.CSV', type: '' }).kind).toBe('open');
    expect(dropVerdict({ ...base, name: 'export', type: 'text/csv' }).kind).toBe('open');
    expect(dropVerdict({ ...base, name: 'photo.png', type: 'image/png' })).toEqual({ kind: 'say', text: 'Only .csv files can be imported.' });
  });
});

describe('previewPlan', () => {
  const jira = importRows('Issue key,Summary\nA-1,One\nA-2,Two\nA-3,\n');
  it('names the format and counts rows and the ones left out', () => {
    const p = previewPlan(jira, 2, 500);
    expect(p.formatLabel).toBe('Jira export');
    expect(p.canImport).toBe(true);
    expect(p.notes).toEqual(['1 row had no title and was left out.']);
  });
  it('says Linear for a Linear export', () => {
    expect(previewPlan(importRows('ID,Title,Labels\nL-1,One,bug\n'), 1, 500).formatLabel).toBe('Linear export');
  });
  it('names no format when the file has no title column', () => {
    expect(previewPlan(importRows('a,b\n1,2\n'), 0, 500).formatLabel).toBe('');
  });
  it('turns Import off with nothing ticked', () => expect(previewPlan(jira, 0, 500).canImport).toBe(false));
  it('shows the missing title column as the error and turns Import off', () => {
    const p = previewPlan(importRows('a,b\n1,2\n'), 0, 500);
    expect(p.error).toMatch(/Summary|Title/);
    expect(p.canImport).toBe(false);
  });
  it('warns when more are ticked than fit under the ticket cap', () => {
    const p = previewPlan(jira, 2, 1);
    expect(p.notes).toContain(`Only the first 1 fit (${LIMITS.tasks} tickets a session).`);
    expect(p.canImport).toBe(true);
  });
  it('a full session leaves nothing to import', () => {
    const p = previewPlan(jira, 2, 0);
    expect(p.canImport).toBe(false);
    expect(p.notes.join(' ')).toMatch(/full/);
  });
  it('after the upload only the rows that were cut are mentioned, never "full"', () => {
    // 500 ticked into a session with room for 500: nothing was cut; the session is full only because of this import.
    expect(previewPlan(jira, 2, 2, { sent: true }).notes).toEqual(['1 row had no title and was left out.']);
    expect(previewPlan(jira, 2, 2, { sent: true }).notes.join(' ')).not.toMatch(/full/);
    expect(previewPlan(jira, 2, 1, { sent: true }).notes).toContain(`Only the first 1 fit (${LIMITS.tasks} tickets a session).`);
  });
  it('counts plural left-out rows', () => {
    const p = previewPlan({ format: 'jira', rows: [], skippedEmpty: 3 }, 0, 500);
    expect(p.notes).toContain('3 rows had no title and were left out.');
  });
});

describe('rowsToSend', () => {
  const rows = Array.from({ length: 10 }, (_, i) => row(i));
  it('cuts the ticked rows to the free places, in order', () => {
    expect(rowsToSend(rows, 4).map((r) => r.key)).toEqual(rows.slice(0, 4).map((r) => r.key));
  });
  it('sends all when they fit, and none when the session is full', () => {
    expect(rowsToSend(rows, 10)).toHaveLength(10);
    expect(rowsToSend(rows, 500)).toHaveLength(10);
    expect(rowsToSend(rows, 0)).toEqual([]);
    expect(rowsToSend(rows, -3)).toEqual([]);
  });
});

describe('runImport', () => {
  const all = Array.from({ length: 500 }, (_, i) => row(i));
  it('sends the parts in order, one after another, and reports each', async () => {
    const seen: ImportRow[][] = [];
    const progress: number[] = [];
    let busy = false;
    const out = await runImport(
      all,
      async (rows) => {
        expect(busy).toBe(false);
        busy = true;
        await Promise.resolve();
        busy = false;
        seen.push(rows);
        return { status: 200, body: { added: rows.length, skipped: 0, truncated: 0 } };
      },
      (p) => progress.push(p.added),
    );
    expect(seen.flat()).toEqual(all);
    expect(out).toMatchObject({ total: 500, added: 500, truncated: 0 });
    expect(out.failed).toBeUndefined();
    expect(progress.at(-1)).toBe(500);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    expect(seen.length).toBeGreaterThan(1);
  });
  it('stops at the first failed part and says how far it got', async () => {
    let calls = 0;
    const out = await runImport(all, async (rows) => {
      calls++;
      return calls === 3 ? { status: 429, body: { error: 'slow-down' } } : { status: 200, body: { added: rows.length, skipped: 0, truncated: 0 } };
    });
    expect(calls).toBe(3);
    expect(out.failed).toBe(429);
    expect(out.added).toBeGreaterThan(0);
    expect(out.added).toBeLessThan(500);
  });
  it('adds up rows that did not fit and rows the server could not use', async () => {
    const out = await runImport(all, async (rows) => ({ status: 200, body: { added: rows.length - 2, skipped: 1, truncated: 1 } }));
    expect(out.truncated).toBe(out.skipped);
    expect(out.truncated).toBeGreaterThan(0);
  });
  it('a lost connection counts as a failed part', async () => {
    const out = await runImport([row(1)], async () => {
      throw new Error('offline');
    });
    expect(out).toMatchObject({ added: 0, total: 1, failed: 0 });
  });
  it('stops before the next part once told to, and sends nothing more', async () => {
    let sent = 0;
    let stop = false;
    const out = await runImport(
      all,
      async (rows) => {
        sent++;
        stop = true; // the board closed while this part was on its way
        return { status: 200, body: { added: rows.length } };
      },
      () => {},
      () => stop,
    );
    expect(sent).toBe(1);
    expect(out.added).toBeLessThan(all.length);
    expect(out.failed).toBeUndefined();
  });
  it('an unreadable answer adds nothing', async () => {
    const out = await runImport([row(1)], async () => ({ status: 200, body: 'oops' }));
    expect(out.added).toBe(0);
  });
});
