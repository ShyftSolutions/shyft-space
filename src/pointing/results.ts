// The results of an ended session, in place of the columns. `resultsPlan` says what the results show and offer, from the
// report the server sent and the person's own flags (pure and DOM-free); `ResultsView` draws it. The server still checks
// every op the buttons lead to (who may edit, who may carry the tickets left, which report may be opened), and the totals
// change only when its report arrives. Text is set with textContent only.
import { LIMITS, SCALE_IDS, TAG_COLORS, type Pid, type PointingOp, type ScaleId, type TagColor } from '../../shared/pointing';
import { reportText, type PastSummary, type PointingReport } from '../../shared/pointing-report';
import type { ResultsMode } from './client';
import { button, el, setText } from './dom';
import { exportFile, statsLine } from './ended';
import { turnText } from './turn-time';

const SCALE_LABEL: Record<ScaleId, string> = {
  fibonacci: 'Fibonacci',
  powers_of_2: 'Powers of 2',
  tshirt: 'T-shirt',
  linear: 'Linear',
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export interface ResultsContext {
  /** A session is live in the room now (a new one cannot carry tickets over then). */
  live: boolean;
  /** This room's past sessions as the server listed them. */
  past: readonly PastSummary[];
  /** The person may start a session (not a guest). */
  canNew: boolean;
  /** The server's last note (why the room closed), shown with the read-only copy. */
  note: string | null;
}

export interface PlanTicket {
  id: string;
  key: string;
  title: string;
  tag: { name: string; color: TagColor } | null;
}

export interface PlanColumn {
  id: string;
  label: string;
  points: number;
  tickets: PlanTicket[];
}

export interface PlanPerson {
  pid: Pid;
  name: string;
  /** `m:ss` */
  time: string;
  /** "3 placed" */
  placed: string;
}

export interface NewSessionButton {
  label: string;
  /** The ended session whose leftovers the new one starts with; null = an empty new session. */
  carry: string | null;
}

/** One block of the header: a big number and a small word under it ("3" / "tickets"). */
export interface StatBlock {
  value: string;
  label: string;
}

export interface ResultsPlan {
  mode: ResultsMode;
  /** "12 tickets, 47 points, 38 minutes, 3 people": the header's accessible name. */
  totals: string;
  /** The same totals as blocks (tickets, points, people, time), made from the report's numbers, never by taking the sentence apart. */
  stats: StatBlock[];
  /** Only the columns that hold tickets, in board order. */
  columns: PlanColumn[];
  /** Host only: change the scale or one column's points. */
  edit: { scale: ScaleId; scales: { id: ScaleId; label: string }[] } | null;
  /** Tickets still in the queue at End. */
  leftover: { count: number; text: string; tickets: { id: string; key: string; title: string }[] };
  /** The small "Turn time" ranking, most first; empty when nobody has any time. */
  people: PlanPerson[];
  export: boolean;
  copy: boolean;
  /** Close returns to the board (an opened past report) or closes the read-only copy. */
  close: boolean;
  newSession: NewSessionButton | null;
  note: string | null;
}

/** The header's blocks: tickets, points, people, and how long it took. */
export function statBlocks(s: PointingReport['stats']): StatBlock[] {
  const minutes = Math.floor(Math.max(0, s.durationMs) / 60_000);
  const time: StatBlock =
    minutes < 1 ? { value: '<1', label: 'minute' } : minutes < 60 ? { value: String(minutes), label: minutes === 1 ? 'minute' : 'minutes' } : { value: `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`, label: 'hours' };
  return [
    { value: String(s.tasksPointed), label: s.tasksPointed === 1 ? 'ticket' : 'tickets' },
    { value: String(s.totalPoints), label: s.totalPoints === 1 ? 'point' : 'points' },
    { value: String(s.participants), label: s.participants === 1 ? 'person' : 'people' },
    time,
  ];
}

/** Whether `report` is the room's newest ended session in the server's list (an older one cannot carry its tickets twice). */
function isNewest(report: PointingReport, past: readonly PastSummary[]): boolean {
  const mine = past.find((p) => p.id === report.id);
  return mine !== undefined && past.every((p) => p.endedAt <= mine.endedAt);
}

export function resultsPlan(report: PointingReport, mode: ResultsMode, mayEdit: boolean, ctx: ResultsContext): ResultsPlan {
  const left = mode === 'left';
  const editable = mayEdit && !left;
  const byColumn = new Map<string, PlanTicket[]>();
  for (const t of report.tasks) {
    const list = byColumn.get(t.column) ?? [];
    list.push({ id: t.id, key: t.key, title: t.title, tag: t.tag });
    byColumn.set(t.column, list);
  }
  const columns = report.columns
    .filter((c) => (byColumn.get(c.id)?.length ?? 0) > 0)
    .map((c) => ({ id: c.id, label: c.label, points: c.points, tickets: byColumn.get(c.id) ?? [] }));

  const ranked = [...report.people].sort((a, b) => b.turnMs - a.turnMs || a.name.localeCompare(b.name));
  const people = ranked.some((p) => p.turnMs > 0) ? ranked.map((p) => ({ pid: p.pid, name: p.name, time: turnText(p.turnMs), placed: `${p.placed} placed` })) : [];

  const count = report.queue.length;
  let newSession: NewSessionButton | null = null;
  if (!left && !ctx.live) {
    if (editable && count > 0 && isNewest(report, ctx.past)) newSession = { label: `New session with ${plural(count, 'ticket')} left`, carry: report.id };
    else if (mode === 'ended-here' && ctx.canNew) newSession = { label: 'New session', carry: null };
  }

  return {
    mode,
    totals: statsLine(report.stats),
    stats: statBlocks(report.stats),
    columns,
    edit: editable ? { scale: report.scale, scales: SCALE_IDS.map((id) => ({ id, label: SCALE_LABEL[id] })) } : null,
    leftover: { count, text: `${plural(count, 'ticket')} left in the queue`, tickets: report.queue.map((t) => ({ id: t.id, key: t.key, title: t.title })) },
    people,
    export: true,
    copy: true,
    close: mode !== 'ended-here',
    newSession,
    note: left ? ctx.note : null,
  };
}

/**
 * What a points field says when the person leaves it (Enter or blur). `shown` is the text it was drawn with: nothing is sent
 * when the text is the same (tabbing through sends no op); empty means back to the scale's own number; anything that is not a
 * whole number in the allowed range puts the old number back.
 */
export function pointsEdit(raw: string, shown: string): { send: false; revert: boolean } | { send: true; points: number | null } {
  const text = raw.trim();
  if (text === shown) return { send: false, revert: false };
  if (text === '') return { send: true, points: null };
  const n = Number(text);
  if (!/^\d+$/.test(text) || !Number.isInteger(n) || n > LIMITS.points) return { send: false, revert: true };
  return n === Number(shown) ? { send: false, revert: true } : { send: true, points: n };
}

// ---------------------------------------------------------------------------------------------------------------------
// The view

export interface ResultsDeps {
  /** One op for the room (the scale, a column's points, New session). */
  act(op: PointingOp): void;
  /** Close pressed: back to the board (an opened past report), or close the read-only copy. */
  onClose(mode: ResultsMode): void;
}

/** How long "Copied" stays. */
export const COPIED_MS = 2_000;
const COPY_FAILED = 'Could not copy here. Use Export CSV instead.';

/** The CSV as a download (the shared writer, never a copy of it). */
function download(report: PointingReport) {
  const f = exportFile(report);
  const url = URL.createObjectURL(new Blob([f.text], { type: 'text/csv;charset=utf-8' }));
  const a = el('a');
  a.href = url;
  a.download = f.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export class ResultsView {
  readonly root = el('section', 'pbResults');
  private key = '';
  private report: PointingReport | null = null;
  private select: HTMLSelectElement | null = null;
  private fields = new Map<string, HTMLInputElement>();
  private copyNote = el('span', 'pbCopyNote');
  private copyTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private deps: ResultsDeps) {
    this.root.hidden = true;
    this.root.setAttribute('aria-label', 'Session results');
    this.copyNote.setAttribute('role', 'status');
  }

  /** Draws the plan; null hides the results. Nothing is rebuilt (and no typing lost) while the plan is the same. */
  render(plan: ResultsPlan | null, report: PointingReport | null) {
    this.root.hidden = plan === null || report === null;
    if (!plan || !report) {
      this.report = null;
      this.key = '';
      return;
    }
    this.report = report;
    const key = JSON.stringify([report.id, plan]);
    if (key === this.key) {
      this.syncFields(plan);
      return;
    }
    this.key = key;
    this.build(plan, report);
  }

  private build(plan: ResultsPlan, report: PointingReport) {
    const active = document.activeElement;
    const typing = active instanceof HTMLInputElement && this.root.contains(active) ? { col: active.dataset.col ?? '', value: active.value } : null;
    this.fields.clear();
    this.select = null;
    // The actions sit right under the totals so a long list of tickets never pushes them below the fold.
    const parts: HTMLElement[] = [this.statRow(plan), this.buttons(plan, report)];
    if (plan.columns.length === 0) parts.push(el('p', 'pbResEmpty', 'No tickets were sized.'));
    for (const c of plan.columns) parts.push(this.column(c, plan.edit !== null, report.id));
    if (plan.leftover.count > 0) parts.push(this.leftover(plan.leftover));
    if (plan.people.length > 0) parts.push(this.turnTime(plan.people));
    if (plan.note) parts.push(el('p', 'pbResNote', plan.note));
    this.root.replaceChildren(...parts);
    if (typing) {
      const f = this.fields.get(typing.col);
      if (f) {
        f.value = typing.value;
        f.focus();
      }
    }
  }

  /** The totals as blocks. The group's name is the whole sentence; the blocks are only the picture of it. */
  private statRow(plan: ResultsPlan): HTMLElement {
    const row = el('div', 'pbResStats');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', plan.totals);
    for (const b of plan.stats) {
      const block = el('div', 'pbResStat');
      block.setAttribute('aria-hidden', 'true');
      block.append(el('b', 'pbResStatNum', b.value), el('span', 'pbResStatLabel', b.label));
      row.append(block);
    }
    return row;
  }

  private scaleRow(edit: NonNullable<ResultsPlan['edit']>, session: string): HTMLElement {
    const row = el('label', 'pbResScale');
    row.append('Scale ');
    const select = el('select');
    select.setAttribute('aria-label', 'Point scale');
    for (const s of edit.scales) {
      const o = el('option', undefined, s.label);
      o.value = s.id;
      select.append(o);
    }
    select.value = edit.scale;
    select.onchange = () => {
      const scale = SCALE_IDS.find((id) => id === select.value);
      if (scale && scale !== edit.scale) this.deps.act({ op: 'scale', session, scale });
    };
    this.select = select;
    row.append(select);
    return row;
  }

  /** One row per column: the label, points and ticket count on the left, the tickets on the right, one to a line. */
  private column(c: PlanColumn, editable: boolean, session: string): HTMLElement {
    const box = el('section', 'pbResCol');
    const head = el('div', 'pbResColHead');
    head.append(el('h3', 'pbResColName', c.label));
    if (editable) {
      const label = el('label', 'pbResPoints');
      label.append('Points ');
      label.append(this.pointsField(c, session));
      head.append(label);
    } else {
      head.append(el('span', 'pbResPts', `${c.points} ${c.points === 1 ? 'point' : 'points'}`));
    }
    head.append(el('span', 'pbColCount', `${c.tickets.length} ${c.tickets.length === 1 ? 'ticket' : 'tickets'}`));
    const list = el('ul', 'pbResTickets');
    for (const t of c.tickets) {
      const li = el('li');
      li.append(el('b', 'pbResKey', t.key), el('span', 'pbResTitle', t.title));
      if (t.tag) li.append(el('span', `pbTagChip${(TAG_COLORS as readonly string[]).includes(t.tag.color) ? ` tagc-${t.tag.color}` : ''}`, t.tag.name));
      list.append(li);
    }
    box.append(head, list);
    return box;
  }

  /** A number field: Enter or leaving it sends the change (only if the text changed); empty goes back to the scale's number. */
  private pointsField(c: PlanColumn, session: string): HTMLInputElement {
    const input = el('input');
    input.type = 'number';
    input.min = '0';
    input.max = String(LIMITS.points);
    input.step = '1';
    input.value = String(c.points);
    input.dataset.col = c.id;
    input.dataset.shown = input.value;
    input.setAttribute('aria-label', `Points for column ${c.label}`);
    const commit = () => {
      const r = pointsEdit(input.value, input.dataset.shown ?? '');
      if (r.send) {
        input.dataset.shown = r.points === null ? '' : String(r.points);
        this.deps.act({ op: 'columnPoints', session, column: c.id, points: r.points });
      } else if (r.revert) input.value = input.dataset.shown ?? '';
    };
    input.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
      } else if (e.key === 'Escape') input.value = input.dataset.shown ?? ''; // the page then takes the focus out of the field
    };
    input.onblur = commit;
    this.fields.set(c.id, input);
    return input;
  }

  private leftover(l: ResultsPlan['leftover']): HTMLElement {
    const box = el('section', 'pbResLeft pbResCol');
    const head = el('div', 'pbResColHead');
    head.append(el('h3', 'pbResHead', l.text));
    const list = el('ul', 'pbResTickets');
    for (const t of l.tickets.slice(0, LEFT_SHOWN)) {
      const li = el('li');
      li.append(el('b', 'pbResKey', t.key), el('span', 'pbResTitle', t.title));
      list.append(li);
    }
    if (l.tickets.length > LEFT_SHOWN) list.append(el('li', 'pbResMore', `and ${l.tickets.length - LEFT_SHOWN} more`));
    box.append(head, list);
    return box;
  }

  /** Small, muted and last: nobody is graded on this. A small table: name, time, placed. */
  private turnTime(people: PlanPerson[]): HTMLElement {
    const box = el('section', 'pbResTurns');
    box.append(el('h4', 'pbResTurnHead', 'Turn time'));
    const list = el('ul', 'pbResTurnList');
    for (const p of people) {
      const li = el('li');
      li.append(el('span', 'pbResTurnName', p.name), el('span', 'pbTime', p.time), el('span', 'pbResTurnPlaced', p.placed));
      list.append(li);
    }
    box.append(list);
    return box;
  }

  /** One row: Export CSV, Copy, New session, Close, and (for the host) the Scale at the right end. */
  private buttons(plan: ResultsPlan, report: PointingReport): HTMLElement {
    const row = el('div', 'pbEndedButtons');
    if (plan.export) row.append(button('Export CSV', () => download(report), 'pbPrimary'));
    if (plan.copy) row.append(button('Copy', () => void this.copy()), this.copyNote);
    const n = plan.newSession;
    if (n) row.append(button(n.label, () => this.deps.act(n.carry === null ? { op: 'new' } : { op: 'new', carry: n.carry })));
    if (plan.close) row.append(button('Close', () => this.deps.onClose(plan.mode)));
    if (plan.edit) row.append(this.scaleRow(plan.edit, report.id));
    return row;
  }

  /** The table of the report as plain text, into the clipboard: "Copied" for two seconds, or one plain line if the browser refuses. */
  private async copy() {
    if (!this.report) return;
    if (this.copyTimer !== null) clearTimeout(this.copyTimer);
    this.copyTimer = null;
    try {
      if (!navigator.clipboard) throw new Error('no clipboard');
      await navigator.clipboard.writeText(reportText(this.report));
    } catch {
      setText(this.copyNote, COPY_FAILED);
      return;
    }
    setText(this.copyNote, 'Copied');
    this.copyTimer = setTimeout(() => {
      this.copyTimer = null;
      setText(this.copyNote, '');
    }, COPIED_MS);
  }

  /** Same plan again (a refusal, a presence change): put the drawn values back unless the person is typing in one. */
  private syncFields(plan: ResultsPlan) {
    if (this.select && plan.edit && document.activeElement !== this.select) this.select.value = plan.edit.scale;
    for (const c of plan.columns) {
      const f = this.fields.get(c.id);
      if (!f || document.activeElement === f) continue;
      f.value = String(c.points);
      f.dataset.shown = f.value;
    }
  }
}

/** The longest list of tickets left that is drawn; the rest is counted. */
const LEFT_SHOWN = 50;
