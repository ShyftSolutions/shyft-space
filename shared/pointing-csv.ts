// CSV for the Pointing Room: an RFC 4180 reader and writer, the Jira and Linear export mappings, and the clamp the server
// runs on every imported row (it never trusts the browser's own parse).

import { LIMITS, type TaskExtra } from './pointing';

/** One ticket as read from an export, before the server gives it an id. */
export interface ImportRow {
  key: string;
  title: string;
  description: string;
  issueType: string;
  status: string;
  priority: string;
  extra: TaskExtra;
}

export type ImportFormat = 'jira' | 'linear';

export interface ImportResult {
  format: ImportFormat;
  rows: ImportRow[];
  /** Rows left out because they had no title. */
  skippedEmpty: number;
  error?: 'no-title-column';
}

/** Splits CSV text into rows of cells (RFC 4180; CRLF or LF; BOM stripped; blank lines skipped). */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let i = 0;
  const endRow = () => {
    row.push(cell);
    if (!(row.length === 1 && row[0] === '')) rows.push(row);
    row = [];
    cell = '';
  };
  while (i < src.length) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else cell += ch;
      i++;
      continue;
    }
    if (ch === '"' && cell === '') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      endRow();
      if (ch === '\r' && src[i + 1] === '\n') i++;
    } else cell += ch;
    i++;
  }
  if (cell !== '' || row.length > 0) endRow();
  return rows;
}

const FORMULA_START = /^[=+\-@\t\r]/;

/** Writes rows as RFC 4180 CSV (CRLF line ends). A cell a spreadsheet would run as a formula gets a leading `'`. */
export function writeCsv(rows: readonly (readonly string[])[]): string {
  const cell = (raw: string) => {
    const v = FORMULA_START.test(raw) ? `'${raw}` : raw;
    return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

// eslint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029]/g;

/** One line of text: control characters and line breaks become spaces, runs of space fold, trimmed, cut to `max`. */
export function cleanLine(raw: unknown, max: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/\r\n|[\r\n\t]/g, ' ')
    .replace(CONTROLS, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

/** Text that may have several lines (descriptions, comments): line breaks kept as `\n`, other controls removed. */
export function cleanText(raw: unknown, max: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\r\n?/g, '\n').replace(CONTROLS, ' ').trim().slice(0, max).trim();
}

/** A row safe to store: strings only, cleaned and cut to the limits. Null when the key or the title ends up empty. */
export function clampImportRow(raw: unknown): ImportRow | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const x = r.extra && typeof r.extra === 'object' ? (r.extra as Record<string, unknown>) : {};
  const row: ImportRow = {
    key: cleanLine(r.key, LIMITS.key),
    title: cleanLine(r.title, LIMITS.title),
    description: cleanText(r.description, LIMITS.description),
    issueType: cleanLine(r.issueType, LIMITS.issueType),
    status: cleanLine(r.status, LIMITS.status),
    priority: cleanLine(r.priority, LIMITS.priority),
    extra: {
      estimate: cleanLine(x.estimate, LIMITS.estimate),
      project: cleanLine(x.project, LIMITS.project),
      assignee: cleanLine(x.assignee, LIMITS.assignee),
    },
  };
  return row.key && row.title ? row : null;
}

/** Reads a Jira or Linear export into rows (cleaned like the server does). */
export function importRows(text: string): ImportResult {
  const all = parseCsv(text);
  const headers = (all[0] ?? []).map((h) => h.trim().toLowerCase());
  const data = all.slice(1);
  // Duplicate headers (Jira repeats "Sprint") keep the first column.
  const col = (...names: string[]): number => {
    for (const n of names) {
      const i = headers.indexOf(n);
      if (i >= 0) return i;
    }
    return -1;
  };
  const has = (n: string) => headers.includes(n);
  const linear =
    (has('id') || has('identifier')) &&
    has('title') &&
    (has('labels') || has('estimate') || has('project') || headers.some((h) => h.includes('cycle')));
  const format: ImportFormat = linear ? 'linear' : 'jira';
  const titleAt = linear ? col('title') : col('summary', 'title');
  if (titleAt < 0) return { format, rows: [], skippedEmpty: 0, error: 'no-title-column' };

  const keyAt = linear ? col('id', 'identifier') : col('issue key', 'key');
  const at = {
    description: col('description'),
    issueType: linear ? col('labels') : col('issue type', 'type'),
    status: col('status'),
    priority: col('priority'),
    estimate: linear ? col('estimate') : -1,
    project: linear ? col('project') : -1,
    assignee: linear ? col('assignee') : -1,
  };
  const rows: ImportRow[] = [];
  let skippedEmpty = 0;
  data.forEach((cells, index) => {
    const get = (i: number) => (i >= 0 ? (cells[i] ?? '') : '');
    const key = get(keyAt).trim() || `TASK-${index + 1}`;
    const row = clampImportRow({
      key,
      title: get(titleAt),
      description: get(at.description),
      issueType: get(at.issueType),
      status: get(at.status),
      priority: get(at.priority),
      extra: { estimate: get(at.estimate), project: get(at.project), assignee: get(at.assignee) },
    });
    if (row) rows.push(row);
    else skippedEmpty++;
  });
  return { format, rows, skippedEmpty };
}
