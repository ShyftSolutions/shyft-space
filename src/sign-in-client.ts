// The page's side of signing in, for both ways (a company portal, a provider): asking /api/me, what happens when the connection
// closes, the card, the sign-out, and the warning before a sign-in ends. What differs between the ways is a `Way`: how an answer is
// read, which card is shown, the waiting line and what to do when another account turns up. Nothing here runs, or asks the server
// anything, until a way opens a session (portal-client.ts, oidc-client.ts). What it shows comes in through `SignInDeps`.
import { at } from './base';
import type { CloseVerdict, Net } from './net';
import {
  AuthCloses, EndWarning, WARN_LOOK_MS, needsProbe, retryDelay, type CardKind, type Me, type Probe,
} from './portal-session';

/** A question that is not answered for this long counts as unknown, so a stuck request never holds the connection back. */
const ASK_TIMEOUT_MS = 10_000;
/** A sign-out that is not answered for this long has failed. */
const SIGN_OUT_TIMEOUT_MS = 10_000;

/** Where the two ways differ. `C` is what the page's card is made from. */
export interface Way<C> {
  /** Whether the body of an answer with this status is read as JSON. */
  hasBody(status: number): boolean;
  /** Reads an answer to /api/me. `body` is the parsed JSON, or undefined when there was none or it was not JSON. */
  read(status: number, type: string, body: unknown): Probe;
  /** The card for a page start that found nobody (probe `out` or `no-access`). */
  startCard(probe: Probe): C;
  /** The card for a visit that ended. */
  endCard(kind: CardKind): C;
  /** A plain line on the join card while the office cannot be reached; null takes it away. */
  waitLine(text: string | null): void;
  /**
   * Another account is signed in on this browser: the page is told once, and the visit stops. Without it nothing is checked.
   * `home` is the address of the page that asked (the office, or the reservation board page): it loads again there.
   */
  onOtherAccount?(home: string): void;
}

/** Asks the office who this is. `redirect: 'manual'` shows a sign-in page the portal sends us to as a redirect, not as a page. */
export async function askOffice(way: Pick<Way<unknown>, 'hasBody' | 'read'>): Promise<Probe> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ASK_TIMEOUT_MS);
  try {
    const res = await fetch(at('/api/me'), { redirect: 'manual', cache: 'no-store', signal: stop.signal });
    let body: unknown;
    if (way.hasBody(res.status)) {
      try {
        body = await res.json();
      } catch {
        body = undefined; // not the office's answer: a sign-in page
      }
    }
    return way.read(res.status, res.type, body);
  } catch {
    return { kind: 'unknown' }; // no network, or the office is restarting
  } finally {
    clearTimeout(timer);
  }
}

/** What the page shows; the answer to a question may be replaced in tests. */
export interface SignInDeps<C> {
  notice(text: string, opts: { key: string; ttlMs: number }): void;
  /** Shows the card for good; `beforeShow` runs first (devices off, held keys let go). */
  card(card: C, beforeShow?: () => void): void;
  ask?: () => Promise<Probe>;
  now?: () => number;
  /** The address the page loads again at when another account turns up (default the office, `/`): the board page passes its own. */
  home?: string;
  /** The page's own "Connecting…" line (default: the way's, on the join card or in a box); null takes it away. */
  waitLine?: (text: string | null) => void;
}

/** A plain line on the join card while the office cannot be reached; null takes it away. */
export function setJoinLine(text: string | null): void {
  let line = document.getElementById('joinLine');
  if (text === null) {
    line?.remove();
    return;
  }
  if (!line) {
    line = Object.assign(document.createElement('p'), { id: 'joinLine', className: 'hint' });
    line.setAttribute('role', 'status');
    document.querySelector('#joinForm h1')?.after(line);
  }
  line.textContent = text;
}

/** One visit with a sign-in: the end of the sign-in (when there is one) is kept here, from page start on. */
export class SignInSession<C> {
  private readonly warning = new EndWarning();
  private readonly ask: () => Promise<Probe>;
  private readonly now: () => number;
  /** The account that `start()` found: the only place the id is taken from. */
  private who: string | null = null;
  private net: Net | null = null;
  private beforeCard: (() => void) | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  /** The visit is over (a card is up, or another account took over): nothing asks or connects any more. */
  private over = false;
  private signing: Promise<boolean> | null = null;
  private readonly closes = new AuthCloses();
  private readonly home: string;
  private readonly waitLine: (text: string | null) => void;

  constructor(private readonly deps: SignInDeps<C>, private readonly way: Way<C>) {
    this.ask = deps.ask ?? (() => askOffice(way));
    this.now = deps.now ?? Date.now;
    this.home = deps.home ?? '/';
    this.waitLine = deps.waitLine ?? ((text) => way.waitLine(text));
  }

  /**
   * Page start, before the join card: who is signed in. Resolves with the person; a sign-in that is not there shows the card and
   * never resolves. While the office cannot be reached it says "Connecting…" and asks again with the socket's backoff.
   */
  async start(random: () => number = Math.random): Promise<Me> {
    // Until the join card is ready (it sets its own handler), Enter or its button would load the page again.
    const form = document.getElementById('joinForm') as HTMLFormElement | null;
    if (form) form.onsubmit = (e) => e.preventDefault();
    let step = 500;
    for (;;) {
      const probe = await this.ask();
      if (probe.kind === 'in') {
        this.waitLine(null);
        this.who = probe.me.memberId;
        this.warning.set(probe.me.endsInMs, this.now());
        return probe.me;
      }
      if (probe.kind === 'out' || probe.kind === 'no-access') {
        this.waitLine(null);
        this.deps.card(this.way.startCard(probe));
        return new Promise<Me>(() => {}); // the page stops here
      }
      this.waitLine('Connecting…');
      const d = retryDelay(step, random);
      step = d.next;
      await new Promise((resolve) => setTimeout(resolve, d.wait));
    }
  }

  /** Whether an answer is another account than the one `start()` found, in a way that wants to know. */
  private isOther(probe: Probe): boolean {
    return probe.kind === 'in' && this.who !== null && probe.me.memberId !== this.who && this.way.onOtherAccount !== undefined;
  }

  /** Another account: the visit is over, no socket opens again, and the page is told. */
  private otherAccount(): void {
    this.over = true;
    clearInterval(this.timer);
    this.net?.stop();
    this.way.onOtherAccount?.(this.home);
  }

  /** What to do after a close, the question included. */
  private decide(facts: { code: number; opened: boolean }): CloseVerdict | Promise<CloseVerdict> {
    if (!needsProbe(facts)) return 'retry';
    return this.ask().then((probe): CloseVerdict => {
      if (this.over) return 'stop'; // the sign-out finished while this was asked
      if (this.isOther(probe)) {
        this.otherAccount();
        return 'stop';
      }
      if (probe.kind === 'in') this.warning.set(probe.me.endsInMs, this.now());
      const next = this.closes.next(facts, probe, this.now());
      if (next === 'retry') return 'retry';
      this.over = true;
      clearInterval(this.timer);
      this.deps.card(this.way.endCard(next), this.beforeCard);
      return 'stop';
    });
  }

  /**
   * Once the page is in the office: what to do after a close (ask first when it may be the sign-in), the card when it is over, the
   * time left refreshed at every connect and looked at every 30 s and when the tab is shown. Call after `net.onStatus` is set.
   * `beforeCard` switches the camera, the microphone and the share off.
   */
  attach(net: Net, beforeCard: () => void): void {
    this.net = net;
    this.beforeCard = beforeCard;

    const warnIfDue = () => {
      if (this.over) return;
      const text = this.warning.due(this.now());
      if (text) this.deps.notice(text, { key: 'sign-in-ends', ttlMs: 30_000 });
    };

    net.onClose = (facts): CloseVerdict | Promise<CloseVerdict> => {
      if (this.over) return 'stop';
      // The server closes the sockets with 4401 before it answers the sign-out request: wait for it, do not ask /api/me.
      if (this.signing) return this.signing.then((done) => (done || this.over ? 'stop' : this.decide(facts)));
      return this.decide(facts);
    };
    const status = net.onStatus;
    net.onStatus = (online) => {
      status(online);
      if (!online || this.over) return;
      void this.ask().then((probe) => {
        if (this.over) return;
        if (this.isOther(probe)) return this.otherAccount();
        if (probe.kind !== 'in') return;
        this.warning.set(probe.me.endsInMs, this.now());
        warnIfDue();
      });
    };
    this.timer = setInterval(warnIfDue, WARN_LOOK_MS);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') warnIfDue();
    });
    warnIfDue();
  }

  /**
   * Signs out of the office. On success (the server answered with a redirect): the session is over, the socket is stopped for good,
   * the socket is dropped, then the signed-out card is shown (devices off first): the drop tells the page the connection is lost, and
   * the card must come after that so nothing of it is left behind the card. On failure a notice says so and nothing else changes.
   * A second call while one runs gets the same promise.
   */
  signOut(): Promise<boolean> {
    if (this.over) return Promise.resolve(true);
    if (this.signing) return this.signing;
    const run = this.requestSignOut().then((ok) => {
      this.signing = null;
      if (ok) {
        this.over = true;
        clearInterval(this.timer);
        this.net?.stop();
        this.net?.drop();
        this.deps.card(this.way.endCard('signed-out'), this.beforeCard);
      } else {
        this.deps.notice("Couldn't sign out. Check your connection and try again.", { key: 'sign-out-failed', ttlMs: 8_000 });
      }
      return ok;
    });
    this.signing = run;
    return run;
  }

  private async requestSignOut(): Promise<boolean> {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), SIGN_OUT_TIMEOUT_MS);
    try {
      const res = await fetch(at('/auth/sign-out'), { method: 'POST', redirect: 'manual', cache: 'no-store', signal: stop.signal });
      return res.type === 'opaqueredirect';
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}
