// The Pointing board's overlay and the cue that opens it. This is the shell: where the board sits, what it covers, who may
// reach what while it is open, and the banner. It draws what `boardModel` says and sends nothing by itself; every button is
// one op through the client, and the board changes only when the server's patch arrives.
import type { Box } from '../hudLayout';
import { boardBox, boardReserves, boardSize, RESULTS_STACK_W, splitWithShare, type ShareChoice, type ShareMode } from './layout';
import { boardModel, type BoardModel, type ControlId } from './model';
import type { ChangeKind, PointingClient } from './client';
import { Confirm, button, cancelConfirm, el, setText } from './dom';
import { People } from './participants';
import { viewStackTop, type ViewTask } from '../../shared/pointing-view';
import { Columns } from './columns';
import { Drag } from './drag';
import { TaskModal } from './task-modal';
import { Queue } from './queue';
import { CardPool, cardState } from './task-card';
import { Importer } from './import';
import { ResultsView, resultsPlan } from './results';
import { RecentSessions } from './recent';
import { coverInert } from './cover';

/** What the board needs from the share stage: where it is docked, and its Show and Hide. `ShareStage` is this. */
export interface ShareDock {
  /** A share is running and the stage has something to show. */
  readonly showing: boolean;
  /** Docks the stage in a box beside the board, or (null) folds it to its chip again. */
  dock(box: Box | null, animate?: boolean): void;
  /** Focus goes to the Hide button (true) or to the chip's Show button (false). */
  focusCounterpart(docked: boolean): void;
  /** The chip's Show was pressed. */
  onShowFolded: () => void;
  /** The docked stage's Hide was pressed. */
  onHideDocked: () => void;
  /** A share started or stopped showing. */
  onShowingChange: (showing: boolean) => void;
}

export interface BoardDeps {
  /** A guest takes part but cannot start a session. Only this boolean comes from the member id, never the id. */
  guest(): boolean;
  /** An office admin may End or Discard a session without being its host. */
  admin(): boolean;
  /** The call panel: the board never starts under it. */
  callPanel: HTMLElement;
  /** The top line (the place chip, the arena pills): the board starts under it. */
  topLine: HTMLElement[];
  /** The view switch and the small map (first person): the board never covers them (src/pointing/layout.ts). */
  viewSwitch: HTMLElement;
  minimap: HTMLElement;
  /** The side zone (the open side panel is its one visible piece): the board ends left of it and is placed again when it changes. */
  side: HTMLElement;
  /** The share stage: while the board is open a running share is docked beside it (or under its head in a narrow window), or folded to a chip. */
  share: ShareDock;
  /** The picture of a player (by the id the office already broadcasts), for the people list. */
  avatarOf(player: string): HTMLCanvasElement | undefined;
  /** What the board may cover: each one that the open board actually overlaps is made `inert`, so keys and focus cannot reach it. */
  covered(): HTMLElement[];
  /** Which of those the page lies over the board right now (the chat once the person opened it): they stay usable, never inert. */
  raised(): HTMLElement[];
  /** The board opened or closed: the page lets go of held keys and the mouse, folds a screen share, and gives them back. */
  onOpenChange(open: boolean): void;
  /** One line for the person while the board may be closed (the import's "Only the host can import."). */
  notice(text: string): void;
}

/** A refusal or a note stays in the status line this long. */
export const STATUS_MS = 6_000;

/** The status line: the newer of the last refusal and note while it is under six seconds old, in the server's own words. */
export function statusText(s: { refusal: { text: string; at: number } | null; note: { text: string; at: number } | null }, now: number): string {
  const live = [s.refusal, s.note].filter((x): x is { text: string; at: number } => x !== null && now - x.at < STATUS_MS);
  if (live.length === 0) return '';
  return live.reduce((a, b) => (b.at >= a.at ? b : a)).text;
}

/** The session buttons of the header row, in this order; each shows only when the model offers it. */
const SESSION_CONTROLS: ControlId[] = ['new', 'start', 'endTurn', 'skipTurn', 'end', 'discard'];

export class PointingBoard {
  private opened = false;
  private returnTo: HTMLElement | null = null;
  private title = el('h2', 'pbTitle');
  private state = el('span', 'pbState');
  private closeBtn = el('button', 'pbClose', '✕');
  private banner = el('p', 'pbBanner');
  private status = el('p', 'pbStatusLine');
  private bar = el('div', 'pbBar');
  private buttons = new Map<ControlId, { root: HTMLElement; hide(h: boolean): void }>();
  private body = el('div', 'pbBody');
  private main = el('div', 'pbMain');
  private people: People;
  private columns = new Columns();
  private queue: Queue;
  private pool: CardPool;
  private drag: Drag;
  private modal: TaskModal;
  private importer: Importer;
  private results: ResultsView;
  private recent: RecentSessions;
  private head = el('div', 'pbHead');
  private help: HTMLElement;
  private statusTimer: ReturnType<typeof setTimeout> | null = null;
  private covered: HTMLElement[] = [];
  private coverWatch: ResizeObserver | null = null;
  private lastBox = '';
  /** What the person picked for a running share with Show or Hide; forgotten when the share ends or the board closes. */
  private choice: ShareChoice = null;
  private mode: ShareMode = 'alone';
  /** No columns on show (results, or no session yet): the board is a column and its height is its content's. */
  private compact = false;
  /** The next placement is the share arriving, leaving or being picked: it glides (the only change that does; resizes and drags never). */
  private animateNext = false;
  private placeWaiting = false;
  private moveTimer: ReturnType<typeof setTimeout> | null = null;
  /** The box the board was last given: the cover check reads this, never a rect read in the middle of its motion. */
  private box: Box | null = null;
  private shareBox: Box | null = null;

  constructor(
    private root: HTMLElement,
    private client: PointingClient,
    private deps: BoardDeps,
  ) {
    root.hidden = true;
    root.tabIndex = -1;
    this.closeBtn.type = 'button';
    this.closeBtn.setAttribute('aria-label', 'Close the board (Esc)');
    this.closeBtn.title = 'Close the board (Esc)';
    this.closeBtn.onclick = () => this.close();
    this.head.append(this.title, this.state, this.closeBtn);
    this.banner.setAttribute('aria-live', 'polite');
    this.status.setAttribute('aria-live', 'polite');
    this.people = new People({ avatarOf: (p) => deps.avatarOf(p), act: (op) => client.act(op), now: () => client.now() });
    this.makeButtons();
    // The info button (or Enter on a card) opens the ticket's details; a press on a card may start a drag.
    this.pool = new CardPool({ onOpen: (id, opener) => this.modal.open(id, opener), onPointerDown: (e, id, card) => this.drag.begin(e, id, card) });
    this.modal = new TaskModal({
      client,
      model: () => this.model(),
      onOpenChange: (open, id) => this.modalChanged(open, id),
    });
    this.importer = new Importer({
      client,
      model: () => this.model(),
      // Loaded on first use: the board's own modules stay free of the page's session until someone imports.
      post: async (rows) => (await import('../world-client')).api('/api/pointing/import', 'POST', { rows }),
      say: (text) => deps.notice(text),
      openBoard: () => {
        this.modal.close();
        this.open();
      },
      onOpenChange: (open) => this.dialogChanged(open),
    });
    this.queue = new Queue({ act: (op) => client.act(op), onImport: () => this.importer.pick() });
    this.drag = new Drag({
      client,
      root,
      columns: this.columns,
      queue: this.queue,
      onChange: () => this.render(),
      // The page held still while a ticket was carried (a share, the strip or the banner changed size): it moves now.
      onEnd: () => {
        if (this.placeWaiting) this.place();
      },
    });
    this.results = new ResultsView({
      act: (op) => client.act(op),
      // An opened past report goes back to the board; the read-only copy after the room closed closes the board.
      onClose: (mode) => {
        if (mode === 'past') {
          client.closePast();
          this.root.focus();
        } else this.close();
      },
    });
    this.recent = new RecentSessions({ open: (id) => client.openPast(id) });
    this.head.insertBefore(this.recent.root, this.closeBtn);
    this.main.append(this.people.root, this.columns.root, this.queue.root);
    this.body.append(this.main, this.results.root);
    this.help = this.helpLine();
    root.append(this.head, this.status, this.bar, this.banner, this.body, this.help, this.modal.root, this.importer.root);
    window.addEventListener('resize', () => this.place());
    if (typeof ResizeObserver !== 'undefined') {
      const watch = new ResizeObserver(() => this.place());
      for (const e of [deps.callPanel, deps.viewSwitch, deps.minimap, deps.side, ...deps.topLine]) watch.observe(e);
      // Stacked under a share the board is only its head: when that changes height (a banner, a refusal) the share moves with it.
      const head = new ResizeObserver(() => {
        if (this.mode === 'stacked') this.place();
      });
      for (const e of [this.head, this.status, this.bar, this.banner]) head.observe(e);
    }
    deps.share.onShowFolded = () => this.showShare();
    deps.share.onHideDocked = () => this.hideShare();
    deps.share.onShowingChange = (showing) => {
      if (!this.opened) return;
      if (!showing) this.choice = null; // the share ended: the next one starts from its default
      this.animateNext = true;
      this.place();
      if (!showing && (!document.activeElement || document.activeElement === document.body)) this.root.focus(); // focus was on the share's buttons
    };
  }

  get isOpen(): boolean {
    return this.opened;
  }

  /** The ticket details or the import preview is open over the board (Esc in one of their fields closes it). */
  get hasDialog(): boolean {
    return this.modal.isOpen || this.importer.isOpen;
  }

  /** What the board offers and says now. */
  model(): BoardModel {
    return boardModel({
      view: this.client.view,
      me: this.client.me,
      guest: this.deps.guest(),
      admin: this.deps.admin(),
      catchingUp: this.client.catchingUp,
      endedHere: this.client.endedHere,
      resultsShown: this.client.endedResults !== null,
    });
  }

  open() {
    if (this.opened || !this.client.inRoom) return;
    this.opened = true;
    const active = document.activeElement;
    this.returnTo = active instanceof HTMLElement && active !== document.body ? active : null;
    this.covered = this.deps.covered();
    this.choice = null;
    this.lastBox = '';
    this.root.hidden = false;
    this.place();
    this.applyInert();
    if (typeof ResizeObserver !== 'undefined') {
      // A covered element that shows, hides or changes size while the board is open is checked again.
      this.coverWatch = new ResizeObserver(() => this.applyInert());
      for (const c of this.covered) this.coverWatch.observe(c);
    }
    this.render();
    this.deps.onOpenChange(true);
    (this.root.querySelector<HTMLElement>('button:not([disabled])') ?? this.root).focus();
  }

  close() {
    if (!this.opened) return;
    this.opened = false;
    this.drag.cancel();
    cancelConfirm();
    this.recent.close();
    this.modal.close();
    this.importer.drop();
    this.clearStatusTimer();
    this.coverWatch?.disconnect();
    this.coverWatch = null;
    for (const c of this.covered) c.inert = false;
    this.covered = [];
    this.root.hidden = true;
    this.choice = null;
    this.lastBox = '';
    this.box = null;
    this.shareBox = null;
    this.mode = 'alone';
    this.animateNext = false;
    this.placeWaiting = false;
    if (this.moveTimer !== null) clearTimeout(this.moveTimer);
    this.moveTimer = null;
    this.root.classList.remove('pbMoving', 'pbStacked');
    const back = this.returnTo;
    this.returnTo = null;
    if (back?.isConnected) back.focus();
    else if (this.root.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    this.deps.onOpenChange(false);
    this.deps.share.dock(null); // the stage is back in the call panel, as it was before the board opened
    if (this.client.endedHere === 'left') this.client.closeEnded(); // the kept summary is for one viewing
  }

  /** Esc: puts a dragged card back, or cancels an open confirm, or closes the details, or closes the board. */
  escape() {
    if (this.drag.cancel()) return;
    if (cancelConfirm()) return;
    if (this.recent.isOpen) {
      this.recent.close();
      return;
    }
    if (this.importer.isOpen) {
      this.importer.close(); // while parts are on their way it waits
      return;
    }
    if (this.modal.isOpen) {
      this.modal.close();
      return;
    }
    this.close();
  }

  /** The client changed. A walk-out closes the board; the kept summary after an unticked room stays until Close. */
  onClientChange(kind: ChangeKind) {
    if (kind === 'left') this.close();
    else if (kind === 'left-with-report' && !this.opened) this.client.closeEnded();
    if (!this.opened) return;
    this.render();
    if (kind === 'refused' && this.client.refusal) this.modal.showRefusal(this.client.refusal.text);
  }

  /** While the details are open, the board behind them is inert (focus and Tab stay in the details). */
  private modalChanged(open: boolean, taskId: string) {
    for (const part of [this.head, this.status, this.bar, this.banner, this.body, this.help]) part.inert = open;
    if (!open) {
      const card = this.pool.find(taskId);
      (card ?? this.root).focus();
    }
  }

  /** The import preview is open: the board behind it is inert, like behind the details. */
  private dialogChanged(open: boolean) {
    for (const part of [this.head, this.status, this.bar, this.banner, this.body, this.help]) part.inert = open;
    if (!open && !this.modal.isOpen) (this.root.querySelector<HTMLElement>('.pbQueue button:not([hidden]):not([disabled])') ?? this.root).focus();
  }

  /** Called every 0.25 s: the turn holder's small time counts up; nothing else is redrawn. */
  tickClock() {
    if (this.opened) this.people.tickClock(this.client.now());
  }

  render() {
    if (!this.opened) return;
    const t0 = performance.now();
    const model = this.model();
    setText(this.title, `◆ ${this.client.roomName || 'Pointing Room'}`);
    setText(this.state, model.cue);
    this.recent.render(this.client.past);
    setText(this.banner, model.banner.text);
    this.banner.dataset.kind = model.banner.kind;
    this.renderStatus();
    for (const id of SESSION_CONTROLS) this.buttons.get(id)!.hide(!model.controls.has(id));
    this.bar.hidden = SESSION_CONTROLS.every((id) => !model.controls.has(id));
    const view = this.client.view;
    const results = this.client.results;
    this.main.hidden = !view || results?.mode === 'past'; // an opened past report takes the place of the columns
    if (this.compact !== this.main.hidden) {
      this.compact = this.main.hidden; // results (and "no session yet") are a column of their own width, as tall as their content
      this.place();
    }
    if (view) {
      this.people.render(view, this.client.me, model.controls);
      const stackTopId = viewStackTop(view)?.id ?? null;
      const enabled = !this.client.catchingUp;
      const stateOf = (t: ViewTask) => cardState(view, this.client.me, t, { enabled, pending: this.client.isPending(t.id), stackTopId });
      this.columns.render(view, this.pool, stateOf);
      this.queue.render(view, model.controls, this.pool, stateOf);
      this.pool.prune(new Set(view.tasks.map((t) => t.id)));
    } else {
      this.pool.clear();
    }
    // After End the people who may open the report see the results where the columns were (the rest keep "Session ended");
    // after the room closed, a read-only copy; Recent sessions opens an older one.
    this.results.render(
      results ? resultsPlan(results.report, results.mode, results.mayEdit, { live: view !== null, past: this.client.past, canNew: !this.deps.guest(), note: this.client.note?.text ?? null }) : null,
      results?.report ?? null,
    );
    this.modal.render();
    performance.clearMeasures('pointing-render'); // only the latest draw is kept, so a tab left open all day does not collect entries
    performance.measure('pointing-render', { start: t0 });
  }

  /** The status line shows a refusal or note for six seconds, by the office's clock (they are stamped with it); a timer clears it. */
  private renderStatus() {
    const now = this.client.now();
    const text = statusText(this.client, now);
    setText(this.status, text);
    this.status.hidden = text === '';
    this.clearStatusTimer();
    if (text === '') return;
    const last = Math.max(this.client.refusal?.at ?? 0, this.client.note?.at ?? 0);
    this.statusTimer = setTimeout(() => this.renderStatus(), Math.max(50, last + STATUS_MS - now + 20));
  }

  private clearStatusTimer() {
    if (this.statusTimer !== null) clearTimeout(this.statusTimer);
    this.statusTimer = null;
  }

  /** The header row's buttons are made once; the model decides which show. The server decides what they do. */
  private makeButtons() {
    const act = (op: Parameters<PointingClient['act']>[0]) => () => this.client.act(op);
    const plain = (id: ControlId, label: string, op: Parameters<PointingClient['act']>[0], className = '') => {
      const b = button(label, act(op), className);
      this.buttons.set(id, { root: b, hide: (h) => (b.hidden = h) });
    };
    const confirm = (id: ControlId, label: string, question: string, yes: string, op: Parameters<PointingClient['act']>[0]) => {
      const c = new Confirm(label, question, yes, act(op));
      this.buttons.set(id, { root: c.root, hide: (h) => (c.hidden = h) });
    };
    plain('new', 'New session', { op: 'new' }, 'pbPrimary');
    plain('start', 'Start', { op: 'start' }, 'pbPrimary');
    plain('endTurn', 'End turn', { op: 'endTurn' }, 'pbPrimary');
    plain('skipTurn', 'Skip turn', { op: 'endTurn' });
    confirm('end', 'End session', 'End the session for everyone? The report is kept for 12 hours.', 'End session', { op: 'end' });
    confirm('discard', 'Discard', 'Discard this session and its tickets? Nothing is kept.', 'Discard', { op: 'discard' });
    for (const id of SESSION_CONTROLS) this.bar.append(this.buttons.get(id)!.root);
  }

  /**
   * Puts the board between the place chip row and the bar (a gap over it), under the call panel, and (src/pointing/layout.ts) left of the top-right
   * column in first person or under the switch row in the map view, and left of the open side panel. A running share is docked beside it (or under its
   * head in a narrow window, when asked for). Reads boxes only while the board is open and one of them changed; while a ticket is carried it waits.
   */
  place() {
    if (!this.opened) return;
    if (this.drag.active) {
      this.placeWaiting = true; // the board holds still under a carried ticket
      return;
    }
    this.placeWaiting = false;
    const rect = (e: HTMLElement) => {
      const r = e.getBoundingClientRect();
      return e.hidden || r.width <= 0 || r.height <= 0 ? null : { x: r.left, y: r.top, w: r.width, h: r.height };
    };
    const top = this.deps.topLine.map(rect).filter((r): r is NonNullable<typeof r> => r !== null);
    const lowest = top.reduce<Box | null>((a, r) => (!a || r.y + r.h > a.y + a.h ? r : a), null);
    const reserves = boardReserves({
      chip: lowest,
      viewSwitch: rect(this.deps.viewSwitch),
      minimap: rect(this.deps.minimap),
      side: rect(this.deps.side),
    });
    const page = { w: window.innerWidth, h: window.innerHeight };
    const area = boardBox(page, rect(this.deps.callPanel), reserves);
    const o = { compact: this.compact, sharing: this.deps.share.showing, choice: this.choice };
    let split = splitWithShare(area, page.w, o);
    if (split.mode === 'stacked') {
      // Only the board's head stays above the share: measure how tall it is at this width.
      this.root.classList.add('pbStacked');
      Object.assign(this.root.style, { width: `${split.board.w}px`, height: 'auto', maxHeight: 'none' });
      split = splitWithShare(area, page.w, { ...o, headH: this.root.offsetHeight });
    }
    const b = split.board;
    const grow = this.compact || split.mode === 'stacked'; // height follows the content, up to the box
    const size = boardSize(b.w);
    const key = [b.x, b.y, b.w, b.h, split.mode, this.compact, size, split.share ? `${split.share.x},${split.share.y},${split.share.w},${split.share.h}` : '-'].join(',');
    const animate = this.animateNext;
    this.animateNext = false;
    this.root.classList.toggle('pbStacked', split.mode === 'stacked');
    if (key === this.lastBox) {
      // Nothing moved (a stacked board was only measured): put back what the measuring set.
      Object.assign(this.root.style, { width: `${b.w}px`, height: grow ? 'auto' : `${b.h}px`, maxHeight: `${b.h}px` });
      return;
    }
    this.lastBox = key;
    this.mode = split.mode;
    this.box = b;
    this.shareBox = split.share;
    if (animate) this.glide();
    this.root.classList.toggle('pbCompact', this.compact);
    this.root.classList.toggle('pbNarrow', size === 'narrow');
    this.root.classList.toggle('pbWide', size === 'wide');
    this.root.classList.toggle('pbSlim', b.w < RESULTS_STACK_W);
    Object.assign(this.root.style, {
      left: `${b.x}px`,
      top: `${b.y}px`,
      width: `${b.w}px`,
      height: grow ? 'auto' : `${b.h}px`,
      maxHeight: `${b.h}px`,
    });
    this.deps.share.dock(split.share, animate);
    this.applyInert();
  }

  /** The share arriving, leaving or being picked lets the board's box glide for a moment; nothing else ever does. */
  private glide() {
    this.root.classList.add('pbMoving');
    if (this.moveTimer !== null) clearTimeout(this.moveTimer);
    this.moveTimer = setTimeout(() => {
      this.moveTimer = null;
      this.root.classList.remove('pbMoving');
    }, 220);
  }

  /** Show on the chip: the share is docked (or, in a narrow window, shown under the board's head). Focus goes to the docked stage's Hide. */
  private showShare() {
    this.choice = 'shown';
    this.animateNext = true;
    this.place();
    if (this.mode === 'alone') this.close(); // too little height for both: the board makes way, so Show always shows the share
    else this.deps.share.focusCounterpart(true);
  }

  /** Hide on the docked stage: it folds back to the chip, and focus goes to the chip's Show. */
  private hideShare() {
    this.choice = 'hidden';
    this.animateNext = true;
    this.place();
    this.deps.share.focusCounterpart(false);
  }

  /** Only what the board really sits on is switched off: an element it leaves uncovered (the people list above it) or one the page lies over it (an opened chat) keeps working. */
  private applyInert() {
    if (!this.opened) return;
    // The box the board was given, not a rect read while it fades or glides (its height is its own, which a content-sized board has by itself).
    const g = this.box;
    const r = g ? { left: g.x, top: g.y, width: g.w, height: this.root.offsetHeight } : this.root.getBoundingClientRect();
    const raised = this.deps.raised();
    const items = this.covered.map((c) => {
      const cr = c.getBoundingClientRect();
      return { box: { x: cr.left, y: cr.top, w: cr.width, h: cr.height }, hidden: c.hidden, raised: raised.includes(c) };
    });
    const covers: Box[] = [{ x: r.left, y: r.top, w: r.width, h: r.height }];
    if (this.shareBox) covers.push(this.shareBox); // the share docked beside the board lies over things too
    const inert = coverInert(items, covers);
    this.covered.forEach((c, i) => (c.inert = inert[i]));
  }

  /** The page raised or lowered one of the covered elements (the chat opened or closed): checked again at once. */
  coverChanged() {
    this.applyInert();
  }

  private helpLine(): HTMLElement {
    const p = el('p', 'pbHelp');
    const parts: [string, string][] = [['Esc', 'close board'], ['V', 'view'], ['M', 'mic'], ['C', 'camera'], ['Tab', 'next control']];
    parts.forEach(([key, what], i) => {
      if (i) p.append(' · ');
      p.append(el('b', undefined, key), ` ${what}`);
    });
    return p;
  }
}

/** "◆ Pointing Room · <state>" and a button, shown while you stand in a Pointing Room and the board is closed. */
export class PointingCue {
  private state = el('span', 'pcState');
  private button = el('button', 'pcOpen', 'Pointing board (P)');

  constructor(
    private root: HTMLElement,
    private board: PointingBoard,
    private client: PointingClient,
  ) {
    root.hidden = true;
    this.button.type = 'button';
    this.button.onclick = () => {
      this.button.blur();
      board.open();
    };
    root.append(el('span', 'pcTitle', '◆ Pointing Room'), this.state, this.button);
  }

  render() {
    const show = this.client.inRoom && !this.board.isOpen;
    this.root.hidden = !show;
    if (show) this.state.textContent = this.board.model().cue;
  }
}
