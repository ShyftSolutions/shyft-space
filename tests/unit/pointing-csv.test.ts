import { describe, expect, it } from 'vitest';
import { clampImportRow, importRows, parseCsv, writeCsv } from '../../shared/pointing-csv';
import { SAMPLE_CSV } from '../../shared/pointing-samples';

describe('parseCsv', () => {
  it('reads quoted fields, doubled quotes, commas and newlines inside quotes', () => {
    expect(parseCsv('a,"b,c","say ""hi""","line1\nline2"\n1,2,3,4')).toEqual([
      ['a', 'b,c', 'say "hi"', 'line1\nline2'],
      ['1', '2', '3', '4'],
    ]);
  });

  it('takes CRLF and LF, strips a BOM and skips blank lines', () => {
    expect(parseCsv('\uFEFFh1,h2\r\n\r\nx,y\r\n\n z ,\r\n')).toEqual([
      ['h1', 'h2'],
      ['x', 'y'],
      [' z ', ''],
    ]);
  });

  it('keeps a CRLF inside quotes and ends a row at a lone CR', () => {
    expect(parseCsv('"a\r\nb",c\rd,e')).toEqual([
      ['a\r\nb', 'c'],
      ['d', 'e'],
    ]);
  });

  it('returns nothing for empty text', () => {
    expect(parseCsv('')).toEqual([]);
    expect(parseCsv('\uFEFF\r\n')).toEqual([]);
  });
});

describe('importRows', () => {
  const jira =
    '\uFEFFIssue key,Summary,Issue Type,Status,Priority,Description,Sprint,Sprint\r\n' +
    'PROJ-1,First ticket,Story,To Do,High,"Multi\r\nline, with ""quotes""",S1,S2\r\n' +
    ',No key here,Bug,Done,Low,,S1,\r\n' +
    'PROJ-3,,Task,To Do,Low,empty summary,S1,S2\r\n';

  it('maps a Jira export with BOM, CRLF, a multi-line description and two Sprint columns', () => {
    const r = importRows(jira);
    expect(r.format).toBe('jira');
    expect(r.error).toBeUndefined();
    expect(r.skippedEmpty).toBe(1);
    expect(r.rows).toEqual([
      {
        key: 'PROJ-1',
        title: 'First ticket',
        description: 'Multi\nline, with "quotes"',
        issueType: 'Story',
        status: 'To Do',
        priority: 'High',
        extra: { estimate: '', project: '', assignee: '' },
      },
      {
        key: 'TASK-2',
        title: 'No key here',
        description: '',
        issueType: 'Bug',
        status: 'Done',
        priority: 'Low',
        extra: { estimate: '', project: '', assignee: '' },
      },
    ]);
  });

  it('accepts the other Jira header spellings', () => {
    const r = importRows('Key,Title,Type\nA-1,Hello,Bug\n');
    expect(r.format).toBe('jira');
    expect(r.rows[0]).toMatchObject({ key: 'A-1', title: 'Hello', issueType: 'Bug' });
    expect(importRows('Issue Key,Summary\nB-2,Hi\n').rows[0]).toMatchObject({ key: 'B-2', title: 'Hi' });
  });

  it('detects a Linear export and maps labels, estimate, project and assignee', () => {
    const r = importRows(
      'ID,Title,Description,Status,Priority,Estimate,Labels,Project,Assignee,Cycle Name\n' +
        'LIN-7,Make it fast,Speed,Todo,Urgent,3,Feature,Core,Kim,Cycle 4\n',
    );
    expect(r.format).toBe('linear');
    expect(r.rows).toEqual([
      {
        key: 'LIN-7',
        title: 'Make it fast',
        description: 'Speed',
        issueType: 'Feature',
        status: 'Todo',
        priority: 'Urgent',
        extra: { estimate: '3', project: 'Core', assignee: 'Kim' },
      },
    ]);
    expect(importRows('Identifier,Title,Cycle\nL-1,X,C\n').format).toBe('linear');
  });

  it('reports a file with no title column', () => {
    const r = importRows('Issue key,Owner\nA-1,Sam\n');
    expect(r.error).toBe('no-title-column');
    expect(r.rows).toEqual([]);
    expect(importRows('').error).toBe('no-title-column');
  });

  it('reads the 30 sample tickets', () => {
    const r = importRows(SAMPLE_CSV);
    expect(r.format).toBe('jira');
    expect(r.rows).toHaveLength(30);
    expect(r.rows[0]).toMatchObject({ key: 'PROJ-123', title: 'Implement user authentication', priority: 'High' });
  });
});

describe('clampImportRow', () => {
  it('trims, cuts to the limits and removes control characters', () => {
    const r = clampImportRow({
      key: '  K-1\u0007 ',
      title: 'x'.repeat(600),
      description: 'keep\nnew\u0000lines\r\nplease',
      issueType: 'Bug\u202Ftype',
      status: 's'.repeat(60),
      priority: 3,
      extra: { estimate: 'e'.repeat(30), project: 'P', assignee: ['no'] },
    });
    expect(r).toEqual({
      key: 'K-1',
      title: 'x'.repeat(500),
      description: 'keep\nnew lines\nplease',
      issueType: 'Bug\u202Ftype',
      status: 's'.repeat(50),
      priority: '',
      extra: { estimate: 'e'.repeat(20), project: 'P', assignee: '' },
    });
  });

  it('puts newlines in one-line fields as spaces', () => {
    expect(clampImportRow({ key: 'A\nB', title: 'one\r\ntwo' })).toMatchObject({ key: 'A B', title: 'one two' });
  });

  it('is null when the key or the title is empty, or the row is not an object', () => {
    expect(clampImportRow({ key: ' ', title: 'x' })).toBeNull();
    expect(clampImportRow({ key: 'K', title: '\u0001' })).toBeNull();
    expect(clampImportRow({ key: 'K' })).toBeNull();
    expect(clampImportRow(null)).toBeNull();
    expect(clampImportRow('K,T')).toBeNull();
    expect(clampImportRow([])).toBeNull();
  });
});

describe('writeCsv', () => {
  it('quotes per RFC 4180 and round-trips through parseCsv', () => {
    const rows = [
      ['ID', 'Title', 'Points'],
      ['A-1', 'Comma, inside', '5'],
      ['A-2', 'Say "hi"', '8'],
      ['A-3', 'two\nlines', ''],
      ['A-4', 'plain', '13'],
    ];
    const text = writeCsv(rows);
    expect(text).toContain('"Comma, inside"');
    expect(text).toContain('"Say ""hi"""');
    expect(parseCsv(text)).toEqual(rows);
  });

  it('puts a quote mark before cells a spreadsheet would run as a formula', () => {
    expect(writeCsv([['=1+1']])).toBe("'=1+1\r\n");
    expect(parseCsv(writeCsv([['+x', '-y', '@z', '\tt', 'ok']]))).toEqual([["'+x", "'-y", "'@z", "'\tt", 'ok']]);
  });
});
