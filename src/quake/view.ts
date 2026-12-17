// The Quake layer: a full-window page over the office with a strip on top and the game's frame below it. The game itself runs in a
// locked-down frame (server/quake-frame/play.js); this file fetches its files, hands them over, keeps its saves and closes it again.
// The office keeps running underneath (calls, hearing, people); only drawing and the office's keys stop (src/main.ts).
import { at } from '../base';
import { icon } from '../icons';
import { button, el, wrapFocusIndex } from '../pointing/dom';
import { downloadGame, forgetVersion, GameFilesError, progressLine, type GameFiles, type InstalledQuake, type QuakeAvailability } from './files';
import { FrameGate, LEFT_LINE } from './gate';
import { backKeyLabel, isBackKey, isMacPlatform } from './keys';
import { startMessage, type GameMessage } from './messages';
import { QUAKE_SETTINGS_FILE } from '../../shared/quake';
import { downloadState, keptLines, loadQuestion, MAX_LOAD_FILE_BYTES, nextLines, openSaveStore, packSaves, planLoad, SAVES_MEMORY_ONLY_LINE, saveFileName, SaveKeeper, unpackSaves } from './saves';

export interface QuakeViewDeps {
  /** The empty layer in index.html (`#quake`): a dialog named Quake. */
  host: HTMLElement;
  availability: QuakeAvailability;
  /** The bar's microphone and camera buttons: the strip's copies follow them, whoever changes them. */
  mic: HTMLElement;
  cam: HTMLElement;
  toggleDevice(which: 'mic' | 'cam'): void;
  confirm(text: string): boolean;
  /** Called first when opening: lets go of what the office holds (pressed keys, a Go-to walk, the mouse, the Arena panel). */
  prepare(): void;
  /** Called after closing: focus goes back to the Arena button. */
  afterClose(): void;
}

/** How long the frame has to say `ready` before we give up on it. */
const READY_LIMIT_MS = 20_000;
const FOCUSABLE = 'button:not([disabled]), a[href], iframe, input:not([disabled]), [tabindex]:not([tabindex="-1"])';
const NO_WEBGL = 'This browser cannot run the game: WebGL is switched off or not there. Turn on hardware acceleration in the browser settings, then try again.';

function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') ?? c.getContext('webgl'));
  } catch {
    return false;
  }
}

export class QuakeView {
  isOpen = false;
  private index: InstalledQuake | null = null;
  private keeper: SaveKeeper | null = null;
  private keeperReady: Promise<SaveKeeper> | null = null;
  private ctrl: AbortController | null = null;
  private frame: HTMLIFrameElement | null = null;
  private gate = new FrameGate();
  /** The version whose kept files go before the next try: set when a game would not start or stopped. */
  private badStart: string | null = null;
  private pending: { game: GameFiles; keeper: SaveKeeper; sent: boolean } | null = null;
  private readyTimer: ReturnType<typeof setTimeout> | undefined;
  /** Counts starts of the game; work from an earlier start or a closed layer sees a different number and stops. */
  private run = 0;
  private lines = new Map<string, string>();
  private observers: MutationObserver[] = [];
  private ui!: {
    back: HTMLButtonElement;
    download: HTMLButtonElement;
    credits: HTMLButtonElement;
    creditsPanel: HTMLElement;
    notes: HTMLElement;
    body: HTMLElement;
    status: HTMLElement;
    message: HTMLElement;
    bar: HTMLProgressElement;
    actions: HTMLElement;
    retry: HTMLButtonElement;
    reset: HTMLButtonElement;
    file: HTMLInputElement;
  };

  constructor(private deps: QuakeViewDeps) {}

  open() {
    const index = this.deps.availability.index;
    if (this.isOpen || !index) return;
    this.deps.prepare();
    this.index = index;
    this.isOpen = true;
    this.lines = keptLines(this.lines); // a save that was not kept, seen at the next open if it came as the layer closed
    this.build(index);
    this.renderLines();
    this.deps.host.hidden = false;
    window.addEventListener('message', this.onMessage);
    window.addEventListener('keydown', this.onKey);
    document.addEventListener('focusin', this.onFocusIn);
    this.ui.back.focus();
    void this.begin();
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.run++;
    this.ctrl?.abort();
    this.ctrl = null;
    clearTimeout(this.readyTimer);
    window.removeEventListener('message', this.onMessage);
    window.removeEventListener('keydown', this.onKey);
    document.removeEventListener('focusin', this.onFocusIn);
    for (const o of this.observers) o.disconnect();
    this.observers = [];
    this.dropFrame(); // the frame goes, so its sound and processor use end
    this.deps.host.replaceChildren();
    this.deps.host.hidden = true;
    this.deps.afterClose();
  }

  // ---------------------------------------------------------------------------------------------------------------
  // The layer

  private build(index: InstalledQuake) {
    const mac = isMacPlatform(navigator.platform);
    const keyName = backKeyLabel(mac);
    const back = button('', () => this.close(), 'qBack', `Back to office (${keyName})`);
    back.append(el('span', undefined, 'Back to office'), el('span', 'qKey', keyName));
    back.setAttribute('aria-keyshortcuts', 'Control+Backspace');

    const icons = (which: 'mic' | 'cam', src: HTMLElement) => {
      const b = button('', () => this.deps.toggleDevice(which), "qIcon icon off");
      b.innerHTML = icon(which);
      b.setAttribute('aria-pressed', 'false');
      this.mirror(src, b);
      return b;
    };
    const mic = icons('mic', this.deps.mic);
    const cam = icons('cam', this.deps.cam);

    const download = button('Download saves', () => this.download());
    const file = el('input');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.hidden = true;
    file.setAttribute('aria-label', 'Saves file');
    file.onchange = () => {
      const f = file.files?.[0];
      file.value = ''; // the same file may be picked again
      if (f) void this.loadFile(f);
    };
    const load = button('Load saves', () => file.click());
    const credits = button('Credits', () => this.toggleCredits());
    credits.setAttribute('aria-expanded', 'false');

    const strip = el('div', 'qStrip');
    strip.append(back, mic, cam, download, load, credits, el('span', 'qHint', 'Press Esc to free the mouse'), file);

    const notes = el('div', 'qNotes');
    notes.setAttribute('aria-live', 'polite');
    notes.hidden = true;

    const message = el('p', 'qMessage');
    message.setAttribute('role', 'status');
    const bar = el('progress', 'qProgress');
    bar.setAttribute('aria-label', 'Download progress');
    const retry = button('Try again', () => void this.retry());
    const reset = button('Reset game settings and try again', () => void this.resetSettings());
    reset.hidden = true;
    const goBack = button('Back to office', () => this.close());
    const actions = el('div', 'qActions');
    actions.hidden = true;
    actions.append(retry, reset, goBack);
    const status = el('div', 'qStatus');
    status.append(message, bar, actions);
    const body = el('div', 'qBody');
    body.append(status);

    const creditsPanel = this.creditsPanel(index);
    this.deps.host.replaceChildren(strip, notes, body, creditsPanel);
    this.ui = { back, download, credits, creditsPanel, notes, body, status, message, bar, actions, retry, reset, file };
    this.refreshStrip();
  }

  /** The strip's microphone or camera button copies the bar's (on or off, the name with its reason), now and whenever the bar's changes. */
  private mirror(src: HTMLElement, dst: HTMLElement) {
    const copy = () => {
      const on = src.getAttribute('aria-pressed') === 'true';
      dst.classList.toggle('off', !on);
      dst.classList.toggle('blocked', src.classList.contains('blocked'));
      dst.setAttribute('aria-pressed', String(on));
      const label = src.getAttribute('aria-label') ?? '';
      dst.setAttribute('aria-label', label);
      dst.title = label;
    };
    copy();
    const o = new MutationObserver(copy);
    o.observe(src, { attributes: true, attributeFilter: ['class', 'aria-pressed', 'aria-label'] });
    this.observers.push(o);
  }

  private creditsPanel(index: InstalledQuake): HTMLElement {
    const panel = el('div', 'qCredits');
    panel.hidden = true;
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-label', 'Credits');
    const head = el('div', 'qCreditsHead');
    head.append(el('b', undefined, 'Credits'), button('Close', () => this.toggleCredits(false), 'qClose', 'Close credits'));
    panel.append(head);
    const link = (text: string, href: string) => {
      const a = el('a', undefined, text);
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      return a;
    };
    for (const c of index.credits) {
      const item = el('div', 'qCredit');
      const line = el('div');
      line.append(el('b', undefined, c.name), ` — ${c.what} `, link('Source', c.source));
      item.append(line);
      if (c.licences.length) {
        const lic = el('div', 'qLicences', 'Licence: ');
        c.licences.forEach((l, i) => {
          if (i > 0) lic.append(', ');
          lic.append(link(l.label, at(`/quake/${index.version}/${encodeURIComponent(l.file)}`)));
        });
        item.append(lic);
      }
      panel.append(item);
    }
    panel.append(el('p', 'qTrademark', 'Quake is a trademark of id Software. This is LibreQuake, free content on an open-source engine; nothing here is id Software’s.'));
    return panel;
  }

  private toggleCredits(open = this.ui.creditsPanel.hidden) {
    this.ui.creditsPanel.hidden = !open;
    this.ui.credits.setAttribute('aria-expanded', String(open));
    if (open) this.ui.creditsPanel.querySelector<HTMLElement>('button')?.focus();
    else this.ui.credits.focus();
  }

  private refreshStrip() {
    const d = downloadState(this.keeper?.count() ?? 0);
    this.ui.download.disabled = d.disabled;
    this.ui.download.title = d.title;
  }

  /** The lines under the strip: a save that was not kept, a load that failed, saves that last only this session. Each stays until dismissed. */
  private renderLines() {
    const notes = this.ui.notes;
    notes.replaceChildren();
    for (const [key, text] of this.lines) {
      const row = el('div', 'qNote');
      row.append(el('span', undefined, text), button('Dismiss', () => this.setLines(new Map([...this.lines].filter(([k]) => k !== key))), 'qDismiss', 'Dismiss this message'));
      notes.append(row);
    }
    notes.hidden = this.lines.size === 0;
  }

  private setLines(next: Map<string, string>) {
    this.lines = next;
    if (this.isOpen) this.renderLines();
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Starting the game

  private getKeeper(): Promise<SaveKeeper> {
    this.keeperReady ??= (async () => {
      const keeper = new SaveKeeper(await openSaveStore());
      await keeper.load();
      this.keeper = keeper;
      return keeper;
    })();
    return this.keeperReady;
  }

  private showStatus(text: string, opts: { bar?: { done: number; total: number } | 'unknown'; error?: boolean; reset?: boolean } = {}) {
    const u = this.ui;
    u.status.hidden = false;
    u.message.textContent = text;
    u.message.setAttribute('role', opts.error ? 'alert' : 'status');
    u.bar.hidden = !opts.bar;
    if (opts.bar === 'unknown') u.bar.removeAttribute('value'); // the sizes are not known yet: a bar that only moves
    else if (opts.bar) {
      u.bar.max = opts.bar.total;
      u.bar.value = opts.bar.done;
    }
    u.actions.hidden = !opts.error;
    u.reset.hidden = !opts.reset;
    if (opts.error) u.retry.focus();
  }

  /** Try again: asks the server what it has now first (after an update the kept version's files are gone), then starts over. */
  private async retry() {
    const btn = this.ui.retry;
    if (btn.disabled) return; // pressed again while the server is being asked
    btn.disabled = true;
    const found = await this.deps.availability.refresh();
    btn.disabled = false;
    if (!this.isOpen) return;
    const index = this.deps.availability.index;
    if (found === 'gone' || !index) return this.showStatus('Quake is no longer set up on this server.', { error: true });
    const bad = this.badStart; // a game that would not run: its kept files may be the damaged part, so they are fetched again
    this.badStart = null;
    if (bad) await forgetVersion(bad);
    if (!this.isOpen) return;
    if (found === 'installed' && index.version !== this.index?.version) {
      this.index = index;
      const old = this.ui.creditsPanel;
      const next = this.creditsPanel(index); // its licence links name the version
      next.hidden = old.hidden;
      old.replaceWith(next);
      this.ui.creditsPanel = next;
    }
    void this.begin();
  }

  /** Gets the files, then makes the frame. Also the restart: the frame is removed and everything is fetched again (the browser's cache has it). */
  private async begin() {
    const run = ++this.run;
    this.ctrl?.abort();
    this.dropFrame();
    const ctrl = (this.ctrl = new AbortController());
    const index = this.index;
    if (!index) return;
    if (!hasWebGL()) return this.showStatus(NO_WEBGL, { error: true });
    this.showStatus('Getting the game\u2026', { bar: 'unknown' });
    let lastText = '';
    try {
      const keeper = await this.getKeeper();
      if (run !== this.run) return;
      if (keeper.memoryOnly) this.setLines(new Map(this.lines).set('storage', SAVES_MEMORY_ONLY_LINE));
      this.refreshStrip();
      await keeper.settled(); // a save written just before a restart is in before the game starts
      const game = await downloadGame(index, ctrl.signal, (done, total, downloaded) => {
        if (run !== this.run) return;
        const text = progressLine(done, total, downloaded);
        this.ui.bar.max = total;
        this.ui.bar.value = done;
        if (text && text !== lastText) this.ui.message.textContent = lastText = text; // the words change once a megabyte
      });
      if (run !== this.run) return;
      this.startFrame(game, keeper);
    } catch (e) {
      if (run !== this.run || ctrl.signal.aborted) return;
      this.showStatus(e instanceof GameFilesError ? e.message : 'The game could not be downloaded. Check your connection and try again.', { error: true });
    }
  }

  private startFrame(game: GameFiles, keeper: SaveKeeper) {
    const f = el('iframe', 'qFrame');
    // The attributes go on before the address: a frame that has started loading keeps the rules it started with.
    f.setAttribute('sandbox', 'allow-scripts allow-pointer-lock');
    f.setAttribute('allow', 'autoplay; gamepad');
    f.title = 'Quake';
    f.src = at('/quake/play.html');
    const gate = (this.gate = new FrameGate());
    // The game's own page loads once. A second load means the frame went somewhere else: nothing from it is read, and it is removed.
    f.addEventListener('load', () => {
      if (this.frame === f && gate.loaded()) this.fail(LEFT_LINE);
    });
    this.frame = f;
    this.pending = { game, keeper, sent: false };
    this.ui.body.prepend(f);
    this.showStatus('Starting the game…');
    const run = this.run;
    this.readyTimer = setTimeout(() => {
      if (run === this.run && this.pending && !this.pending.sent) this.fail('The game page did not answer.');
    }, READY_LIMIT_MS);
  }

  private dropFrame() {
    clearTimeout(this.readyTimer);
    this.gate.close();
    this.frame?.remove();
    this.frame = null;
    this.pending = null;
  }

  /** The game would not start, stopped, or left its page: the frame goes. With a settings file kept, a button offers to reset it (a bad setting can stop the game at every opening). */
  private fail(text: string) {
    this.run++;
    this.ctrl?.abort();
    this.dropFrame();
    this.badStart = this.index?.version ?? null;
    this.showStatus(text, { error: true, reset: !!this.keeper?.has(QUAKE_SETTINGS_FILE) });
  }

  /** Removes the game's settings (only them: saved games stay) and tries again. */
  private async resetSettings() {
    const keeper = this.keeper;
    const btn = this.ui.reset;
    if (!keeper || btn.disabled) return;
    btn.disabled = true;
    const done = await keeper.remove(QUAKE_SETTINGS_FILE);
    btn.disabled = false;
    if (!this.isOpen) return;
    if (!done.ok) return this.showStatus('The game settings could not be reset: your browser would not change its storage.', { error: true, reset: true });
    this.setLines(new Map([...this.lines].filter(([key]) => key !== QUAKE_SETTINGS_FILE)));
    this.refreshStrip();
    await this.retry();
  }

  /** A message to our window: before the start, the frame's page; after it, only `left` (everything else comes over the private line). */
  private onMessage = (e: MessageEvent) => {
    const frame = this.frame;
    if (!frame) return;
    const m = this.gate.read(e, frame.contentWindow);
    if (m) this.handle(m, frame);
  };

  private handle(m: GameMessage, frame: HTMLIFrameElement) {
    if (frame !== this.frame) return; // from a frame that is gone
    switch (m.kind) {
      case 'ready': {
        const p = this.pending;
        const win = frame.contentWindow;
        if (!p || p.sent || !win || !this.index) return;
        p.sent = true;
        clearTimeout(this.readyTimer);
        // The private line: we keep one end and read everything from it; the frame gets the other with the start message.
        const line = new MessageChannel();
        this.gate.begin(line.port1, (msg) => this.handle(msg, frame));
        const { message, transfer } = startMessage(p.game, p.keeper.all(), line.port2);
        // Target '*': the frame's origin is opaque (sandbox without allow-same-origin), so no address can name it. This is the one message
        // that goes by the window, and the page that answers `ready` is our own play.html: the frame has loaded once (a second load ends
        // the reading), and what it sends later only counts over the port.
        win.postMessage(message, { targetOrigin: '*', transfer });
        return;
      }
      case 'running':
        this.ui.status.hidden = true;
        frame.focus();
        frame.contentWindow?.focus();
        return;
      case 'left':
        this.fail(LEFT_LINE);
        return;
      case 'failed':
        this.fail(m.text.trim() || 'The game stopped.'); // play.js writes whole sentences
        return;
      case 'quit':
      case 'back':
        this.close();
        return;
      case 'save':
        void this.keep(m.name, m.text);
        return;
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Saves

  private async keep(name: string, text: string) {
    const keeper = this.keeper;
    if (!keeper) return;
    const outcome = await keeper.offer(name, text);
    this.setLines(nextLines(this.lines, name, outcome));
    if (this.isOpen) this.refreshStrip();
  }

  private download() {
    const keeper = this.keeper;
    if (!keeper || keeper.count() === 0) return;
    const url = URL.createObjectURL(new Blob([packSaves(keeper.all())], { type: 'application/json' }));
    const a = el('a');
    a.href = url;
    a.download = saveFileName(new Date());
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  private async loadFile(file: File) {
    const keeper = this.keeper;
    if (!keeper) return;
    const refuse = (reason: string) => this.setLines(new Map(this.lines).set('load', reason));
    if (file.size > MAX_LOAD_FILE_BYTES) return refuse('This file is too big to be a saves file (the most is 40 MB).');
    let text: string;
    try {
      text = await file.text();
    } catch {
      return refuse('This file could not be read.');
    }
    if (!this.isOpen) return;
    const saves = unpackSaves(text);
    if (!saves.ok) return refuse(saves.reason);
    const plan = planLoad(keeper.all(), saves.saves);
    if (!plan.ok) return refuse(plan.reason);
    if (!this.deps.confirm(loadQuestion(Object.keys(saves.saves).length))) return;
    const done = await keeper.replace(saves.saves);
    if (!this.isOpen) return;
    if (!done.ok) return refuse(done.reason);
    this.setLines(nextLines(this.lines, 'load', { ok: true }));
    this.refreshStrip();
    await keeper.settled();
    if (this.isOpen) void this.begin(); // the game starts again with the loaded saves
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Keys and focus

  private onKey = (e: KeyboardEvent) => {
    if (isBackKey(e)) {
      e.preventDefault();
      this.close();
      return;
    }
    if (e.key === 'Escape' && !this.ui.creditsPanel.hidden && this.deps.host.contains(document.activeElement)) {
      e.preventDefault();
      this.toggleCredits(false);
      return;
    }
    if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
    // Tab stays in the layer: the strip's controls, the credits, the frame. Hidden parts and disabled buttons are skipped.
    const items = Array.from(this.deps.host.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((x) => !x.closest('[hidden]'));
    if (items.length === 0) return e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement); // any element; -1 when focus is not on one of them
    const to = at < 0 ? 0 : wrapFocusIndex(items.length, at, e.shiftKey);
    if (to === null) return;
    e.preventDefault();
    items[to].focus();
  };

  /** Focus that lands outside the layer (not on a notice) comes back to it: nothing behind the layer is reachable. */
  private onFocusIn = (e: FocusEvent) => {
    const t = e.target;
    if (!(t instanceof Element) || this.deps.host.contains(t) || t.closest('#notices')) return;
    this.ui.back.focus();
  };
}

