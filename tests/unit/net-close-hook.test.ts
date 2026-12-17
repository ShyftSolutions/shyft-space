// The one optional hook of Net (behind a company portal): asked after every lost connection. Unset, nothing changes (net.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Net, type CloseVerdict } from '../../src/net';
import type { ClientMsg } from '../../shared/protocol';

class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e?: { code: number }) => void) | null = null;
  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }
  send() {}
  close() {}
  open() {
    this.readyState = 1;
    this.onopen!();
  }
  closeWith(code: number) {
    this.readyState = 3;
    this.onclose!({ code });
  }
}

const JOIN = { t: 'join' } as unknown as ClientMsg;
const count = () => FakeWebSocket.instances.length;
const last = () => FakeWebSocket.instances[FakeWebSocket.instances.length - 1]!;
const random = () => 1; // the full step

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.stubGlobal('location', { protocol: 'http:', host: 'x.test' });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A hook whose answer the test gives later. */
function pending() {
  const calls: { code: number; opened: boolean }[] = [];
  let settle!: (v: CloseVerdict) => void;
  let fail!: (e: unknown) => void;
  const hook = (f: { code: number; opened: boolean }) => {
    calls.push(f);
    return new Promise<CloseVerdict>((res, rej) => {
      settle = res;
      fail = rej;
    });
  };
  return { hook, calls, settle: (v: CloseVerdict) => settle(v), fail: (e: unknown) => fail(e) };
}

describe('the close hook', () => {
  it('is told the code and whether the socket had opened', () => {
    const net = new Net({ random });
    const seen: { code: number; opened: boolean }[] = [];
    net.onClose = (f) => (seen.push(f), 'retry');
    net.connect(JOIN);
    last().closeWith(1006); // never opened
    vi.advanceTimersByTime(500);
    last().open();
    last().closeWith(4401); // opened, then refused
    expect(seen).toEqual([{ code: 1006, opened: false }, { code: 4401, opened: true }]);
  });

  it('is told code 0 when the page dropped the connection itself', () => {
    const net = new Net({ random });
    const seen: { code: number; opened: boolean }[] = [];
    net.onClose = (f) => (seen.push(f), 'retry');
    net.connect(JOIN);
    last().open();
    net.drop();
    expect(seen).toEqual([{ code: 0, opened: true }]);
  });

  it('is asked once per lost connection, also when a late close event comes after drop()', () => {
    const net = new Net({ random });
    const hook = vi.fn<() => CloseVerdict>(() => 'retry');
    net.onClose = hook;
    net.connect(JOIN);
    const ws = last();
    ws.open();
    net.drop();
    ws.closeWith(1006);
    expect(hook).toHaveBeenCalledTimes(1);
  });

  it("'retry' keeps today's timing: the same wait, the same doubling", () => {
    const net = new Net({ random });
    net.onClose = () => 'retry';
    net.connect(JOIN);
    last().closeWith(1006);
    vi.advanceTimersByTime(499);
    expect(count()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(count()).toBe(2);
    last().closeWith(1006);
    vi.advanceTimersByTime(999);
    expect(count()).toBe(2);
    vi.advanceTimersByTime(1);
    expect(count()).toBe(3);
  });

  it('opens no socket while an answer is awaited: not by time, not by checkNow, not by drop', () => {
    const p = pending();
    const net = new Net({ random });
    net.onClose = p.hook;
    net.connect(JOIN);
    last().open();
    last().closeWith(4401);
    expect(p.calls).toHaveLength(1);
    vi.advanceTimersByTime(60_000);
    net.checkNow();
    net.drop();
    vi.advanceTimersByTime(60_000);
    expect(count()).toBe(1);
  });

  it("after 'retry' from a promise it goes on with the backoff as today", async () => {
    const p = pending();
    const net = new Net({ random });
    net.onClose = p.hook;
    net.connect(JOIN);
    last().open();
    last().closeWith(4401);
    p.settle('retry');
    await vi.advanceTimersByTimeAsync(499);
    expect(count()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(count()).toBe(2);
    expect(net.stopped).toBe(false);
  });

  it("after 'stop' from a promise no socket opens again: no timer, no checkNow, no drop, no connect", async () => {
    const p = pending();
    const net = new Net({ random });
    net.onClose = p.hook;
    net.connect(JOIN);
    last().open();
    last().closeWith(4401);
    p.settle('stop');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    net.checkNow();
    net.drop();
    net.connect(JOIN);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(count()).toBe(1);
    expect(net.stopped).toBe(true);
  });

  it("after a quick 'stop' no socket opens again either", () => {
    const net = new Net({ random });
    net.onClose = () => 'stop';
    net.connect(JOIN);
    last().closeWith(1006);
    vi.advanceTimersByTime(60_000);
    net.checkNow();
    vi.advanceTimersByTime(60_000);
    expect(count()).toBe(1);
  });

  it("a timer that was already waiting when 'stop' is decided does not open a socket", async () => {
    // checkNow() at a socket that is closing makes its own timer; a stop decided later must still win.
    const p = pending();
    const net = new Net({ random });
    net.onClose = p.hook;
    net.connect(JOIN);
    const ws = last();
    ws.open();
    ws.readyState = 2; // closing, its close event not here yet
    net.checkNow(); // lost(ws) asks the hook; nothing opens meanwhile
    expect(count()).toBe(1);
    p.settle('stop');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(count()).toBe(1);
  });

  it('a hook that fails or throws counts as retry, and the page goes on', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const net = new Net({ random });
    net.onClose = () => {
      throw new Error('boom');
    };
    net.connect(JOIN);
    last().closeWith(1006);
    vi.advanceTimersByTime(500);
    expect(count()).toBe(2);

    const p = pending();
    net.onClose = p.hook;
    last().closeWith(1006);
    p.fail(new Error('network'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(count()).toBe(3);
    expect(err).toHaveBeenCalledTimes(2);
  });

  it('still tells the page the connection is lost at once, before the answer', () => {
    const p = pending();
    const net = new Net({ random });
    const status: boolean[] = [];
    net.onStatus = (o) => status.push(o);
    net.onClose = p.hook;
    net.connect(JOIN);
    last().open();
    last().closeWith(4401);
    expect(status).toEqual([true, false]);
  });
});
