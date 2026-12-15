// Per-device settings for background notices ("Reach me in the background"). They live in this browser's localStorage, so a
// phone and a laptop can differ, and nothing about them goes to the server.
import { readLocal, writeLocal } from './storage';

export const REACH_KEY = 'shyft.reach.v1';

export interface ReachPrefs {
  /** Desktop notices on. Takes effect only once the browser permission is granted. */
  notify: boolean;
  /** The chime for rings, knocks and invites while the tab is in the background. */
  sound: boolean;
  /** 0..1 */
  volume: number;
  /** Show "Someone" instead of the person's name in desktop notices and the tab title. */
  hideNames: boolean;
  /** The one-time permission card was answered ("Turn on" or "Not now"). */
  offerDone: boolean;
}

export const DEFAULT_PREFS: ReachPrefs = { notify: true, sound: true, volume: 0.5, hideNames: false, offerDone: false };

export interface PrefsStore {
  get(key: string): string | null;
  set(key: string, value: string | null): void;
}

const deviceStore: PrefsStore = { get: readLocal, set: writeLocal };

/** This device's settings; any missing or odd field falls back to its default. */
export function loadReachPrefs(store: PrefsStore = deviceStore): ReachPrefs {
  const out: ReachPrefs = { ...DEFAULT_PREFS };
  try {
    const raw: unknown = JSON.parse(store.get(REACH_KEY) ?? 'null');
    if (!raw || typeof raw !== 'object') return out;
    const r = raw as Partial<Record<keyof ReachPrefs, unknown>>; // shape checked field by field just below
    if (typeof r.notify === 'boolean') out.notify = r.notify;
    if (typeof r.sound === 'boolean') out.sound = r.sound;
    if (typeof r.hideNames === 'boolean') out.hideNames = r.hideNames;
    if (typeof r.offerDone === 'boolean') out.offerDone = r.offerDone;
    if (typeof r.volume === 'number' && Number.isFinite(r.volume)) out.volume = Math.min(1, Math.max(0, r.volume));
  } catch {
    /* defaults */
  }
  return out;
}

export function saveReachPrefs(prefs: ReachPrefs, store: PrefsStore = deviceStore): void {
  try {
    store.set(REACH_KEY, JSON.stringify(prefs));
  } catch {
    /* not remembered this time */
  }
}
