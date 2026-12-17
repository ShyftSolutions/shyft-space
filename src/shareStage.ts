import type { ShareInfo } from '../shared/protocol';
import { MAX_SHARES } from '../shared/screen-share';
import { icon } from './icons';
import { InkLayer, type InkOut } from './inkLayer';
import type { InkStore } from './inkModel';
import type { Box } from './hudLayout';

// ------------------------------------------------------------------ the plan (pure)

/** When this many people already share in the conversation: the button's words and the visible reason, else null. */
export function shareFullControl(sharing: number): { unavailable: string; label: string } | null {
  if (sharing < MAX_SHARES) return null;
  return { label: 'Sharing full', unavailable: `${MAX_SHARES} people are already sharing here. Try again when one stops.` };
}

/** The visible reason line under the Share button: only for a state that carries its own label (today "Sharing full"); other unavailable states keep just the tooltip. */
export function shareNoteText(state: 'idle' | 'picking' | 'sharing' | { unavailable: string; label?: string }): string {
  return typeof state === 'object' && state.label ? state.unavailable : '';
}

export interface StageInput {
  shares: ShareInfo[];
  selfId: string;
  /** A shareId this viewer clicked to watch large. */
  picked: string | null;
  /** Show the viewer's own share large (for drawing on it), when they are sharing. */
  selfLarge?: boolean;
}

export interface StagePlan {
  /** The share shown large: the viewer's own when they opened it, else their pick while it runs, else the newest share that is not theirs. */
  large: string | null;
  /** The other shares that are not the viewer's own, newest first. */
  thumbs: string[];
  /** The viewer's own share, shown small and never large. */
  selfPreview: string | null;
  /** The pick, or null once that share has ended. */
  picked: string | null;
  /** Shares that are new since the last plan and are not the viewer's own, for the "started sharing" cue. */
  started: string[];
}

/** Decides what the stage shows. `shares` is oldest first, as the server sends it; `prevIds` are the shares of the last plan. */
export function stagePlan(input: StageInput, prevIds: Iterable<string> = []): StagePlan {
  const prev = new Set(prevIds);
  const others = input.shares.filter((s) => s.sharer !== input.selfId);
  const newestFirst = [...others].reverse();
  const picked = others.some((s) => s.shareId === input.picked) ? input.picked : null;
  const own = input.shares.find((s) => s.sharer === input.selfId)?.shareId ?? null;
  const large = (input.selfLarge ? own : null) ?? picked ?? newestFirst[0]?.shareId ?? null;
  return {
    large,
    thumbs: newestFirst.map((s) => s.shareId).filter((id) => id !== large),
    selfPreview: own,
    picked,
    started: newestFirst.map((s) => s.shareId).filter((id) => !prev.has(id)),
  };
}

/**
 * Whether a share cannot reach this page: the conversation is a chain of people, and pictures only flow between two who are linked
 * themselves, so someone at the far end is told of a share nobody sends them. In a room or a desk space everyone is linked.
 */
export function shareTooFar(sharer: string, selfId: string, links: readonly { peer: string }[]): boolean {
  return sharer !== selfId && !links.some((l) => l.peer === sharer);
}

/** The line over the large picture. `frameAgo`: milliseconds since its last frame, null before the first one. '' = the picture is live. */
export function stageStatus(c: Pick<StageItem, 'name' | 'tooFar'>, frameAgo: number | null): string {
  if (c.tooFar) return `Move closer to ${c.name} to see their screen`;
  if (frameAgo === null) return `Connecting to ${c.name}'s screen…`;
  return frameAgo > PAUSED_AFTER_MS ? `${c.name}'s screen is paused` : '';
}

/** What a small picture says under it. */
export const thumbText = (i: Pick<StageItem, 'name' | 'tooFar'>): string => (i.tooFar ? `${i.name} · move closer` : i.name);

/** The line a folded stage shows: who is sharing (`others` = how many more shares are running). */
export function foldText(large: Pick<StageItem, 'name' | 'self'> & { tooFar?: boolean }, others = 0): string {
  const first = large.self ? 'You are' : `${large.name} is`;
  if (!others) return large.tooFar ? `${first} sharing, move closer to see it` : `${first} sharing`;
  return `${large.self ? 'You' : large.name} and ${others} more are sharing`;
}

/** Whether a share gets a speaker button and a level slider. */
export const soundControlsFor = (share: Pick<ShareInfo, 'audio'>): boolean => share.audio;

// ------------------------------------------------------------------ the stage (DOM)

export interface StageItem {
  shareId: string;
  /** The sharer's peer id. */
  sharer: string;
  name: string;
  stream: MediaStream | null;
  audio: boolean;
  /** The picture's size, which ink is laid out against until the first frame arrives. */
  w: number;
  h: number;
  /** Others may draw on it. */
  drawing: boolean;
  /** It is your own share, shown in the app so you can draw on it. */
  self: boolean;
  /** The sharer is not linked to this page, so no picture can come (`shareTooFar`). */
  tooFar: boolean;
}

export interface StageView {
  large: StageItem | null;
  thumbs: StageItem[];
  /** Names of the people whose share just started and is not shown large. */
  started: string[];
}

const PAUSED_AFTER_MS = 3000;
const CUE_MS = 3000;

/** Others' shared screens, large with a row of thumbnails. The element persists across renders so video does not flicker. */
export class ShareStage {
  /** Called when the viewer clicks a thumbnail. */
  onPick: (shareId: string) => void = () => {};
  /** Called when the viewer presses Show on the folded bar. */
  onShowFolded: () => void = () => {};
  /** Called when the viewer presses Hide on the docked share (it goes back to the chip in the strip). */
  onHideDocked: () => void = () => {};
  /** Called when a share starts or stops being shown (there is something to show now, or nothing). */
  onShowingChange: (showing: boolean) => void = () => {};
  /** Called with the sharer's peer id and a 0-1 level for their shared sound. */
  onScreenVolume: (sharer: string, value: number) => void = () => {};

  private main = document.createElement('video');
  private label = document.createElement('span');
  private status = document.createElement('div');
  private cue = document.createElement('div');
  private sound = document.createElement('span');
  private mute = document.createElement('button');
  private slider = document.createElement('input');
  private full = document.createElement('button');
  private thumbRow = document.createElement('div');
  private thumbs = new Map<string, { el: HTMLElement; video: HTMLVideoElement }>();
  private levels = new Map<string, number>();
  private muted = new Set<string>();
  private shownId: string | null = null;
  private shownTrack: MediaStreamTrack | undefined;
  private current: StageItem | null = null;
  /** Folded to one bar line (the Pointing board is open): the shares keep running, the stage is not shown. */
  private folded = false;
  private others = 0;
  /** Docked beside the Pointing board: placed on the page by the board (`dock`), never moved in the DOM so the picture does not restart. */
  private dockBox: Box | null = null;
  private dockKey = '';
  private dockTimer = 0;
  private wasShowing = false;
  private showBtn = document.createElement('button');
  private hideBtn = document.createElement('button');
  private foldBar = document.createElement('div');
  private foldLabel = document.createElement('span');
  private lastFrameAt = 0;
  private cueTimer = 0;
  private watchTimer = 0;
  private frame!: HTMLElement;

  // Drawing on the large share.
  /** Called with each batch of your pen points, to send to the server. */
  onInk: (msg: InkOut) => void = () => {};
  onInkClear: (shareId: string, scope: 'mine' | 'all') => void = () => {};
  onInkAllow: (shareId: string, on: boolean) => void = () => {};
  /** Called when the pen turns on or off, so the page can stop walking while you draw. */
  onPenChange: (on: boolean) => void = () => {};
  private layer: InkLayer | undefined;
  private store: InkStore | undefined;
  private selfId: () => string = () => '';
  private penBtn = document.createElement('button');
  private keepBtn = document.createElement('button');
  private clearMine = document.createElement('button');
  private clearAll = document.createElement('button');
  private allowBtn = document.createElement('button');
  private inkTools = document.createElement('span');

  constructor(private el: HTMLElement) {
    el.hidden = true;
    el.classList.add('shareStage');
    this.main.autoplay = true;
    this.main.playsInline = true;
    this.main.muted = true; // shared sound goes through the audio graph, not this element
    this.main.className = 'stageVideo';
    this.label.className = 'stageLabel';
    this.status.className = 'stageStatus';
    this.cue.className = 'stageCue';
    this.cue.hidden = true;
    this.thumbRow.className = 'stageThumbs';
    this.foldBar.className = 'stageFold';
    this.foldBar.hidden = true;
    const show = this.showBtn;
    show.type = 'button';
    show.className = 'stagebtn';
    show.textContent = 'Show';
    show.onclick = () => this.onShowFolded();
    this.foldBar.append(this.foldLabel, show);
    this.hideBtn.type = 'button';
    this.hideBtn.className = 'stagebtn stageHide';
    this.hideBtn.textContent = 'Hide';
    this.hideBtn.title = 'Fold the shared screen back to one line in the call strip';
    this.hideBtn.hidden = true;
    this.hideBtn.onclick = () => this.onHideDocked();

    this.mute.type = 'button';
    this.mute.className = 'stagebtn';
    this.mute.onclick = () => {
      const c = this.current;
      if (!c) return;
      if (!this.muted.delete(c.shareId)) this.muted.add(c.shareId);
      this.applyVolume(c);
      this.mute.blur();
    };
    this.slider.type = 'range';
    this.slider.min = '0';
    this.slider.max = '1';
    this.slider.step = '0.05';
    this.slider.setAttribute('aria-label', 'Shared sound volume');
    this.slider.oninput = () => {
      const c = this.current;
      if (!c) return;
      this.levels.set(c.shareId, Number(this.slider.value));
      this.muted.delete(c.shareId);
      this.applyVolume(c);
    };
    this.sound.className = 'stageSound';
    this.sound.append(this.mute, this.slider);

    this.full.type = 'button';
    this.full.className = 'stagebtn';
    this.full.textContent = 'Full window';
    this.full.onclick = () => {
      if (document.fullscreenElement === this.el) void document.exitFullscreen();
      else void this.el.requestFullscreen?.().catch(() => {});
      this.full.blur();
    };
    document.addEventListener('fullscreenchange', () => {
      this.full.textContent = document.fullscreenElement === this.el ? 'Exit full window' : 'Full window';
    });

    const bar = document.createElement('div');
    bar.className = 'stageBar';
    this.inkTools.className = 'stageInk';
    this.inkTools.hidden = true;
    this.makeInkButtons();
    bar.append(this.label, this.inkTools, this.sound, this.full, this.hideBtn);
    const frame = document.createElement('div');
    frame.className = 'stageFrame';
    frame.append(this.main, this.status, this.cue);
    this.frame = frame;
    el.append(bar, frame, this.thumbRow);

    // A frame arriving means the picture is live; none for a few seconds means the sharer stopped sending (a minimized window).
    const seen = () => {
      const first = !this.lastFrameAt;
      this.lastFrameAt = performance.now();
      if (first) this.updateStatus(); // clear "Connecting…" at once
    };
    const video = this.main as HTMLVideoElement;
    if (typeof video.requestVideoFrameCallback === 'function') {
      const tick = () => {
        seen();
        video.requestVideoFrameCallback(tick);
      };
      video.requestVideoFrameCallback(tick);
    } else {
      video.ontimeupdate = seen;
    }
    this.watchTimer = window.setInterval(() => {
      this.updateStatus();
      this.refreshInk();
    }, 500);
  }

  render(view: StageView) {
    const { large } = view;
    this.current = large;
    this.others = view.thumbs.length;
    this.syncFold();
    if ((large !== null) !== this.wasShowing) {
      this.wasShowing = large !== null;
      this.onShowingChange(this.wasShowing);
    }
    if (!large) {
      if (document.fullscreenElement === this.el) void document.exitFullscreen();
      this.main.srcObject = null;
      this.layer?.setShare(null);
      this.inkTools.hidden = true;
      this.shownId = null;
      this.shownTrack = undefined;
      this.thumbs.forEach((t) => t.el.remove());
      this.thumbs.clear();
      this.dropEnded([]);
      return;
    }
    this.label.textContent = large.self ? 'Your screen' : `${large.name}'s screen`;
    const track = large.stream?.getVideoTracks()[0];
    // Set the source only when the share or its track changes, so the picture does not flicker.
    if (this.shownId !== large.shareId || this.shownTrack !== track) {
      this.main.srcObject = large.stream && track ? large.stream : null;
      this.shownId = large.shareId;
      this.shownTrack = track;
      this.lastFrameAt = 0;
    }
    const sound = soundControlsFor(large);
    this.sound.hidden = !sound;
    if (sound) {
      this.slider.value = String(this.levelOf(large.shareId));
      this.applyVolume(large);
    }
    this.layer?.setShare({ shareId: large.shareId, w: large.w, h: large.h });
    this.refreshInk();
    this.renderThumbs(view.thumbs);
    this.dropEnded([large, ...view.thumbs].map((s) => s.shareId));
    if (view.started.length) this.showCue(view.started);
    this.updateStatus();
  }

  /**
   * Folds a showing share to a bar ("Ana is sharing · Show") or unfolds it. Nothing stops: the pictures keep arriving.
   * The pen is put down and a full-window view is left, as there is nothing to draw on.
   */
  setFolded(on: boolean) {
    if (this.folded === on) return;
    this.folded = on;
    if (on) {
      if (document.fullscreenElement === this.el) void document.exitFullscreen();
      if (this.penOn) this.setPen(false);
    }
    this.syncFold();
  }

  /** Something is showing (a share is running and has a stage), docked, folded or in the panel. */
  get showing(): boolean {
    return this.current !== null;
  }

  /**
   * Docks the share in `box` (page pixels) beside the Pointing board while the board is open, or, with null, folds it to the chip again
   * (or leaves it where the panel has it once the board is closed). The element never moves in the page: it only gets `position: fixed`
   * through the `docked` class, so the video keeps playing. `animate` lets this one change glide (left, top, width, height).
   */
  dock(box: Box | null, animate = false) {
    const key = box ? `${box.x},${box.y},${box.w},${box.h}` : '';
    if (key === this.dockKey) return;
    const was = this.dockBox !== null;
    this.dockKey = key;
    this.dockBox = box;
    if (animate && was && box) {
      this.el.classList.add('dockMoving');
      clearTimeout(this.dockTimer);
      this.dockTimer = window.setTimeout(() => this.el.classList.remove('dockMoving'), 220);
    }
    if (!box && was && this.folded) {
      // Folded again (Hide or a narrow window): there is nothing to draw on and no full window to stay in.
      if (document.fullscreenElement === this.el) void document.exitFullscreen();
      if (this.penOn) this.setPen(false);
    }
    this.syncFold();
    this.layer?.wake(); // the ink follows the frame's new size (its own observer refits it); draw what is waiting
  }

  /** The share is docked and showing. */
  get docked(): boolean {
    return this.folded && this.dockBox !== null && this.current !== null;
  }

  /** Moves keyboard focus to the Hide button (after Show) or to the chip's Show button (after Hide), so focus is never lost. */
  focusCounterpart(docked: boolean) {
    (docked ? this.hideBtn : this.showBtn).focus();
  }

  private syncFold() {
    const c = this.current;
    const docked = this.docked;
    this.el.hidden = !c || (this.folded && !docked);
    if (!this.foldBar.isConnected) this.el.before(this.foldBar);
    this.foldBar.hidden = !c || !this.folded || docked;
    this.hideBtn.hidden = !docked;
    this.el.classList.toggle('docked', docked);
    if (docked && this.dockBox) {
      const b = this.dockBox;
      this.el.style.setProperty('--dock-x', `${b.x}px`);
      this.el.style.setProperty('--dock-y', `${b.y}px`);
      this.el.style.setProperty('--dock-w', `${b.w}px`);
      this.el.style.setProperty('--dock-h', `${b.h}px`);
    }
    if (c) this.foldLabel.textContent = foldText(c, this.others);
  }

  private levelOf(shareId: string) {
    return this.levels.get(shareId) ?? 1;
  }

  private applyVolume(item: StageItem) {
    const off = this.muted.has(item.shareId);
    this.mute.innerHTML = icon(off ? 'speakerOff' : 'speaker');
    this.mute.setAttribute('aria-label', off ? 'Unmute shared sound' : 'Mute shared sound');
    this.onScreenVolume(item.sharer, off ? 0 : this.levelOf(item.shareId));
  }

  /** Forget the sound levels of shares that have ended. */
  private dropEnded(live: string[]) {
    for (const id of [...this.levels.keys()]) if (!live.includes(id)) this.levels.delete(id);
    for (const id of [...this.muted]) if (!live.includes(id)) this.muted.delete(id);
  }

  private renderThumbs(items: StageItem[]) {
    const live = new Set(items.map((i) => i.shareId));
    for (const [id, t] of this.thumbs) {
      if (!live.has(id)) {
        t.el.remove();
        this.thumbs.delete(id);
      }
    }
    for (const item of items) {
      let t = this.thumbs.get(item.shareId);
      if (!t) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'stageThumb';
        const video = document.createElement('video');
        video.autoplay = true;
        video.playsInline = true;
        video.muted = true;
        const name = document.createElement('span');
        name.className = 'thumbName';
        el.append(video, name);
        el.onclick = () => {
          this.onPick(item.shareId);
          el.blur();
        };
        t = { el, video };
        this.thumbs.set(item.shareId, t);
      }
      (t.el.querySelector('.thumbName') as HTMLElement).textContent = thumbText(item);
      t.el.title = item.tooFar ? `Move closer to ${item.name} to see their screen` : `Watch ${item.name}'s screen`;
      const track = item.stream?.getVideoTracks()[0];
      if ((t.video.srcObject as MediaStream | null)?.getVideoTracks()[0] !== track) t.video.srcObject = item.stream && track ? item.stream : null;
    }
    // Keep the row in newest-first order.
    this.thumbRow.replaceChildren(...items.map((i) => this.thumbs.get(i.shareId)!.el));
  }

  // ------------------------------------------------------------------ drawing

  /** Turns on drawing: `store` holds everyone's strokes. `colorOf` gives a player's ink slot. */
  bindInk(opts: { store: InkStore; selfId: () => string; colorOf: (id: string) => number; nameOf: (id: string) => string }) {
    this.store = opts.store;
    this.selfId = opts.selfId;
    const video = this.main as HTMLVideoElement;
    this.layer = new InkLayer(this.frame, video, opts.store, opts.selfId, opts.colorOf);
    this.layer.nameOf = opts.nameOf;
    this.layer.onSend = (m) => this.onInk(m);
    this.layer.onPenChange = (on) => {
      this.syncPen();
      this.onPenChange(on);
    };
  }

  get penOn() {
    return !!this.layer?.penOn;
  }

  setPen(on: boolean) {
    if (!this.layer) return;
    this.layer.setPen(on);
    this.syncPen();
    this.onPenChange(this.layer.penOn);
  }

  /** Draws any ink that arrived. */
  wakeInk() {
    this.layer?.wake();
  }

  pausePen(ms: number) {
    this.layer?.pause(ms);
  }

  private makeInkButtons() {
    const btn = (b: HTMLButtonElement, html: string, label: string) => {
      b.type = 'button';
      b.className = 'stagebtn';
      b.innerHTML = html;
      b.setAttribute('aria-label', label);
      b.title = label;
    };
    btn(this.penBtn, icon('pen'), 'Draw on this screen');
    this.penBtn.setAttribute('aria-pressed', 'false');
    this.penBtn.onclick = () => {
      this.setPen(!this.penOn);
      this.penBtn.blur();
    };
    btn(this.keepBtn, icon('pin'), 'Keep my lines on screen');
    this.keepBtn.setAttribute('aria-pressed', 'false');
    this.keepBtn.onclick = () => {
      const on = this.keepBtn.getAttribute('aria-pressed') !== 'true';
      this.layer?.setKeep(on);
      this.keepBtn.setAttribute('aria-pressed', String(on));
      this.keepBtn.classList.toggle('on', on);
      this.keepBtn.blur();
    };
    btn(this.clearMine, `${icon('clear')}<span>Clear mine</span>`, 'Clear my lines');
    this.clearMine.onclick = () => {
      const id = this.current?.shareId;
      if (!id) return;
      this.store?.clear(id, 'mine', this.selfId());
      this.layer?.wake(); // finished kept lines stop the paint loop; repaint so they go from this screen too
      this.onInkClear(id, 'mine');
      this.clearMine.blur();
      this.refreshInk();
    };
    btn(this.clearAll, `${icon('clear')}<span>Clear all</span>`, 'Clear everyone\'s lines');
    this.clearAll.onclick = () => {
      const id = this.current?.shareId;
      if (!id) return;
      this.store?.clear(id, 'all', this.selfId());
      this.layer?.wake();
      this.onInkClear(id, 'all');
      this.clearAll.blur();
      this.refreshInk();
    };
    btn(this.allowBtn, 'Let others draw', 'Let others draw on your screen');
    this.allowBtn.setAttribute('aria-pressed', 'true');
    this.allowBtn.onclick = () => {
      const c = this.current;
      if (!c) return;
      this.onInkAllow(c.shareId, !c.drawing);
      this.allowBtn.blur();
    };
    this.inkTools.append(this.penBtn, this.keepBtn, this.clearMine, this.clearAll, this.allowBtn);
  }

  private syncPen() {
    const on = this.penOn;
    this.penBtn.classList.toggle('on', on);
    this.penBtn.setAttribute('aria-pressed', String(on));
  }

  /** Shows the drawing tools that apply to the large share now. */
  private refreshInk() {
    const c = this.current;
    if (!c || !this.layer) {
      this.inkTools.hidden = true;
      return;
    }
    this.inkTools.hidden = false;
    const canDraw = c.self || c.drawing;
    if (!canDraw && this.penOn) this.setPen(false);
    this.penBtn.disabled = !canDraw;
    this.penBtn.title = canDraw ? 'Draw on this screen' : `${c.name} turned drawing off`;
    this.keepBtn.disabled = !canDraw;
    this.clearMine.hidden = !(this.store && this.store.count(c.shareId, this.selfId()) > 0);
    this.clearAll.hidden = !c.self;
    this.allowBtn.hidden = !c.self;
    this.allowBtn.setAttribute('aria-pressed', String(c.drawing));
    this.allowBtn.classList.toggle('on', c.drawing);
    this.syncPen();
  }

  private showCue(names: string[]) {
    this.cue.textContent = names.length === 1 ? `${names[0]} started sharing` : `${names.join(', ')} started sharing`;
    this.cue.hidden = false;
    clearTimeout(this.cueTimer);
    this.cueTimer = window.setTimeout(() => (this.cue.hidden = true), CUE_MS);
  }

  private updateStatus() {
    const c = this.current;
    if (!c) return;
    this.status.textContent = stageStatus(c, this.lastFrameAt ? performance.now() - this.lastFrameAt : null);
    this.status.hidden = !this.status.textContent;
  }

  destroy() {
    clearInterval(this.watchTimer);
    clearTimeout(this.dockTimer);
    clearTimeout(this.cueTimer);
  }
}
