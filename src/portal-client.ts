// The page's side of signing in through a company portal: asking /api/me, what happens when the connection closes, the card, and
// the warning before the sign-in ends. Only used when the page says it runs behind a portal (src/base.ts); the decisions are in
// portal-session.ts. Nothing here runs, or asks the server anything, without a portal. What it shows (a notice, the card) comes in
// through `PortalDeps`, so this file needs no page of its own.
import { at, portal } from './base';
import type { CloseVerdict, Net } from './net';
import {
  AuthCloses, EndWarning, WARN_LOOK_MS, needsProbe, readProbe, retryDelay, type CardKind, type Me, type Probe,
} from './portal-session';

/** A question that is not answered for this long counts as unknown, so a stuck request never holds the connection back. */
const ASK_TIMEOUT_MS = 10_000;

/** Asks the office who this is. `redirect: 'manual'` shows a sign-in page the portal sends us to as a redirect, not as a page. */
export async function askMe(): Promise<Probe> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ASK_TIMEOUT_MS);
  try {
    const res = await fetch(at('/api/me'), { redirect: 'manual', cache: 'no-store', signal: stop.signal });
    let body: unknown;
    if (res.status === 200) {
      try {
        body = await res.json();
      } catch {
        body = undefined; // not the office's answer: a sign-in page
      }
    }
    return readProbe(res.status, res.type, body);
  } catch {
    return { kind: 'unknown' }; // no network, or the portal is restarting
  } finally {
    clearTimeout(timer);
  }
}

/** What the page shows; the answer to a question may be replaced in tests. */
export interface PortalDeps {
  notice(text: string, opts: { key: string; ttlMs: number }): void;
  /** Shows the card for good; `beforeShow` runs first (devices off, held keys let go). */
  card(kind: CardKind, beforeShow?: () => void): void;
  ask?: () => Promise<Probe>;
  now?: () => number;
}

/** A plain line on the join card while the office cannot be reached; null takes it away. */
function setJoinLine(text: string | null): void {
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

/** One visit behind a portal: the end of the sign-in is kept here, from page start on. */
export class PortalSession {
  private readonly warning = new EndWarning();
  private readonly ask: () => Promise<Probe>;
  private readonly now: () => number;

  constructor(private readonly deps: PortalDeps) {
    this.ask = deps.ask ?? askMe;
    this.now = deps.now ?? Date.now;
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
        setJoinLine(null);
        this.warning.set(probe.me.endsInMs, this.now());
        return probe.me;
      }
      if (probe.kind === 'out' || probe.kind === 'no-access') {
        setJoinLine(null);
        this.deps.card(probe.kind === 'out' ? 'signed-out' : 'no-access');
        return new Promise<Me>(() => {}); // the page stops here
      }
      setJoinLine('Connecting…');
      const d = retryDelay(step, random);
      step = d.next;
      await new Promise((resolve) => setTimeout(resolve, d.wait));
    }
  }

  /**
   * Once the page is in the office: what to do after a close (ask first when it may be the sign-in), the card when it is over, the
   * time left refreshed at every connect and looked at every 30 s and when the tab is shown. Call after `net.onStatus` is set.
   * `beforeCard` switches the camera, the microphone and the share off.
   */
  attach(net: Net, beforeCard: () => void): void {
    const closes = new AuthCloses();
    let timer: ReturnType<typeof setInterval> | undefined;
    let over = false;

    const warnIfDue = () => {
      if (over) return;
      const text = this.warning.due(this.now());
      if (text) this.deps.notice(text, { key: 'sign-in-ends', ttlMs: 30_000 });
    };

    net.onClose = (facts): CloseVerdict | Promise<CloseVerdict> => {
      if (!needsProbe(facts)) return 'retry';
      return this.ask().then((probe): CloseVerdict => {
        if (probe.kind === 'in') this.warning.set(probe.me.endsInMs, this.now());
        const next = closes.next(facts, probe, this.now());
        if (next === 'retry') return 'retry';
        over = true;
        clearInterval(timer);
        this.deps.card(next, beforeCard);
        return 'stop';
      });
    };
    const status = net.onStatus;
    net.onStatus = (online) => {
      status(online);
      if (!online || over) return;
      void this.ask().then((probe) => {
        if (probe.kind !== 'in') return;
        this.warning.set(probe.me.endsInMs, this.now());
        warnIfDue();
      });
    };
    timer = setInterval(warnIfDue, WARN_LOOK_MS);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') warnIfDue();
    });
    warnIfDue();
  }
}

/** The visit's portal session, or null when the page does not run behind a portal: then nothing here asks the server anything. */
export function openPortalSession(deps: PortalDeps, behindPortal: boolean = portal): PortalSession | null {
  return behindPortal ? new PortalSession(deps) : null;
}
