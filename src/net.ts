import type { ClientMsg, ServerMsg } from '../shared/protocol';
import { at } from './base';

/** What the page decided after a close: `retry` goes on with the backoff as ever, `stop` ends the connection for good. */
export type CloseVerdict = 'retry' | 'stop';

/**
 * Asked after every lost connection (`code` is 0 when the page itself dropped it). A quick answer is used at once; a promise
 * holds every new socket back until it settles. Unset, a lost connection is handled exactly as it always was.
 */
export type CloseHook = (facts: { code: number; opened: boolean }) => CloseVerdict | Promise<CloseVerdict>;

/** WebSocket client that reconnects with backoff and re-joins automatically. */
export class Net {
  onMessage: (msg: ServerMsg) => void = () => {};
  onStatus: (online: boolean) => void = () => {};
  private ws: WebSocket | null = null;
  private join: ClientMsg | null = null;
  private retryMs = 500;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private handlerFailures = 0;
  /** How many sockets this page has opened; the join of each carries its number (see `join` in shared/protocol.ts). */
  private tries = 0;
  private readonly random: () => number;
  /** Set by the page when it wants a say after a close (behind a portal). */
  onClose: CloseHook | null = null;
  private opened = false;
  /** An answer to the close hook is awaited: no socket opens meanwhile. */
  private deciding = false;
  private halted = false;

  constructor(opts: { random?: () => number } = {}) {
    this.random = opts.random ?? Math.random;
  }

  /** How many message handler calls have thrown (the socket keeps going). */
  get handlerErrors(): number {
    return this.handlerFailures;
  }

  /** The page decided to stop: no socket opens again, whoever asks. */
  get stopped(): boolean {
    return this.halted;
  }

  connect(join: ClientMsg) {
    this.join = join;
    this.open();
  }

  send(msg: ClientMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  /** Close the current socket and treat it as a lost connection now (the browser says the network is gone). */
  drop() {
    const ws = this.ws;
    if (!ws) return;
    this.lost(ws);
    ws.close();
  }

  /**
   * Reconnect now instead of waiting out the backoff (the network is back, or the page woke up).
   * Does nothing while a socket is open or connecting.
   */
  checkNow() {
    if (!this.join || this.halted || this.deciding) return;
    const ws = this.ws;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    if (ws) this.lost(ws); // closing or closed, but its close event has not arrived yet
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.retryMs = 500;
    this.open();
  }

  /** One lost connection: tell the page once and plan the next try. A late close event of the same socket is ignored. */
  private lost(ws: WebSocket, code = 0) {
    if (this.ws !== ws) return;
    this.ws = null;
    const opened = this.opened;
    this.onStatus(false);
    const hook = this.onClose;
    if (!hook) return this.retryLater();
    let verdict: CloseVerdict | Promise<CloseVerdict>;
    try {
      verdict = hook({ code, opened });
    } catch (err) {
      console.error('net: close hook failed', err);
      verdict = 'retry';
    }
    if (verdict === 'retry') return this.retryLater();
    if (verdict === 'stop') return this.halt();
    this.deciding = true; // no socket and no timer until the answer is in
    void verdict.then(
      (v) => v,
      (err): CloseVerdict => {
        console.error('net: close hook failed', err);
        return 'retry';
      },
    ).then((v) => {
      this.deciding = false;
      if (this.halted) return;
      if (v === 'stop') this.halt();
      else this.retryLater();
    });
  }

  /** The page decided to stop (a sign-out that worked): no socket opens again, and a waiting retry is cancelled. */
  stop() {
    this.halt();
  }

  private halt() {
    this.halted = true;
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private retryLater() {
    // wait a random part (half to all) of the step so many clients don't reconnect together
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.halted && !this.deciding) this.open();
    }, this.retryMs * (0.5 + 0.5 * this.random()));
    this.retryMs = Math.min(this.retryMs * 2, 10000);
  }

  private open() {
    if (this.halted || this.deciding) return;
    this.opened = false;
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${at('/ws')}`;
    const ws = new WebSocket(url);
    const attempt = ++this.tries; // taken when the socket is made, so a late join of an older socket carries the lower number
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return; // given up before it opened
      this.opened = true;
      this.retryMs = 500;
      ws.send(JSON.stringify(this.join?.t === 'join' ? { ...this.join, pageTry: attempt } : this.join));
      this.onStatus(true);
    };
    ws.onmessage = (e) => {
      if (this.ws !== ws) return; // a socket the page has given up delivers nothing more
      let msg: ServerMsg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return; // ignore malformed frames
      }
      try {
        this.onMessage(msg);
      } catch (err) {
        this.handlerFailures++;
        console.error('net: handler failed for', msg?.t, err);
      }
    };
    ws.onclose = (e) => this.lost(ws, e?.code);
  }
}
