import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Net } from '../../src/net';
import type { ClientMsg, ServerMsg } from '../../shared/protocol';

class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }
  send(data: string) {
    this.sent.push(data);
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
