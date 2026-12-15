// The report of an ended Pointing Room session: points per column and ticket, totals with rows hidden, and the CSV.
// Pure: the server builds it for the people who may open it; the browser recomputes totals as rows are hidden.

import {
  type Comment,
  type Pid,
  type PointingSession,
  type ScaleId,
  type TagColor,
  columnLabel,
  deleteAt,
  jiraLink,
  participantByMember,
  queue,
  scaleValue,
} from './pointing';
import { writeCsv } from './pointing-csv';

export { deleteAt };

export interface ReportColumn {
  id: string;
  /** The board heading (Fibonacci by position). */
  label: string;
  /** The host's own points, else the scale's value for this position. */
  points: number;
  /** How many tickets sit in it. */
  tasks: number;
}

export interface ReportTask {
  id: string;
  key: string;
  title: string;
  column: string;
  label: string;
  points: number;
  by?: Pid;
  tag: { name: string; color: TagColor } | null;
  comments: Comment[];
  jira: string | null;
}

export interface ReportLeftover {
  id: string;
  key: string;
  title: string;
  jira: string | null;
}

export interface ReportStats {
  /** Created to ended. */
  durationMs: number;
  totalPoints: number;
  tasksPointed: number;
  participants: number;
}

export interface PointingReport {
  id: string;
  roomName: string;
  createdAt: number;
  endedAt: number | null;
  /** When the session and this report are deleted (12 h after End). */
  deleteAt: number | null;
  scale: ScaleId;
  stats: ReportStats;
  /** In board order. */
  columns: ReportColumn[];
  /** By column, then by drop time. */
  tasks: ReportTask[];
  /** Tickets left in the queue at End. */
  queue: ReportLeftover[];
}

/** One line of a room's past sessions: an ended session the reader may open, within its 12 h. */
export interface PastSummary {
  id: string;
  endedAt: number;
  deleteAt: number;
  /** Tickets pointed. */
  tasks: number;
  points: number;
}

/** The past-sessions line for a report (null while the session has not ended). */
export function pastSummary(report: PointingReport): PastSummary | null {
  if (report.endedAt === null || report.deleteAt === null) return null;
  return { id: report.id, endedAt: report.endedAt, deleteAt: report.deleteAt, tasks: report.stats.tasksPointed, points: report.stats.totalPoints };
}

/** Rows the reader has hidden on their own report (not saved): they leave the totals and the export. */
export interface Hidden {
  columns?: Iterable<string>;
  tasks?: Iterable<string>;
}

export function reportOf(s: PointingSession): PointingReport {
  const cols = [...s.columns].sort((a, b) => a.order - b.order);
  const columns: ReportColumn[] = cols.map((c, i) => ({
    id: c.id,
    label: columnLabel(i),
    points: c.points ?? scaleValue(s.scale, i),
    tasks: s.tasks.filter((t) => t.column === c.id).length,
  }));
  const tags = new Map(s.tags.map((g) => [g.id, g]));
  const tasks: ReportTask[] = [];
  for (const c of columns) {
    const here = s.tasks.filter((t) => t.column === c.id).sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
    for (const t of here) {
      const tag = t.tag === undefined ? undefined : tags.get(t.tag);
      const row: ReportTask = {
        id: t.id,
        key: t.key,
        title: t.title,
        column: c.id,
        label: c.label,
        points: c.points,
        tag: tag ? { name: tag.name, color: tag.color } : null,
        comments: s.comments.filter((m) => m.task === t.id).map((m) => ({ ...m })),
        jira: jiraLink(s.jiraBase, t.key),
      };
      if (t.by !== undefined) row.by = t.by;
      tasks.push(row);
    }
  }
  const report: PointingReport = {
    id: s.id,
    roomName: s.roomName,
    createdAt: s.createdAt,
    endedAt: s.endedAt ?? null,
    deleteAt: deleteAt(s),
    scale: s.scale,
    stats: {
      durationMs: s.endedAt === undefined ? 0 : s.endedAt - s.createdAt,
      totalPoints: 0,
      tasksPointed: 0,
      participants: s.participants.length,
    },
    columns,
    tasks,
    queue: queue(s).map((t) => ({ id: t.id, key: t.key, title: t.title, jira: jiraLink(s.jiraBase, t.key) })),
  };
  report.stats = { ...report.stats, ...reportTotals(report, {}) };
  return report;
}

function visible(report: PointingReport, hidden: Hidden): ReportTask[] {
  const cols = new Set(hidden.columns ?? []);
  const ids = new Set(hidden.tasks ?? []);
  return report.tasks.filter((t) => !cols.has(t.column) && !ids.has(t.id));
}

/** Points and pointed tickets with the hidden columns and tickets left out. */
export function reportTotals(report: PointingReport, hidden: Hidden): { totalPoints: number; tasksPointed: number } {
  const rows = visible(report, hidden);
  return { totalPoints: rows.reduce((sum, t) => sum + t.points, 0), tasksPointed: rows.length };
}

/** The export: ID, Title, Column, Points, Tag for every visible ticket. */
export function reportCsv(report: PointingReport, hidden: Hidden): string {
  return writeCsv([
    ['ID', 'Title', 'Column', 'Points', 'Tag'],
    ...visible(report, hidden).map((t) => [t.key, t.title, t.label, String(t.points), t.tag?.name ?? '']),
  ]);
}

/** `<room-slug>-<YYYY-MM-DD>-report.csv` (the date of End, UTC). */
export function reportFileName(roomName: string, endedAt: number): string {
  const slug =
    roomName
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/, '') || 'pointing';
  return `${slug}-${new Date(endedAt).toISOString().slice(0, 10)}-report.csv`;
}

/** Who may open a report (ASSUMPTION Q8): its participants and office admins. Inside the room and the 12 h are checked by the server. */
export const mayOpenReport = (s: PointingSession, member: string, isAdmin: boolean): boolean =>
  isAdmin || participantByMember(s, member) !== undefined;
