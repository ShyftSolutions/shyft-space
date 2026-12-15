// Words and files for an ended session: the one-line totals, how long it took, and the CSV Export downloads. The results
// themselves are drawn by `results.ts`. The report comes from the server (`pointingReport`), only to the people who may
// open it; the CSV is the shared writer, never a copy of it.
import type { PointingReport, ReportStats } from '../../shared/pointing-report';
import { reportCsv, reportFileName } from '../../shared/pointing-report';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "under a minute", "38 minutes", "1 hour 5 minutes". */
export function durationText(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return 'under a minute';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? plural(h, 'hour') : '', m || !h ? plural(m, 'minute') : ''].filter(Boolean).join(' ');
}

/** "12 tickets, 47 points, 38 minutes, 3 people". */
export function statsLine(s: ReportStats): string {
  return [plural(s.tasksPointed, 'ticket'), plural(s.totalPoints, 'point'), durationText(s.durationMs), plural(s.participants, 'person', 'people')].join(', ');
}

/** The file Export CSV downloads: every sized ticket, none hidden (hiding rows comes with the full report). */
export function exportFile(report: PointingReport): { name: string; text: string } {
  return { name: reportFileName(report.roomName, report.endedAt ?? report.createdAt), text: reportCsv(report, {}) };
}
