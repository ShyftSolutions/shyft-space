// A sign-in at a provider can run out while a call goes on (the cookie is gone, or a day has passed). The call is never cut, but the
// office's answers to the page's own requests turn into 401 "signed-out", and pictures stop loading. This watches those answers and
// says so once. It also leaves a mark for the tab that signs in again, so that tab says "go back to your call" and does not put up the
// join card. Nothing watches unless the page starts it (`watchAnswers`, only where people sign in at a provider).
import { at } from './base';
import { readLocal, writeLocal } from './storage';

/** A picture that failed asks the office at most this often. */
const ASK_EVERY_MS = 60_000;

/** What the page does when the sign-in has run out, and when it is back. */
export interface Watch {
  ended(): void;
  renewed(): void;
}

/** What `watchAnswers` may be given in a test: the clock, and how the question is asked (null = no answer). */
export interface WatchDeps {
  now?: () => number;
  ask?: () => Promise<{ status: number; body: unknown } | null>;
}

let watch: (Watch & Required<WatchDeps>) | null = null;
let over = false;
let lastAsk: number | null = null;
let asking = false;
/** The running question was asked because the tab was shown: its "signed out" brings the notice back, though one is already up. */
let again = false;

/** Asks for a file that is behind the sign-in: `/api/me` says 401 from 12 hours on, while pictures still load. */
async function askOffice(): Promise<{ status: number; body: unknown } | null> {
  try {
    const res = await fetch(at('/sprites/index.json'), { cache: 'no-store', redirect: 'manual' });
    let body: unknown;
    if (res.status === 401) {
      try {
        body = await res.json();
      } catch {
        body = undefined;
      }
    }
    return { status: res.status, body };
  } catch {
    return null; // no network: that is no answer
  }
}

/** Starts watching. Returns what stops it (tests). */
export function watchAnswers(w: Watch, deps: WatchDeps = {}): () => void {
  watch = { ...w, now: deps.now ?? Date.now, ask: deps.ask ?? askOffice };
  over = false;
  lastAsk = null;
  asking = false;
  again = false;
  const mine = watch;
  return () => {
    if (watch === mine) watch = null;
  };
}

/** Whether a body is the office's word for "signed out". */
const isSignedOut = (body: unknown): boolean =>
  body !== null && typeof body === 'object' && (body as { error?: unknown }).error === 'signed-out';

/**
 * An answer to one of the page's own requests. A 401 "signed-out" calls `ended` once, until a good answer (2xx) calls `renewed`.
 * Every other answer is ignored.
 */
export function sawAnswer(status: number, body: unknown): void {
  if (!watch) return;
  if (status === 401 && isSignedOut(body)) {
    if (over) return;
    over = true;
    watch.ended();
  } else if (status >= 200 && status < 300 && over) {
    over = false;
    watch.renewed();
  }
}

function question(): void {
  const w = watch;
  if (!w || asking) return;
  asking = true;
  lastAsk = w.now();
  void w.ask().then(
    (answer) => {
      asking = false;
      const bringBack = again;
      again = false;
      if (!answer || watch !== w) return;
      // The notice goes when its button is pressed, so a look at a sign-in that is still over puts it up again (it has a key: it
      // replaces itself). Every other answer is an ordinary one.
      if (bringBack && over && answer.status === 401 && isSignedOut(answer.body)) w.ended();
      else sawAnswer(answer.status, answer.body);
    },
    () => {
      asking = false;
      again = false;
    },
  );
}

/** A picture did not load: ask the office why, at most once a minute (the answer may be that nothing is wrong). */
export function pictureFailed(): void {
  if (!watch || (lastAsk !== null && watch.now() - lastAsk < ASK_EVERY_MS)) return;
  question();
}

/**
 * The tab is shown again: when the sign-in is still over, look once more (the person may have signed in elsewhere). Not held back by
 * the minute. A "signed out" answer to it raises the notice again, as the person may have closed it or the new tab.
 */
export function askAgain(): void {
  if (!watch || !over) return;
  again = true; // also when a question is already running: its answer is the one the person came back for
  question();
}

// ---- the mark that tells the new tab it was opened to sign in again

const MARK_KEY = 'shyft-office:signing-in-again';
/** A mark older than this is no longer about the call that left it. */
const MARK_FRESH_MS = 5 * 60_000;

/** Leaves the mark (the time) on this device. Blocked storage = no mark = the new tab shows the join card. */
export function leaveMark(now: number = Date.now()): void {
  writeLocal(MARK_KEY, String(now));
}

/** Takes the mark away, whatever it says; true when it was younger than five minutes (and so is about the call). */
export function takeMark(now: number = Date.now()): boolean {
  const raw = readLocal(MARK_KEY);
  if (raw === null) return false;
  writeLocal(MARK_KEY, null);
  const at = Number(raw);
  const age = now - at;
  return Number.isFinite(at) && age >= 0 && age < MARK_FRESH_MS;
}

/**
 * The notice's button: the mark first, then the sign-in in a new tab that has no link back to this one. The mark is about this tab's
 * call: when this tab is closed or reloaded (`pagehide`, once) it takes its mark away, unless a newer one has replaced it, so the
 * tab that signs in after a reload never says "go back to the tab with your call".
 */
export function signInInNewTab(now: () => number = Date.now): void {
  const t = now();
  const left = String(t);
  leaveMark(t);
  window.addEventListener('pagehide', () => {
    if (readLocal(MARK_KEY) === left) writeLocal(MARK_KEY, null);
  }, { once: true });
  window.open(at('/auth/start'), '_blank', 'noopener');
}
