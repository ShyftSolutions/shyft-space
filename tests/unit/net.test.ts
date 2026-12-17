import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Net } from '../../src/net';
import type { ClientMsg, ServerMsg } from '../../shared/protocol';

class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }
  closeCalls = 0;
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.closeCalls++;
  }
}

const JOIN = { t: 'join' } as unknown as ClientMsg; // the join payload is opaque to Net
const last = () => FakeWebSocket.instances[FakeWebSocket.instances.length - 1]!;
const msg = (t: string) => ({ data: JSON.stringify({ t }) });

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

describe('Net message handling', () => {
  it('ignores a malformed frame without logging', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const net = new Net();
    const got: ServerMsg[] = [];
    net.onMessage = (m) => got.push(m);
    net.connect(JOIN);
    last().onmessage!({ data: '{not json' });
    expect(got).toHaveLength(0);
    expect(err).not.toHaveBeenCalled();
    expect(net.handlerErrors).toBe(0);
  });

  it('logs a handler failure once, counts it, and still delivers the next message', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const net = new Net();
    const got: string[] = [];
    let first = true;
    net.onMessage = (m) => {
      if (first) {
        first = false;
        throw new Error('boom');
      }
      got.push(m.t);
    };
    net.connect(JOIN);
    last().onmessage!(msg('welcome'));
    expect(err).toHaveBeenCalledTimes(1);
    expect(err.mock.calls[0]![0]).toBe('net: handler failed for');
    expect(err.mock.calls[0]![1]).toBe('welcome');
    expect(net.handlerErrors).toBe(1);
    last().onmessage!(msg('left'));
    expect(got).toEqual(['left']);
    expect(net.handlerErrors).toBe(1);
  });
});

describe('Net reconnect backoff', () => {
  const delays = (net: Net, n: number) => {
    const out: number[] = [];
    net.connect(JOIN);
    for (let i = 0; i < n; i++) {
      const count = FakeWebSocket.instances.length;
      last().onclose!();
      let waited = 0;
      while (FakeWebSocket.instances.length === count && waited < 20000) {
        vi.advanceTimersByTime(1);
        waited++;
      }
      out.push(waited);
    }
    return out;
  };

  it('waits half of each step with the lowest random value', () => {
    const net = new Net({ random: () => 0 });
    expect(delays(net, 7)).toEqual([250, 500, 1000, 2000, 4000, 5000, 5000]);
  });

  it('waits the whole step with the highest random value, capped at 10 s', () => {
    const net = new Net({ random: () => 1 });
    expect(delays(net, 7)).toEqual([500, 1000, 2000, 4000, 8000, 10000, 10000]);
  });

  it('resets the step when a connection opens', () => {
    const net = new Net({ random: () => 1 });
    expect(delays(net, 3)).toEqual([500, 1000, 2000]);
    last().onopen!();
    const count = FakeWebSocket.instances.length;
    last().onclose!();
    vi.advanceTimersByTime(499);
    expect(FakeWebSocket.instances.length).toBe(count);
    vi.advanceTimersByTime(1);
    expect(FakeWebSocket.instances.length).toBe(count + 1);
  });

  it('defaults to Math.random and keeps new Net() valid', () => {
    const rnd = vi.spyOn(Math, 'random').mockReturnValue(0);
    const net = new Net();
    net.connect(JOIN);
    last().onclose!();
    expect(rnd).toHaveBeenCalled();
  });
});

describe('Net.drop and Net.checkNow', () => {
  const connected = (net: Net) => {
    const status: boolean[] = [];
    net.onStatus = (v) => status.push(v);
    net.connect(JOIN);
    last().readyState = FakeWebSocket.OPEN;
    last().onopen!();
    status.length = 0;
    return status;
  };

  it('drop closes the socket and acts like a lost connection: status false once, retry scheduled', () => {
    const net = new Net({ random: () => 1 });
    const status = connected(net);
    const first = last();
    net.drop();
    expect(first.closeCalls).toBe(1);
    expect(status).toEqual([false]);
    first.onclose!(); // the real close event arrives later and must not repeat the news
    expect(status).toEqual([false]);
    const count = FakeWebSocket.instances.length;
    vi.advanceTimersByTime(500);
    expect(FakeWebSocket.instances.length).toBe(count + 1);
  });

  it('after drop, a message on the old socket does not reach onMessage', () => {
    const net = new Net({ random: () => 1 });
    const got: ServerMsg[] = [];
    net.onMessage = (m) => got.push(m);
    connected(net);
    const first = last();
    net.drop();
    first.onmessage!(msg('late'));
    expect(got).toHaveLength(0);
  });

  it('after drop, a late onopen on the old socket sends nothing and does not report online', () => {
    const net = new Net({ random: () => 1 });
    const status = connected(net);
    const first = last();
    net.drop();
    status.length = 0;
    const sentBefore = first.sent.length;
    first.onopen!();
    expect(first.sent.length).toBe(sentBefore);
    expect(status).toEqual([]);
  });

  it('drop with no socket does nothing', () => {
    const net = new Net();
    const status: boolean[] = [];
    net.onStatus = (v) => status.push(v);
    net.drop();
    expect(status).toEqual([]);
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it('checkNow does not open a second socket while one is open or connecting', () => {
    const net = new Net();
    net.connect(JOIN);
    net.checkNow(); // connecting
    expect(FakeWebSocket.instances).toHaveLength(1);
    last().readyState = FakeWebSocket.OPEN;
    last().onopen!();
    net.checkNow();
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('checkNow before connect does nothing', () => {
    const net = new Net();
    net.checkNow();
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it('checkNow while waiting to retry opens at once, cancels the pending retry and resets the step', () => {
    const net = new Net({ random: () => 1 });
    net.connect(JOIN);
    for (let i = 0; i < 3; i++) {
      last().onclose!();
      vi.advanceTimersByTime(10000);
    }
    last().onclose!(); // waiting for a long retry now
    const count = FakeWebSocket.instances.length;
    net.checkNow();
    expect(FakeWebSocket.instances.length).toBe(count + 1);
    vi.advanceTimersByTime(20000); // the cancelled retry must not open another socket
    expect(FakeWebSocket.instances.length).toBe(count + 1);
    last().onclose!(); // the step starts again from 500 ms
    vi.advanceTimersByTime(499);
    expect(FakeWebSocket.instances.length).toBe(count + 1);
    vi.advanceTimersByTime(1);
    expect(FakeWebSocket.instances.length).toBe(count + 2);
  });

  it('checkNow after drop connects without waiting for the backoff', () => {
    const net = new Net({ random: () => 1 });
    const status = connected(net);
    net.drop();
    net.checkNow();
    expect(FakeWebSocket.instances).toHaveLength(2);
    last().readyState = FakeWebSocket.OPEN;
    last().onopen!();
    expect(status).toEqual([false, true]);
  });
});

describe('Net join: the page key and the try number', () => {
  const PAGE_JOIN = { t: 'join', name: 'Ada', page: '3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f' } as unknown as ClientMsg;
  const joinOf = (ws: FakeWebSocket) => JSON.parse(ws.sent[0]!) as { t: string; page?: string; pageTry?: number; name?: string };
  const openAndLose = (net: Net, rounds: number) => {
    for (let i = 0; i < rounds; i++) {
      last().readyState = FakeWebSocket.OPEN;
      last().onopen!();
      const count = FakeWebSocket.instances.length;
      last().onclose!();
      vi.advanceTimersByTime(10_000);
      expect(FakeWebSocket.instances.length).toBe(count + 1);
    }
    last().readyState = FakeWebSocket.OPEN;
    last().onopen!();
    void net;
  };

  it('two reconnects send the same key and rising numbers', () => {
    const net = new Net({ random: () => 1 });
    net.connect(PAGE_JOIN);
    openAndLose(net, 2);
    const joins = FakeWebSocket.instances.map(joinOf);
    expect(joins).toHaveLength(3);
    expect(new Set(joins.map((j) => j.page))).toEqual(new Set([(PAGE_JOIN as { page: string }).page]));
    expect(joins.map((j) => j.pageTry)).toEqual([1, 2, 3]);
    expect(joins.every((j) => j.name === 'Ada')).toBe(true);
  });

  it('counts every socket it opens, also ones that never reached open, and a checkNow after drop', () => {
    const net = new Net({ random: () => 1 });
    net.connect(PAGE_JOIN);
    const first = last();
    net.drop(); // given up before it opened
    first.onopen!(); // sends nothing
    expect(first.sent).toHaveLength(0);
    net.checkNow(); // socket 2
    net.drop();
    net.checkNow(); // socket 3
    last().readyState = FakeWebSocket.OPEN;
    last().onopen!();
    expect(FakeWebSocket.instances).toHaveLength(3);
    expect(joinOf(last()).pageTry).toBe(3);
  });

  it('takes no number for a socket held back while the close hook decides', async () => {
    let settle!: (v: 'retry') => void;
    const net = new Net({ random: () => 1 });
    net.onClose = () => new Promise((resolve) => (settle = resolve));
    net.connect(PAGE_JOIN);
    last().readyState = FakeWebSocket.OPEN;
    last().onopen!();
    last().onclose!();
    vi.advanceTimersByTime(60_000);
    net.checkNow(); // held back
    net.connect(PAGE_JOIN); // held back too
    expect(FakeWebSocket.instances).toHaveLength(1);
    settle('retry');
    await vi.advanceTimersByTimeAsync(500);
    expect(FakeWebSocket.instances).toHaveLength(2);
    last().readyState = FakeWebSocket.OPEN;
    last().onopen!();
    const page = (PAGE_JOIN as { page: string }).page;
    expect(FakeWebSocket.instances.map(joinOf)).toMatchObject([{ page, pageTry: 1 }, { page, pageTry: 2 }]);
  });

  it('does not change the join it was given, and leaves other messages alone', () => {
    const net = new Net();
    net.connect(PAGE_JOIN);
    last().readyState = FakeWebSocket.OPEN;
    last().onopen!();
    expect('pageTry' in (PAGE_JOIN as object)).toBe(false);
    net.send({ t: 'chat', text: 'hi' });
    expect(JSON.parse(last().sent[1]!)).toEqual({ t: 'chat', text: 'hi' });
  });
});
