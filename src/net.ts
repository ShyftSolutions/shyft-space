import type { ClientMsg, ServerMsg } from '../shared/protocol';

/** WebSocket client that reconnects with backoff and re-joins automatically. */
export class Net {
  onMessage: (msg: ServerMsg) => void = () => {};
  onStatus: (online: boolean) => void = () => {};
  private ws: WebSocket | null = null;
  private join: ClientMsg | null = null;
  private retryMs = 500;
  private handlerFailures = 0;
  private readonly random: () => number;

  constructor(opts: { random?: () => number } = {}) {
    this.random = opts.random ?? Math.random;
  }

  /** How many message handler calls have thrown (the socket keeps going). */
  get handlerErrors(): number {
    return this.handlerFailures;
  }

  connect(join: ClientMsg) {
    this.join = join;
    this.open();
  }

  send(msg: ClientMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private open() {
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      this.retryMs = 500;
      ws.send(JSON.stringify(this.join));
      this.onStatus(true);
    };
    ws.onmessage = (e) => {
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
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.onStatus(false);
      // wait a random part (half to all) of the step so many clients don't reconnect together
      setTimeout(() => this.open(), this.retryMs * (0.5 + 0.5 * this.random()));
      this.retryMs = Math.min(this.retryMs * 2, 10000);
    };
  }
}
