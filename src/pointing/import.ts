// CSV import for the host: a file picker and a file dropped anywhere on the page, a preview with a checkbox for every row,
// and the upload in parts. The browser reads the file with the shared `importRows`; the server clamps every row again and
// is the one that adds tickets, so nothing shows up on the board until its patch arrives.
import { LIMITS } from '../../shared/pointing';
import { type ImportResult, type ImportRow, importRows } from '../../shared/pointing-csv';
import type { PointingClient } from './client';
import { button, el, setText } from './dom';
import { type ImportProgress, importSummary, splitParts } from './import-parts';
import type { BoardModel } from './model';

/** A bigger file is refused by its size, before it is read. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

export type DropVerdict = { kind: 'say'; text: string } | { kind: 'open' };

export interface DropInput {
  /** A session is open in this room (the host can only import into one). */
  hasSession: boolean;
  /** The board offers this person the import. */
  canImport: boolean;
  size: number;
  name: string;
  type: string;
}

/** What a file dropped on the page (or picked) does, for someone standing in a Pointing Room. */
export function dropVerdict(i: DropInput): DropVerdict {
  if (!i.hasSession) return { kind: 'say', text: 'There is no session to import into. Press New session first.' };
  if (!i.canImport) return { kind: 'say', text: 'Only the host can import.' };
  if (i.size > MAX_FILE_BYTES) return { kind: 'say', text: 'This file is too large to import.' };
  if (!/\.csv$/i.test(i.name) && !/csv/i.test(i.type)) return { kind: 'say', text: 'Only .csv files can be imported.' };
  return { kind: 'open' };
}

export interface PreviewPlan {
  formatLabel: string;
  /** What to tell the host about the file, in order. */
  notes: string[];
  error: string | null;
  canImport: boolean;
}

/** The preview's words from what the file held, how many rows are ticked and how many tickets still fit in the session. */
export function previewPlan(result: ImportResult, selected: number, capacity: number, opts: { sent?: boolean } = {}): PreviewPlan {
  const notes: string[] = [];
  const left = result.skippedEmpty;
  if (left > 0) notes.push(`${left} ${left === 1 ? 'row had' : 'rows had'} no title and ${left === 1 ? 'was' : 'were'} left out.`);
  // After sending, `capacity` is what was free when the rows went: the session is full because of this import, not before it.
  if (capacity <= 0 && !opts.sent) notes.push(`This session is full (${LIMITS.tasks} tickets a session).`);
  else if (selected > capacity && capacity > 0) notes.push(`Only the first ${capacity} fit (${LIMITS.tasks} tickets a session).`);
  const error = result.error === 'no-title-column' ? 'No title column found. A Jira export has a "Summary" column and a Linear export a "Title" column.' : null;
  return {
    formatLabel: error !== null ? '' : result.format === 'linear' ? 'Linear export' : 'Jira export',
    notes,
    error,
    canImport: error === null && selected > 0 && capacity > 0,
  };
}

/** The ticked rows cut to the places still free, in order: what is sent, so the server is not asked to refuse the rest part after part. */
export function rowsToSend(rows: readonly ImportRow[], capacity: number): ImportRow[] {
  return rows.slice(0, Math.max(0, capacity));
}

export interface PartAnswer {
  status: number;
  body: unknown;
}

const countOf = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/** Sends the parts one after another and stops at the first that fails; reports after each part. */
export async function runImport(
  rows: readonly ImportRow[],
  post: (rows: ImportRow[]) => Promise<PartAnswer>,
  onProgress: (p: ImportProgress) => void = () => {},
  /** Asked before each part: true stops the import there (the importer was dropped). */
  stopped: () => boolean = () => false,
): Promise<ImportProgress> {
  const p: ImportProgress = { total: rows.length, added: 0, skipped: 0, truncated: 0 };
  for (const part of splitParts(rows)) {
    if (stopped()) return p;
    let answer: PartAnswer;
    try {
      answer = await post(part);
    } catch {
      p.failed = 0;
      onProgress({ ...p });
      return p;
    }
    if (answer.status !== 200) {
      p.failed = answer.status;
      onProgress({ ...p });
      return p;
    }
    // The server's answer is `{added, skipped, truncated}`; anything else counts as nothing added.
    const body = (typeof answer.body === 'object' && answer.body !== null ? answer.body : {}) as Record<string, unknown>;
    p.added += countOf(body.added);
    p.skipped = (p.skipped ?? 0) + countOf(body.skipped);
    p.truncated = (p.truncated ?? 0) + countOf(body.truncated);
    onProgress({ ...p });
  }
  return p;
}

export interface ImportDeps {
  client: PointingClient;
  /** What this person may do on the board now. */
  model(): BoardModel;
  /** One part of an import; the server's answer. */
  post(rows: ImportRow[]): Promise<PartAnswer>;
  /** One line for the person (a notice). */
  say(text: string): void;
  /** Opens the board when a file is dropped while it is closed. */
  openBoard(): void;
  /** The preview opened or closed: the board makes what is behind it inert and gives focus back. */
  onOpenChange(open: boolean): void;
}

export class Importer {
  readonly root = el('div', 'pbModal');
  private box = el('div', 'pbModalBox pbImport');
  private heading = el('h3', 'pbModalTitle', 'Import tickets');
  private info = el('p', 'pbModalHint');
  private error = el('p', 'pbModalMsg');
  private notes = el('ul', 'pbImportNotes');
  private all = el('input');
  private allLabel = el('label', 'pbImportAll');
  private list = el('ul', 'pbImportRows');
  private progress = el('p', 'pbModalMsg');
  private go = el('button', 'pbPrimary');
  private cancel = el('button');
  private picker = el('input');
  private result: ImportResult | null = null;
  private ticked: boolean[] = [];
  private boxes: HTMLInputElement[] = [];
  private busy = false;
  /** The upload ran (all parts, or up to the one that failed): nothing more to send from this preview. */
  private done: 'ok' | 'failed' | null = null;
  private opener: HTMLElement | null = null;
  /** Free places when the rows went out, kept so the preview does not call the session "full" because of this very import. */
  private sentCapacity: number | null = null;
  /** Counts previews and drops: an upload that started under an older number stops sending. */
  private run = 0;

  constructor(private deps: ImportDeps) {
    this.root.hidden = true;
    this.box.tabIndex = -1;
    this.box.setAttribute('role', 'dialog');
    this.box.setAttribute('aria-modal', 'true');
    this.box.setAttribute('aria-label', 'Import tickets');
    const head = el('div', 'pbModalHead');
    head.append(this.heading, button('✕', () => this.close(), 'pbClose', 'Close the import (Esc)'));
    this.error.setAttribute('role', 'alert');
    this.progress.setAttribute('aria-live', 'polite');
    this.all.type = 'checkbox';
    this.all.onchange = () => this.setAll(this.all.checked);
    this.allLabel.append(this.all, ' Select all');
    this.go.type = 'button';
    this.go.onclick = () => void this.upload();
    this.cancel.type = 'button';
    this.cancel.onclick = () => this.close();
    const foot = el('div', 'pbImportFoot');
    foot.append(this.go, this.cancel);
    this.box.append(head, this.info, this.error, this.notes, this.allLabel, this.list, this.progress, foot);
    this.root.append(this.box);
    this.picker.type = 'file';
    this.picker.accept = '.csv,text/csv';
    this.picker.hidden = true;
    this.picker.setAttribute('aria-label', 'Choose a CSV file');
    this.picker.onchange = () => {
      const file = this.picker.files?.[0];
      this.picker.value = '';
      if (file) void this.take(file);
    };
    this.install();
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  /** The upload is running: Esc and Close wait for it. */
  get isBusy(): boolean {
    return this.busy;
  }

  /** "Import CSV": the file dialog. */
  pick() {
    this.picker.click();
  }

  /** While anyone stands in a Pointing Room the browser must not open a dropped file (it would leave the office and end the call). */
  private install() {
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    document.addEventListener('dragover', (e) => {
      if (!this.deps.client.inRoom || !hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; // always: 'none' would give no drop event, so a non-host would never read "Only the host can import."
    });
    document.addEventListener('drop', (e) => {
      if (!this.deps.client.inRoom || !hasFiles(e)) return;
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (file) void this.take(file);
    });
  }

  /** A file arrived (picked or dropped): checks it, opens the board when needed, shows the preview. */
  private async take(file: File) {
    if (!this.deps.client.inRoom || this.busy) return;
    const verdict = dropVerdict({
      hasSession: this.deps.client.view !== null,
      canImport: this.deps.model().controls.has('import'),
      size: file.size,
      name: file.name,
      type: file.type,
    });
    if (verdict.kind === 'say') {
      this.deps.say(verdict.text);
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      this.deps.say('This file could not be read.');
      return;
    }
    if (!this.deps.client.inRoom) return;
    this.deps.openBoard();
    this.show(file.name, importRows(text));
  }

  private capacity(): number {
    return LIMITS.tasks - (this.deps.client.view?.tasks.length ?? 0);
  }

  private show(fileName: string, result: ImportResult) {
    const wasOpen = this.isOpen;
    if (!wasOpen) {
      const active = document.activeElement;
      this.opener = active instanceof HTMLElement && active !== document.body ? active : null;
    }
    this.result = result;
    this.ticked = result.rows.map(() => true);
    this.busy = false;
    this.done = null;
    this.sentCapacity = null;
    this.run++;
    setText(this.info, `${fileName} · ${result.rows.length} ${result.rows.length === 1 ? 'ticket' : 'tickets'}`);
    this.progress.textContent = '';
    const items = document.createDocumentFragment();
    this.boxes = result.rows.map((r, i) => {
      const li = el('li');
      const label = el('label');
      const box = el('input');
      box.type = 'checkbox';
      box.checked = true;
      box.onchange = () => {
        this.ticked[i] = box.checked;
        this.refresh();
      };
      label.append(box, ' ', el('b', undefined, r.key), ' ', el('span', undefined, r.title));
      li.append(label);
      items.append(li);
      return box;
    });
    this.list.replaceChildren(items);
    this.root.hidden = false;
    if (!wasOpen) this.deps.onOpenChange(true);
    this.refresh();
    this.box.focus();
  }

  private selectedRows(): ImportRow[] {
    return (this.result?.rows ?? []).filter((_, i) => this.ticked[i]);
  }

  private setAll(on: boolean) {
    this.ticked = this.ticked.map(() => on);
    for (const b of this.boxes) b.checked = on;
    this.refresh();
  }

  /** The words and buttons that follow the ticks. */
  private refresh() {
    if (!this.result) return;
    const n = this.selectedRows().length;
    const plan = previewPlan(this.result, n, this.sentCapacity ?? this.capacity(), { sent: this.sentCapacity !== null });
    const rows = this.result.rows.length;
    this.all.checked = n === rows && rows > 0;
    this.all.indeterminate = n > 0 && n < rows;
    this.all.disabled = this.busy || this.done !== null || rows === 0;
    setText(this.heading, plan.formatLabel ? `Import tickets · ${plan.formatLabel}` : 'Import tickets');
    setText(this.error, plan.error ?? '');
    this.error.hidden = plan.error === null;
    this.notes.replaceChildren(...plan.notes.map((t) => el('li', undefined, t)));
    this.notes.hidden = plan.notes.length === 0;
    this.list.hidden = rows === 0;
    this.allLabel.hidden = rows === 0;
    for (const b of this.boxes) b.disabled = this.busy || this.done !== null;
    this.go.hidden = this.done !== null;
    setText(this.go, n === 1 ? 'Import 1 ticket' : `Import ${n} tickets`);
    this.go.disabled = !plan.canImport || this.busy;
    setText(this.cancel, this.done === 'ok' ? 'Done' : this.done === 'failed' ? 'Close' : 'Cancel');
    this.cancel.disabled = this.busy;
  }

  private async upload() {
    if (this.busy || this.done !== null) return;
    // Only the rows that fit are sent; the preview already said "Only the first n fit".
    const free = this.capacity();
    const rows = rowsToSend(this.selectedRows(), free);
    if (rows.length === 0) return;
    const run = this.run;
    this.sentCapacity = free;
    this.busy = true;
    this.refresh();
    setText(this.progress, importSummary({ total: rows.length, added: 0 }));
    const out = await runImport(rows, this.deps.post, (p) => run === this.run && setText(this.progress, importSummary(p)), () => run !== this.run);
    if (run !== this.run) return; // the importer was dropped (board closed, room unticked, connection lost): nothing more to show
    this.busy = false;
    setText(this.progress, importSummary(out));
    this.done = out.failed === undefined ? 'ok' : 'failed';
    this.refresh();
    this.cancel.focus();
  }

  /** Esc, ✕ and Cancel/Done. Does nothing while parts are on their way. */
  close(): boolean {
    if (!this.isOpen || this.busy) return false;
    this.root.hidden = true;
    this.list.replaceChildren();
    this.boxes = [];
    this.result = null;
    this.ticked = [];
    this.deps.onOpenChange(false);
    const back = this.opener;
    this.opener = null;
    if (back?.isConnected) back.focus();
    return true;
  }

  /** The board closed or the connection dropped: leave without ceremony. */
  drop() {
    this.run++; // an upload on its way sends no further part
    this.busy = false;
    this.close();
  }
}
