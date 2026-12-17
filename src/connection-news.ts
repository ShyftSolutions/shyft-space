// What the page says about the connection going and coming: one notice and one chat line when it is lost (however many retries
// fail), "Back online" when it returns, and nothing on a first visit. main.ts cannot be unit tested, so this state lives here.

/** The notice key: a loss shows "Reconnecting…" under it, the return replaces it. */
export const CONN_KEY = 'conn';

export interface ConnectionNewsDeps {
  /** Shows a notice (replaces one with the same key). */
  notice: (text: string, opts: { key: string; ttlMs: number }) => void;
  dropNotice: (key: string) => void;
  /** Writes one chat line and hands back something that takes it away again. */
  line: (text: string) => { remove: () => void };
}

export class ConnectionNews {
  /** Set once the first connection opens, so a first visit shows no connection news. */
  private hadBeenOnline = false;
  /** True from the loss until the connection is back (failed retries report the loss again). */
  private lost = false;
  /** The "Connection lost" line while the loss is open. */
  private lostLine: { remove: () => void } | null = null;

  constructor(private readonly deps: ConnectionNewsDeps) {}

  /** The connection is up. Returns true when it was a return after a loss (the caller may need to know). */
  up(): boolean {
    const returned = this.lost;
    if (returned) {
      this.lost = false;
      this.lostLine = null; // the earlier line stays in the chat after a return
      this.deps.dropNotice(CONN_KEY);
      this.deps.notice('Back online', { key: CONN_KEY, ttlMs: 3000 });
      this.deps.line('Back online');
    }
    this.hadBeenOnline = true;
    return returned;
  }

  /** The connection is down (also reported again by each failed retry). */
  down(): void {
    if (!this.hadBeenOnline || this.lost) return;
    this.lost = true;
    this.deps.notice('Connection lost. Reconnecting…', { key: CONN_KEY, ttlMs: 24 * 3600 * 1000 });
    this.lostLine = this.deps.line('Connection lost');
  }

  /** The sign-in ended (the card is about to show): nothing is reconnecting any more, so the notice and a still-open loss's line go. */
  signInEnded(): void {
    this.deps.dropNotice(CONN_KEY);
    if (this.lost) {
      this.lostLine?.remove();
      this.lostLine = null;
    }
  }
}
