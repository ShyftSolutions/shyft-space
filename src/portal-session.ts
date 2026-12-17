// Behind a company portal, a sign-in can end while the office is open. This is the page's reasoning about it, all pure:
// what the answer of `/api/me` means, what to do after a connection closes, and when to warn that the sign-in is about to end.
// The requests, the card and the timers are in portal-client.ts.

/** What `/api/me` told us. */
export type Me = { memberId: string; name: string; endsInMs?: number };
export type Probe = { kind: 'in'; me: Me } | { kind: 'out'; note?: string } | { kind: 'no-access' } | { kind: 'unknown' };

/**
 * Reads the answer to `fetch(at('/api/me'), { redirect: 'manual' })`. `body` is the parsed JSON, or undefined when it was not JSON.
 * In = 200 whose JSON says `how: 'portal'` and `signedIn: true` (any other 200, such as the portal's sign-in page, is signed out);
 * out = 401 or an opaque redirect; no access = 403; everything else (an outage, a network error) is unknown.
 */
export function readProbe(status: number, type: string, body: unknown): Probe {
  if (type === 'opaqueredirect') return { kind: 'out' };
  if (status === 401) return { kind: 'out' };
  if (status === 403) return { kind: 'no-access' };
  if (status !== 200) return { kind: 'unknown' };
  const b = body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : undefined; // JSON parsed above; each field is checked
  if (!b || b.how !== 'portal' || b.signedIn !== true) return { kind: 'out' };
  if (typeof b.memberId !== 'string' || b.memberId === '' || typeof b.name !== 'string') return { kind: 'unknown' };
  const ends = b.endsInMs;
  return { kind: 'in', me: { memberId: b.memberId, name: b.name, ...(typeof ends === 'number' && Number.isFinite(ends) ? { endsInMs: Math.max(0, ends) } : {}) } };
}

/** What the page knows of a closed connection. */
export interface CloseFacts {
  code: number;
  /** Whether the socket had opened before it closed. */
  opened: boolean;
}

/** The server's own words for an ended sign-in and for access that changed. */
export const SIGNED_OUT_CLOSE = 4401;
export const NO_ACCESS_CLOSE = 4403;
/** A second 4401 or 4403 within this long means asking again will not help. */
export const AUTH_CLOSE_WINDOW_MS = 60_000;

/** After 4401, 4403 or a socket that never opened, ask first; any other close of an opened socket is just a lost connection. */
export function needsProbe(c: CloseFacts): boolean {
  return !c.opened || c.code === SIGNED_OUT_CLOSE || c.code === NO_ACCESS_CLOSE;
}

export type CardKind = 'signed-out' | 'no-access';
export type Next = 'retry' | CardKind;

/** Keeps the one fact the rule needs: when the last 4401/4403 came. */
export class AuthCloses {
  private last: number | null = null;

  /** What to do after a close, given what the probe said (undefined when none was needed). `retry` goes on as without portal. */
  next(c: CloseFacts, probe: Probe | undefined, now: number): Next {
    const auth = c.code === SIGNED_OUT_CLOSE || c.code === NO_ACCESS_CLOSE;
    const again = auth && this.last !== null && now - this.last < AUTH_CLOSE_WINDOW_MS;
    if (auth) this.last = now;
    if (!probe) return 'retry'; // an ordinary close of an opened socket: no question asked
    if (probe.kind === 'out') return 'signed-out';
    if (probe.kind === 'no-access') return 'no-access';
    if (probe.kind === 'unknown') return 'retry';
    // Signed in, yet the office keeps refusing: do not loop. Say what the server said.
    if (again) return c.code === NO_ACCESS_CLOSE ? 'no-access' : 'signed-out';
    return 'retry';
  }
}

/** The card's words. */
export const CARD_TEXT: Record<CardKind, { text: string; button: string }> = {
  'signed-out': { text: "You're signed out of the office. Sign in again to come back.", button: 'Sign in again' },
  'no-access': { text: 'Your access to the office has changed. Open it again to carry on.', button: 'Open again' },
};

export const WARN_BEFORE_MS = 10 * 60_000;
export const WARN_LOOK_MS = 30_000;
/** A new end within this of the one already warned about is the same sign-in end (the answer took a moment to arrive). */
const SAME_END_MS = 60_000;

/** The notice's text for `leftMs` of sign-in left; the real number of minutes (rounded up, 1 to 10). */
export function warningText(leftMs: number): string {
  const minutes = Math.min(10, Math.max(1, Math.ceil(leftMs / 60_000)));
  const unit = minutes === 1 ? '1 minute' : `${minutes} minutes`;
  return `Your sign-in ends in ${unit}. You'll be asked to sign in again, and a call you're in will end.`;
}

/**
 * The end of the sign-in as a time on this machine's clock (set from a duration at every connect), and the one warning per end.
 * Nothing is compared with another machine's clock.
 */
export class EndWarning {
  private endsAt: number | null = null;
  private warned: number | null = null;

  /** `endsInMs` as the server said it just now; undefined = no end known, so no warning. */
  set(endsInMs: number | undefined, now: number): void {
    this.endsAt = endsInMs === undefined ? null : now + endsInMs;
  }

  /** The text to show now, once per end; null when it is not time, or was shown, or the end has already passed. */
  due(now: number): string | null {
    if (this.endsAt === null) return null;
    const left = this.endsAt - now;
    if (left <= 0 || left > WARN_BEFORE_MS) return null;
    if (this.warned !== null && Math.abs(this.warned - this.endsAt) < SAME_END_MS) return null;
    this.warned = this.endsAt;
    return warningText(left);
  }
}

/** The pause before asking again at page start: the same steps as the socket's retry (half to all of 0.5 s doubling to 10 s). */
export function retryDelay(step: number, random: () => number): { wait: number; next: number } {
  return { wait: step * (0.5 + 0.5 * random()), next: Math.min(step * 2, 10_000) };
}
