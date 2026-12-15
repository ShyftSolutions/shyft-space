// An import goes to the server in parts, one after another: at most LIMITS.importPartRows rows and LIMITS.importPartBytes
// bytes of JSON a part (the server reads no more than that). Pure.
import { LIMITS, REFUSAL_TEXT } from '../../shared/pointing';
import type { ImportRow } from '../../shared/pointing-csv';

const encoder = new TextEncoder();
const bytesOf = (v: unknown) => encoder.encode(JSON.stringify(v)).length;
/** `{"rows":[` + `]}` around the rows, and a comma between them. */
const WRAP_BYTES = bytesOf({ rows: [] });

/** `rows` cut into parts, in order, each within both caps. A row that alone is over the byte cap cannot exist after `clampImportRow`. */
export function splitParts(rows: readonly ImportRow[]): ImportRow[][] {
  const parts: ImportRow[][] = [];
  let part: ImportRow[] = [];
  let size = WRAP_BYTES;
  for (const row of rows) {
    const own = bytesOf(row);
    const next = size + own + (part.length ? 1 : 0);
    if (part.length && (part.length >= LIMITS.importPartRows || next > LIMITS.importPartBytes)) {
      parts.push(part);
      part = [];
      size = WRAP_BYTES;
    }
    size += own + (part.length ? 1 : 0);
    part.push(row);
  }
  if (part.length) parts.push(part);
  return parts;
}

export interface ImportProgress {
  /** Rows sent (the ticked ones). */
  total: number;
  /** Rows the server added so far. */
  added: number;
  /** Rows the server could not use. */
  skipped?: number;
  /** Rows that did not fit under the ticket cap. */
  truncated?: number;
  /** The HTTP status of the part that failed, which stopped the import (0: no answer came). */
  failed?: number;
}

const FAILURE: Record<number, string> = {
  0: 'The connection was lost.',
  403: REFUSAL_TEXT['not-host'],
  409: REFUSAL_TEXT['no-session'],
  413: 'Those tickets were too big to send.',
  429: REFUSAL_TEXT.rate,
};

export function importSummary(p: ImportProgress): string {
  const base = `Imported ${p.added} of ${p.total}`;
  if (p.failed !== undefined) return `${base}. ${FAILURE[p.failed] ?? 'Something went wrong.'}`;
  return [base, p.skipped ? `${p.skipped} could not be used` : '', p.truncated ? `${p.truncated} did not fit` : ''].filter(Boolean).join(' · ');
}
