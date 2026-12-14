// "Reach me in the background": the browser side. Every `notify` already reaches a hidden tab over the open socket (timers and
// drawing stop, the socket does not). For each one this controller asks src/reach-rules.ts what to do and then raises a desktop
// notice, plays a short chime and marks the tab title and icon. Nothing goes back to the server: whether a tab is in front never
// leaves it. It must not import office-ui, status or main (they touch the DOM when loaded); all of that comes in through
// `ReachDeps`, and the browser through `ReachEnv`, so it runs in unit tests with fakes.
import type { ClientMsg, PlayerStatus } from '../shared/protocol';
import { statusId } from '../shared/status';
import { createCrossTab, type LockManagerLike } from './reach-crosstab';
import { loadReachPrefs, type ReachPrefs } from './reach-prefs';
import {
  CHIME_GAP_MS,
  REACH_POLICY,
  addMissed,
  decide,
  expiredText,
  missedEntry,
  missedLine,
  reachTag,
  reachText,
  ringBackTarget,
  stillMissed,
  titleFor,
  type MissedEntry,
  type ReachMsg,
  type ReachPermission,
} from './reach-rules';

const APP_TITLE = 'Shyft Office';

// ------------------------------------------------------------- the browser, as the controller sees it

export interface NotificationLike {
  close(): void;
  onclick: ((...args: never[]) => unknown) | null;
}
export interface NotificationCtorLike {
  new (title: string, options?: { body?: string; tag?: string; silent?: boolean; requireInteraction?: boolean }): NotificationLike;
  readonly permission: string;
}
export interface LinkLike {
  href: string;
}
export interface AudioContextLike {
  readonly state: string;
  readonly currentTime: number;
  readonly destination: unknown;
  resume(): Promise<void>;
  suspend(): Promise<void>;
  createOscillator(): {
    type: string;
    frequency: { setValueAtTime(value: number, time: number): unknown };
    connect(node: unknown): unknown;
    start(when?: number): void;
    stop(when?: number): void;
  };
  createGain(): {
    gain: {
      setValueAtTime(value: number, time: number): unknown;
      linearRampToValueAtTime(value: number, time: number): unknown;
      exponentialRampToValueAtTime(value: number, time: number): unknown;
    };
    connect(node: unknown): unknown;
  };
}

export interface ReachEnv {
  doc: {
    readonly visibilityState: string;
    hasFocus(): boolean;
    title: string;
    /** The tab's `<link rel="icon">`, created when missing; null when there is no document head. */
    iconLink?(): LinkLike | null;
  };
  Notification?: NotificationCtorLike | undefined;
  newAudio?: () => AudioContextLike;
  locks?: LockManagerLike | undefined;
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  /** A 32x32 PNG data URL for the tab icon (with a red dot or not), or null when there is no canvas. */
  drawIcon?(dot: boolean): string | null;
  /** This device's settings, read fresh on every message so the switches take effect at once. */
  prefs(): ReachPrefs;
}

export interface ReachNoticeOpts {
  key?: string;
  ttlMs?: number;
  buttons?: { label: string; onClick: () => void }[];
}

export interface ReachDeps {
  myStatus(): PlayerStatus;
  roomName(areaId: string): string | undefined;
  isOnline(playerId: string): boolean;
  /** The display name of a player who is here, if known. */
  nameOf(playerId: string): string | undefined;
  send(msg: ClientMsg): void;
  notice(text: string, opts: ReachNoticeOpts): void;
  noticeShown(key: string): boolean;
  focusWindow(): void;
}

export interface ReachController {
  /** Call for every `notify` message, before the in-page notice. Resolves once the desktop notice and chime are settled. */
  onNotify(msg: ReachMsg): Promise<void>;
  /** The tab came to the front (visibility or focus). */
  onFront(): void;
  /** Call from a click or key press: browsers only let sound start after one. */
  unlockAudio(): void;
  /** The Test button: plays the chime now, whatever the Sound switch says. */
  playTest(): Promise<void>;
}

// ------------------------------------------------------------------------------ the chime

/** Two short soft notes, high then low. */
const CHIME = {
  notes: [
    { freq: 880, at: 0 },
    { freq: 660, at: 0.14 },
  ],
  noteSec: 0.12,
  peak: 0.15,
  idleSuspendMs: 1000,
};

export function createReach(env: ReachEnv, deps: ReachDeps): ReachController {
  const crosstab = createCrossTab(env.locks, (fn, ms) => env.setTimeout(fn, ms));
  const inFront = () => env.doc.visibilityState === 'visible' && env.doc.hasFocus();
  const guard = <T>(fn: () => T, fallback: T): T => {
    try {
      return fn();
    } catch {
      return fallback;
    }
  };

  let count = 0;
  let missed: MissedEntry[] = [];
  let lastChimeAt: number | undefined;
  const open = new Map<string, NotificationLike>();

  // ---- icon
  const icons: { plain?: string | null; dot?: string | null } = {};
  function setIcon(dot: boolean): void {
    try {
      const key = dot ? 'dot' : 'plain';
      if (!(key in icons)) icons[key] = env.drawIcon?.(dot) ?? null;
      const url = icons[key];
      if (!url) return;
      const link = env.doc.iconLink?.();
      if (link) link.href = url;
    } catch {
      /* the tab keeps whatever icon it had */
    }
  }
  setIcon(false);

  // ---- chime
  let audio: AudioContextLike | undefined;
  let suspendToken = 0;
  function suspendSoon(ms: number): void {
    const token = ++suspendToken;
    env.setTimeout(() => {
      if (token === suspendToken) void audio?.suspend().catch(() => undefined);
    }, ms);
  }

  function unlockAudio(): void {
    if (audio || !env.newAudio) return;
    try {
      audio = env.newAudio();
      const a = audio;
      void a.resume().then(
        () => suspendSoon(0),
        () => undefined,
      );
    } catch {
      audio = undefined;
    }
  }

  async function playChime(volume: number): Promise<void> {
    const a = audio;
    if (!a || volume <= 0) return;
    try {
      await a.resume();
      if (a.state === 'suspended') return; // the browser won't let this tab make sound yet: the notice and title still happen
      const t0 = a.currentTime;
      const peak = CHIME.peak * Math.min(1, volume);
      for (const note of CHIME.notes) {
        const start = t0 + note.at;
        const end = start + CHIME.noteSec;
        const osc = a.createOscillator();
        const amp = a.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(note.freq, start);
        amp.gain.setValueAtTime(0.0001, start);
        amp.gain.linearRampToValueAtTime(peak, start + 0.02);
        amp.gain.exponentialRampToValueAtTime(0.0001, end);
        osc.connect(amp);
        amp.connect(a.destination);
        osc.start(start);
        osc.stop(end + 0.02);
      }
      const last = CHIME.notes[CHIME.notes.length - 1]!;
      suspendSoon(Math.round((last.at + CHIME.noteSec) * 1000) + CHIME.idleSuspendMs);
    } catch {
      /* no sound this time */
    }
  }

  // ---- desktop notices
  function show(tag: string, body: string, sticky: boolean): NotificationLike | undefined {
    const N = env.Notification;
    if (!N) return undefined;
    try {
      const n = new N(APP_TITLE, { body, tag, silent: true, requireInteraction: sticky });
      n.onclick = () => {
        guard(() => deps.focusWindow(), undefined);
        guard(() => n.close(), undefined);
        if (open.get(tag) === n) open.delete(tag);
      };
      open.set(tag, n);
      return n;
    } catch {
      return undefined;
    }
  }

  async function showOs(msg: ReachMsg, tag: string, body: string, textOpts: { roomName: string | undefined; hideNames: boolean; fromName: string | undefined }): Promise<void> {
    if (!(await crosstab.claim('os:' + tag, CHIME_GAP_MS))) return;
    if (inFront()) return; // the person came back while we waited for the lock
    const policy = REACH_POLICY[msg.kind];
    const n = show(tag, body, policy.sticky);
    if (!n) return;
    // A hidden tab's timers run late, which is fine: this is only cleanup. After the in-page notice's life the entry in the
    // system list is rewritten so it no longer reads like a live ring.
    env.setTimeout(() => {
      if (open.get(tag) !== n || inFront()) return;
      const text = expiredText(msg, textOpts);
      if (text && text !== body) show(tag, text, false);
    }, policy.noticeMs);
  }

  // ---- the controller
  async function onNotify(msg: ReachMsg): Promise<void> {
    try {
      const prefs = env.prefs();
      const now = env.now();
      const front = inFront();
      const permission: ReachPermission = env.Notification ? (env.Notification.permission as ReachPermission) : 'unsupported';
      const d = decide({
        kind: msg.kind,
        myStatus: statusId(deps.myStatus()),
        inFront: front,
        prefs,
        permission,
        now,
        lastChimeAt,
      });
      if (!d.os && !d.chime && !d.badge) return;
      const roomName = msg.areaId ? guard(() => deps.roomName(msg.areaId as string), undefined) : undefined;
      const fromName = msg.from ? guard(() => deps.nameOf(msg.from as string), undefined) : undefined;
      const textOpts = { roomName, hideNames: prefs.hideNames, fromName };
      const tag = reachTag(msg);
      const body = reachText(msg, textOpts);

      if (d.badge) {
        count++;
        env.doc.title = titleFor(count, body, APP_TITLE);
        setIcon(true);
        missed = addMissed(missed, missedEntry(msg, textOpts, now));
      }
      const jobs: Promise<void>[] = [];
      if (d.chime) {
        lastChimeAt = now; // reserve it now, so a second ring a moment later is refused even before the lock answers
        jobs.push(crosstab.claim('chime', CHIME_GAP_MS).then((won) => (won ? playChime(prefs.volume) : undefined)));
      }
      if (d.os && body) jobs.push(showOs(msg, tag, body, textOpts));
      await Promise.all(jobs.map((j) => j.catch(() => undefined)));
    } catch {
      /* a fault here must never cost the in-page notice */
    }
  }

  function onFront(): void {
    try {
      if (!inFront()) return;
      count = 0;
      env.doc.title = APP_TITLE;
      setIcon(false);
      for (const n of open.values()) guard(() => n.close(), undefined);
      open.clear();
      const now = env.now();
      const kept = missed.filter((e) => stillMissed(e, now, (k) => guard(() => deps.noticeShown(k), false)));
      missed = [];
      const line = missedLine(kept, now);
      if (!line) return;
      const target = ringBackTarget(kept, (id) => guard(() => deps.isOnline(id), false));
      const buttons: { label: string; onClick: () => void }[] = [];
      if (target) {
        const label = target.name && target.name !== 'Someone' ? `Ring ${target.name} back` : 'Ring back';
        buttons.push({ label, onClick: () => deps.send({ t: 'ring', to: target.from }) });
      }
      buttons.push({ label: 'OK', onClick: () => undefined });
      deps.notice(line, { key: 'reach-missed', ttlMs: 20_000, buttons });
    } catch {
      /* the page itself carries on */
    }
  }

  async function playTest(): Promise<void> {
    unlockAudio();
    await playChime(env.prefs().volume);
  }

  return { onNotify, onFront, unlockAudio, playTest };
}

// ------------------------------------------------------------------------- the real browser

/** The tab icon: a small door glyph in the office's colours; with `dot`, a red mark top right. Null without a canvas. */
function drawTabIcon(dot: boolean): string | null {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const g = canvas.getContext('2d');
    if (!g) return null;
    g.fillStyle = '#383c60'; // PALETTE.wallCap.dark
    g.fillRect(2, 2, 28, 28);
    g.fillStyle = '#f1c453'; // the HUD accent (--accent)
    g.fillRect(8, 6, 16, 22);
    g.fillStyle = '#231c2e'; // PALETTE.ink
    g.fillRect(11, 9, 10, 19);
    g.fillStyle = '#f1c453';
    g.fillRect(18, 18, 2, 2);
    if (dot) {
      g.fillStyle = '#ffffff';
      g.beginPath();
      g.arc(24, 8, 8, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#e04f5f';
      g.beginPath();
      g.arc(24, 8, 6, 0, Math.PI * 2);
      g.fill();
    }
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

function findOrMakeIconLink(): LinkLike | null {
  if (!document.head) return null;
  let link = document.getElementById('reachIcon') as HTMLLinkElement | null; // we only ever create this id, and as a <link>
  if (!link) {
    link = document.createElement('link');
    link.id = 'reachIcon';
    link.rel = 'icon';
    link.type = 'image/png';
    document.head.append(link);
  }
  return link;
}

export function browserReachEnv(): ReachEnv {
  return {
    doc: {
      get visibilityState() {
        return document.visibilityState;
      },
      hasFocus: () => document.hasFocus(),
      get title() {
        return document.title;
      },
      set title(v: string) {
        document.title = v;
      },
      iconLink: findOrMakeIconLink,
    },
    Notification: typeof Notification === 'undefined' ? undefined : Notification,
    newAudio: () => new AudioContext(),
    locks: typeof navigator !== 'undefined' && 'locks' in navigator ? navigator.locks : undefined,
    now: () => Date.now(),
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    drawIcon: drawTabIcon,
    prefs: () => loadReachPrefs(),
  };
}

/** The controller for this page. */
export function initReach(deps: ReachDeps): ReachController {
  return createReach(browserReachEnv(), deps);
}
