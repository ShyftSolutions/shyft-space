import type { PlayerStatus } from '../shared/protocol';
import { statusId } from '../shared/status';
import { markDevice } from './a11y';
import { stripShown } from './callStrip';
import { icon, type IconName } from './icons';
import { shareNoteText } from './shareStage';
import { statusBadge } from './status-badge';
/** One person in the conversation panel. */
export interface TileInfo {
  id: string;
  name: string;
  mic: boolean;
  cam: boolean;
  status?: PlayerStatus;
  /** Shown when the camera is off. */
  avatar: HTMLCanvasElement | undefined;
  /** The person's video, when they have it on. */
  stream: MediaStream | null;
  self: boolean;
  /** Their voice can be heard right now: the tile gets a green outline. */
  talking: boolean;
  /** They are sharing their screen: the tile gets a screen mark. */
  sharing?: boolean;
  /** A call is set up with them but their sound has not arrived yet: the tile reads "Connecting…". */
  connecting?: boolean;
}

/** What the Share screen button shows. */
/** `unavailable` is the reason, shown under the heading and as the button's tooltip; `label` replaces "Unavailable" on the button. */
export type ShareControl = 'idle' | 'picking' | 'sharing' | { unavailable: string; label?: string };

/** How the bar's Share screen button looks and answers for a state of the share control (Q8: greyed, with the reason in the tip, never hidden). */
export interface ShareButtonState {
  /** The button's name: its tip and its aria-label. */
  label: string;
  /** Sharing right now (aria-pressed). */
  pressed: boolean;
  /** Greyed and not pressable (aria-disabled: the button stays reachable by keyboard, so its reason can be read). */
  disabled: boolean;
  icon: IconName;
}

/** The Share screen button for a state: "Share screen", "Stop sharing", or greyed with the reason after the name. */
export function shareButtonState(state: ShareControl): ShareButtonState {
  if (state === 'sharing') return { label: 'Stop sharing', pressed: true, disabled: false, icon: 'screenOff' };
  if (state === 'picking') return { label: 'Choosing a screen to share', pressed: false, disabled: true, icon: 'screen' };
  if (typeof state === 'object') return { label: `Share screen: ${state.unavailable}`, pressed: false, disabled: true, icon: 'screen' };
  return { label: 'Share screen', pressed: false, disabled: false, icon: 'screen' };
}

/** The part of the button these helpers use: a real button fits, and so does a plain object in a test. */
export interface ShareButtonEl {
  classList: { toggle(name: string, force?: boolean): boolean };
  setAttribute(name: string, value: string): void;
  innerHTML: string;
  blur(): void;
  addEventListener(type: 'click', listener: (e: { detail: number }) => void): void;
}

/** Drives the bar's `#shareBtn` from the share control; it writes to the page only when the state changed. */
export class ShareButton {
  private key = '';
  private disabled = false;

  constructor(private el: ShareButtonEl, onShare: () => void) {
    el.addEventListener('click', (e) => {
      if (this.disabled) return;
      onShare();
      if (e.detail > 0) el.blur(); // a click leaves no focus on the button (the keys go back to the game); Enter and Space keep it
    });
    this.set('idle');
  }

  set(state: ShareControl) {
    const v = shareButtonState(state);
    const key = `${v.label}|${v.pressed}|${v.disabled}|${v.icon}`;
    if (key === this.key) return;
    this.key = key;
    this.disabled = v.disabled;
    this.el.classList.toggle('on', v.pressed);
    this.el.setAttribute('aria-pressed', String(v.pressed));
    this.el.setAttribute('aria-label', v.label);
    this.el.setAttribute('aria-disabled', String(v.disabled));
    this.el.innerHTML = icon(v.icon);
  }
}

interface Tile {
  el: HTMLElement;
  video: HTMLVideoElement;
  avatar: HTMLElement;
  who: HTMLElement;
  mark: HTMLElement;
  conn: HTMLElement;
  /** Your own tile only: the mic and camera buttons. */
  controls?: { mic: HTMLButtonElement; cam: HTMLButtonElement };
  /** The picture currently drawn in `avatar`, so a changed character is noticed. */
  drawn?: HTMLCanvasElement;
}

/** The strip of video tiles shown while you are in a conversation. Tiles persist across renders so video does not flicker. */
export class CallPanel {
  private tiles = new Map<string, Tile>();
  private head = document.createElement('div');
  private headText = document.createElement('span');
  private customizeBtn = document.createElement('button');
  private customizeOpen: (() => void) | null = null;
  private banner = document.createElement('div');
  private bannerVideo = document.createElement('video');
  private bannerNote = document.createElement('span');
  /** Why Share screen can't be pressed, in words on the panel (the tooltip alone is not enough). */
  private shareNote = document.createElement('div');
  private openBtn = document.createElement('button');
  private ownOpen = false;
  /** The pointing board is open: the panel is one row of small tiles. */
  private compact = false;
  /** The label of the last render (null = nothing to show). */
  private label: string | null = null;

  /**
   * `onToggle` is what the mic and camera buttons on your own tile do (the same as the toolbar buttons).
   * `onShare` is what the banner's Stop sharing button does (the Share screen button is in the bar: `ShareButton`).
   */
  constructor(
    private root: HTMLElement,
    private onToggle: (which: 'mic' | 'cam') => void = () => {},
    private onShare: () => void = () => {},
    /** Open or close the larger in-app view of your own share, which you draw on. */
    private onOpenOwn: (open: boolean) => void = () => {},
  ) {
    this.head.className = 'head';
    this.customizeBtn.type = 'button';
    this.customizeBtn.className = 'sharebtn';
    this.customizeBtn.textContent = 'Customize desk';
    this.customizeBtn.hidden = true;
    this.head.append(this.headText, this.customizeBtn);

    this.shareNote.className = 'shareNote';
    this.shareNote.hidden = true;
    this.banner.className = 'shareBanner';
    this.banner.hidden = true;
    this.bannerVideo.autoplay = true;
    this.bannerVideo.playsInline = true;
    this.bannerVideo.muted = true; // your own share: never played back to you
    const text = document.createElement('div');
    text.className = 'bannerText';
    const title = document.createElement('strong');
    title.textContent = 'You are sharing';
    const stop = document.createElement('button');
    stop.type = 'button';
    stop.className = 'sharebtn stop';
    stop.textContent = 'Stop sharing';
    stop.onclick = () => {
      this.onShare();
      stop.blur();
    };
    this.openBtn.type = 'button';
    this.openBtn.className = 'sharebtn';
    this.openBtn.onclick = () => {
      this.ownOpen = !this.ownOpen;
      this.onOpenOwn(this.ownOpen);
      this.openBtn.blur();
    };
    this.openBtn.textContent = 'Open';
    this.openBtn.title = 'Open your shared screen here, to draw on it';
    const actions = document.createElement('div');
    actions.className = 'bannerActions';
    actions.append(this.openBtn, stop);
    text.append(title, this.bannerNote, actions);
    this.banner.append(this.bannerVideo, text);
    // A folded share's chip is placed by the share stage inside this panel: look at it when it appears or changes.
    if (typeof MutationObserver !== 'undefined') {
      new MutationObserver(() => this.applyVisibility()).observe(this.root, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] });
    }
  }

  /** While the pointing board is open the panel shrinks to one row of small tiles (and hides when you are alone). */
  setCompact(on: boolean) {
    if (this.compact === on) return;
    this.compact = on;
    this.root.classList.toggle('compact', on);
    this.applyVisibility();
  }

  /** The one place that decides whether the panel shows. It only hides: tiles and videos stay where they are. */
  private applyVisibility() {
    const foldShown = !!this.root.querySelector('.stageFold:not([hidden])');
    const dockedShown = !!this.root.querySelector('#shareStage.docked:not([hidden])'); // docked beside the board: fixed in the page, so it adds nothing to the strip's height
    const hide = this.label === null || !stripShown({ compact: this.compact, tiles: this.tiles.size, sharing: !this.banner.hidden, foldShown, dockedShown });
    if (this.root.hidden !== hide) this.root.hidden = hide;
  }

  /** Shows the Customize desk button in the heading (your own desk's view only), or hides it with null. */
  setCustomize(open: (() => void) | null) {
    // Called every frame: touch the button only when the handler is a different one, so an idle page writes nothing to the DOM.
    if (open === this.customizeOpen) return;
    this.customizeOpen = open;
    this.customizeBtn.hidden = !open;
    this.customizeBtn.onclick = open && (() => {
      open();
      this.customizeBtn.blur();
    });
  }

  /** Why nobody else can share right now (three people already do), as a line under the banner; the Share button itself is on the bar. */
  setShareNote(state: ShareControl) {
    const note = shareNoteText(state);
    this.shareNote.hidden = !note;
    this.shareNote.textContent = note;
  }

  /** Shows (or, with null, hides) the "You are sharing" banner with a small preview of your own screen. */
  setSharingBanner(stream: MediaStream | null, alone: boolean, open = false) {
    this.banner.hidden = !stream;
    this.applyVisibility();
    this.ownOpen = open;
    this.openBtn.textContent = open ? 'Close' : 'Open';
    this.openBtn.title = open ? 'Close the larger view of your shared screen' : 'Open your shared screen here, to draw on it';
    if (this.bannerVideo.srcObject !== stream) this.bannerVideo.srcObject = stream;
    this.bannerNote.textContent = alone ? 'No one else is here yet' : '';
  }

  /**
   * Pass `label: null` when there is nothing to show. `kind` is 'desk' for the view at your own desk (no "conversation is full"
   * text) and 'conversation' otherwise.
   */
  render(label: string | null, tiles: TileInfo[], full: boolean, kind: 'desk' | 'conversation' = 'conversation') {
    this.label = label;
    if (label === null) {
      this.tiles.forEach((t) => t.el.remove());
      this.tiles.clear();
      this.applyVisibility();
      return;
    }
    this.headText.textContent = kind === 'desk' ? label : full ? `${label} · conversation is full` : `${label} · ${tiles.length}`;
    this.head.classList.toggle('full', full && kind !== 'desk');
    this.root.prepend(this.head);
    this.head.after(this.banner);
    this.banner.after(this.shareNote);

    const live = new Set(tiles.map((t) => t.id));
    for (const [id, t] of this.tiles) {
      if (!live.has(id)) {
        t.el.remove();
        this.tiles.delete(id);
      }
    }
    for (const info of tiles) {
      let tile = this.tiles.get(info.id);
      if (!tile) {
        tile = this.makeTile(info);
        this.tiles.set(info.id, tile);
        this.root.append(tile.el);
      }
      this.update(tile, info);
    }
    this.applyVisibility();
  }

  private makeTile(info: TileInfo): Tile {
    const el = document.createElement('div');
    el.className = 'tile';
    const avatar = document.createElement('div');
    const video = document.createElement('video');
    video.autoplay = true;
    video.playsInline = true;
    video.muted = true; // remote sound is played through the audio graph, not this element
    if (info.self) video.className = 'self';
    const who = document.createElement('div');
    who.className = 'who';
    const mark = document.createElement('span');
    mark.className = 'sharemark';
    mark.innerHTML = icon('screen');
    mark.title = 'Sharing their screen';
    mark.hidden = true;
    const conn = document.createElement('span');
    conn.className = 'conn';
    conn.textContent = 'Connecting…';
    conn.hidden = true;
    el.append(avatar, video, who, mark, conn);
    if (!info.self) return { el, video, avatar, who, mark, conn };
    // Your own tile carries the mic and camera buttons, like the controls on a tile in a video call.
    const button = (which: 'mic' | 'cam', label: string) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `tilebtn ${which}`;
      b.innerHTML = icon(which);
      b.setAttribute('aria-label', label);
      b.title = which === 'mic' ? 'Microphone (M)' : 'Camera (C)';
      b.onclick = () => {
        this.onToggle(which);
        b.blur();
      };
      return b;
    };
    const controls = { mic: button('mic', 'Microphone'), cam: button('cam', 'Camera') };
    const bar = document.createElement('div');
    bar.className = 'tilebar';
    bar.append(controls.mic, controls.cam);
    el.append(bar);
    return { el, video, avatar, who, mark, conn, controls };
  }

  private update(tile: Tile, info: TileInfo) {
    tile.el.classList.toggle('talking', info.talking);
    const hasVideo = info.cam && !!info.stream && info.stream.getVideoTracks().length > 0;
    tile.video.hidden = !hasVideo;
    const showing = (tile.video.srcObject as MediaStream | null)?.getVideoTracks()[0];
    if (hasVideo && showing !== info.stream!.getVideoTracks()[0]) tile.video.srcObject = info.stream;
    if (!hasVideo) tile.video.srcObject = null;
    tile.avatar.hidden = hasVideo;
    // Redraw when the person's character changes (a loaded custom sheet, or a new choice), not just the first time.
    if (info.avatar && tile.drawn !== info.avatar) {
      const c = document.createElement('canvas');
      c.width = info.avatar.width;
      c.height = info.avatar.height;
      c.getContext('2d')!.drawImage(info.avatar, 0, 0);
      tile.avatar.replaceChildren(c);
      tile.drawn = info.avatar;
    }
    tile.mark.hidden = !info.sharing;
    tile.conn.hidden = !info.connecting;
    if (tile.controls) {
      markDevice(tile.controls.mic, info.mic);
      markDevice(tile.controls.cam, info.cam);
    }
    const label = `${info.mic ? '' : '🔇 '}${info.name}${info.self ? ' (you)' : ''}`;
    tile.who.replaceChildren(...(info.status && statusId(info.status) !== 'available' ? [statusBadge(info.status), document.createTextNode(' ')] : []), document.createTextNode(label));
  }
}
