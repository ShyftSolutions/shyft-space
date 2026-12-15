// The page's side of the portal sign-in, with a fake socket and a fake answer to /api/me: what is asked, when the card shows,
// that nothing connects after it, and when the notice before the end shows.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyOfficeTag } from '../../src/base';
import { Net } from '../../src/net';
import { PortalSession, askMe, openPortalSession, type PortalDeps } from '../../src/portal-client';
import type { CardKind, Probe } from '../../src/portal-session';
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
const MIN = 60_000;
const IN = (endsInMs?: number): Probe => ({ kind: 'in', me: { memberId: 'm-1', name: 'Alex', ...(endsInMs !== undefined ? { endsInMs } : {}) } });

let visibility: (() => void)[] = [];
let visibilityState = 'visible';

beforeEach(() => {
  FakeWebSocket.instances = [];
  visibility = [];
  visibilityState = 'visible';
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.stubGlobal('location', { protocol: 'http:', host: 'x.test' });
  vi.stubGlobal('document', {
    addEventListener: (type: string, fn: () => void) => type === 'visibilitychange' && visibility.push(fn),
    get visibilityState() {
      return visibilityState;
    },
    getElementById: () => null,
    querySelector: () => null,
    createElement: () => ({ setAttribute() {}, remove() {} }),
  });
});
afterEach(() => {
  applyOfficeTag({ base: '', portal: false });
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A session whose answers to /api/me come from `answers` in turn (the last one repeats). */
function session(answers: Probe[]) {
  const asked: number[] = [];
  const cards: { kind: CardKind; before: (() => void) | undefined }[] = [];
  const notices: string[] = [];
  let i = 0;
  const deps: PortalDeps = {
    notice: (text) => void notices.push(text),
    card: (kind, before) => void cards.push({ kind, before }),
    ask: async () => {
      asked.push(Date.now());
      return answers[Math.min(i++, answers.length - 1)]!;
    },
  };
  return { s: new PortalSession(deps), asked, cards, notices };
}

function netWith(s: PortalSession, beforeCard = () => {}) {
  const net = new Net({ random: () => 1 });
  net.onStatus = () => {};
  s.attach(net, beforeCard);
  net.connect(JOIN);
  return net;
}

describe('without a portal', () => {
  it('opens no session, so nothing asks /api/me', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const deps: PortalDeps = { notice: () => {}, card: () => {} };
    expect(openPortalSession(deps, false)).toBeNull();
    expect(openPortalSession(deps)).toBeNull(); // the tag is empty in a unit test
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('opens one when the tag says portal', () => {
    applyOfficeTag({ base: '/apps/office', portal: true });
    expect(openPortalSession({ notice: () => {}, card: () => {} })).toBeInstanceOf(PortalSession);
  });
});

describe('asking /api/me', () => {
  const answer = (status: number, body: unknown, type = 'basic') => vi.fn(async () => ({ status, type, json: async () => body }) as unknown as Response);

  it('asks the prefixed address without following redirects or caching', async () => {
    applyOfficeTag({ base: '/apps/office', portal: true });
    const f = answer(200, { how: 'portal', signedIn: true, memberId: 'm', name: 'n' });
    vi.stubGlobal('fetch', f);
    expect((await askMe()).kind).toBe('in');
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/apps/office/api/me');
    expect(init).toMatchObject({ redirect: 'manual', cache: 'no-store' });
  });

  it('reads each kind of answer', async () => {
    vi.stubGlobal('fetch', answer(401, {}));
    expect((await askMe()).kind).toBe('out');
    vi.stubGlobal('fetch', answer(0, undefined, 'opaqueredirect'));
    expect((await askMe()).kind).toBe('out');
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200, type: 'basic', json: async () => { throw new Error('<html>'); } }) as unknown as Response));
    expect((await askMe()).kind).toBe('out'); // a 200 that is a page
    vi.stubGlobal('fetch', answer(403, {}));
    expect((await askMe()).kind).toBe('no-access');
    vi.stubGlobal('fetch', answer(503, {}));
    expect((await askMe()).kind).toBe('unknown');
  });

  it('is unknown when the network fails, and when no answer comes for 10 s', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }));
    expect((await askMe()).kind).toBe('unknown');
    vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => new Promise((_res, rej) => init.signal!.addEventListener('abort', () => rej(new DOMException('x', 'AbortError'))))));
    const p = askMe();
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await p).kind).toBe('unknown');
  });
});

describe('after a close', () => {
  it('asks first after 4401, and shows the card and stops when signed out', async () => {
    const { s, asked, cards } = session([{ kind: 'out' }]);
    const before = vi.fn();
    const net = netWith(s, before);
    last().open();
    last().closeWith(4401);
    await vi.advanceTimersByTimeAsync(0);
    expect(asked).toHaveLength(2); // once at the connect, once for the close
    expect(cards).toEqual([{ kind: 'signed-out', before }]);
    // after the card nothing connects: not by time, checkNow, drop, nor the tab waking
    await vi.advanceTimersByTimeAsync(10 * MIN);
    net.checkNow();
    net.drop();
    visibility.forEach((f) => f());
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(count()).toBe(1);
    expect(cards).toHaveLength(1);
  });

  it('shows the access card after 4403 when the answer is no access', async () => {
    const { s, cards } = session([IN(), { kind: 'no-access' }]);
    netWith(s);
    last().open();
    last().closeWith(4403);
    await vi.advanceTimersByTimeAsync(0);
    expect(cards.map((c) => c.kind)).toEqual(['no-access']);
  });

  it('asks first after a socket that never opened, and shows the card when signed out', async () => {
    const { s, cards } = session([{ kind: 'out' }]);
    const net = netWith(s);
    last().closeWith(1006);
    await vi.advanceTimersByTimeAsync(0);
    expect(cards.map((c) => c.kind)).toEqual(['signed-out']);
    await vi.advanceTimersByTimeAsync(10 * MIN);
    net.checkNow();
    expect(count()).toBe(1);
  });

  it('holds back every new socket while it asks', async () => {
    let release!: (p: Probe) => void;
    const cards: CardKind[] = [];
    const s = new PortalSession({
      notice: () => {},
      card: (k) => void cards.push(k),
      ask: () => new Promise<Probe>((res) => (release = res)),
    });
    const net = new Net({ random: () => 1 });
    net.onStatus = () => {};
    s.attach(net, () => {});
    net.connect(JOIN);
    last().open();
    last().closeWith(4401);
    await vi.advanceTimersByTimeAsync(60_000);
    net.checkNow();
    net.drop();
    expect(count()).toBe(1);
    release({ kind: 'out' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(count()).toBe(1);
    expect(cards).toEqual(['signed-out']);
  });

  it('reconnects when the answer is signed in, but shows the card at a second 4401 within 60 s', async () => {
    const { s, cards } = session([IN()]);
    netWith(s);
    last().open();
    last().closeWith(4401);
    await vi.advanceTimersByTimeAsync(500);
    expect(count()).toBe(2);
    expect(cards).toHaveLength(0);
    last().open();
    last().closeWith(4401);
    await vi.advanceTimersByTimeAsync(0);
    expect(cards.map((c) => c.kind)).toEqual(['signed-out']);
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(count()).toBe(2);
  });

  it('retries as today when the answer is unknown', async () => {
    const { s, cards } = session([{ kind: 'unknown' }]);
    netWith(s);
    last().open();
    last().closeWith(4401);
    await vi.advanceTimersByTimeAsync(500);
    expect(count()).toBe(2);
    expect(cards).toHaveLength(0);
  });

  it('asks nothing after an ordinary close of an opened socket, and reconnects as today', async () => {
    const { s, asked } = session([IN()]);
    netWith(s);
    last().open();
    await vi.advanceTimersByTimeAsync(0);
    const before = asked.length; // the one at the connect
    for (const code of [1001, 1006, 1011, 1012]) {
      last().closeWith(code);
      await vi.advanceTimersByTimeAsync(10_000);
      last().open();
    }
    expect(asked.length).toBe(before + 4); // only the ask at each reconnect; none for the closes
    expect(count()).toBe(5);
  });
});

describe('the notice before the sign-in ends', () => {
  const FULL = "Your sign-in ends in 10 minutes. You'll be asked to sign in again, and a call you're in will end.";

  it('shows once at 10 minutes, looked at every 30 s', async () => {
    const { s, notices } = session([IN(12 * MIN)]);
    netWith(s);
    last().open();
    await vi.advanceTimersByTimeAsync(0);
    expect(notices).toEqual([]);
    await vi.advanceTimersByTimeAsync(90_000); // 10.5 minutes left: not yet
    expect(notices).toEqual([]);
    await vi.advanceTimersByTimeAsync(30_000); // 10 minutes left at the look
    expect(notices).toEqual([FULL]);
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(notices).toEqual([FULL]);
  });

  it('shows when the tab wakes, without waiting for the next look', async () => {
    const { s, notices } = session([IN(12 * MIN)]);
    netWith(s);
    last().open();
    await vi.advanceTimersByTimeAsync(0);
    vi.setSystemTime(Date.now() + 5 * MIN); // the machine slept: 7 minutes left
    visibility.forEach((f) => f());
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain('ends in 7 minutes.');
  });

  it('says the real minutes when less than 10 are left at the start', async () => {
    const { s, notices } = session([IN(3 * MIN)]);
    netWith(s);
    last().open();
    await vi.advanceTimersByTimeAsync(0);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain('ends in 3 minutes.');
  });

  it('shows nothing without an end', async () => {
    const { s, notices } = session([IN()]);
    netWith(s);
    last().open();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(60 * MIN);
    expect(notices).toEqual([]);
  });

  it('is told the end again at every connect, and does not repeat for the same end', async () => {
    const { s, notices } = session([IN(9 * MIN), IN(9 * MIN - 20_000), IN(9 * MIN - 61_000)]);
    netWith(s);
    last().open();
    await vi.advanceTimersByTimeAsync(0);
    expect(notices).toHaveLength(1);
    last().closeWith(1012);
    await vi.advanceTimersByTimeAsync(20_000);
    last().open();
    await vi.advanceTimersByTimeAsync(0);
    expect(notices).toHaveLength(1);
  });

  it('stops looking once the card shows', async () => {
    const { s, notices, cards } = session([IN(20 * MIN), { kind: 'out' }]);
    netWith(s);
    last().open();
    await vi.advanceTimersByTimeAsync(0);
    last().closeWith(4401);
    await vi.advanceTimersByTimeAsync(0);
    expect(cards).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(30 * MIN);
    expect(notices).toEqual([]);
  });
});

describe('page start', () => {
  it('keeps Enter from loading the page again until the join card is ready', async () => {
    const form: { onsubmit: ((e: { preventDefault(): void }) => void) | null } = { onsubmit: null };
    vi.spyOn(document, 'getElementById').mockImplementation((id) => (id === 'joinForm' ? (form as unknown as HTMLElement) : null));
    const { s } = session([IN()]);
    const started = s.start();
    const preventDefault = vi.fn();
    form.onsubmit!({ preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    await started;
    form.onsubmit!({ preventDefault }); // the card still loads its pictures: it puts its own handler in when it is done
    expect(preventDefault).toHaveBeenCalledTimes(2);
  });

  it('resolves with the person once signed in', async () => {
    const { s } = session([IN(MIN)]);
    await expect(s.start()).resolves.toEqual({ memberId: 'm-1', name: 'Alex', endsInMs: MIN });
  });

  it('shows the card and never resolves when signed out or without access', async () => {
    for (const [probe, kind] of [[{ kind: 'out' }, 'signed-out'], [{ kind: 'no-access' }, 'no-access']] as const) {
      const { s, cards, asked } = session([probe]);
      let done = false;
      void s.start().then(() => (done = true));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(done).toBe(false);
      expect(cards.map((c) => c.kind)).toEqual([kind]);
      expect(asked).toHaveLength(1); // and no more asking
    }
  });

  it('tries again with the same backoff when it cannot tell, then goes on', async () => {
    const { s, asked } = session([{ kind: 'unknown' }, { kind: 'unknown' }, IN()]);
    const p = s.start(() => 1);
    await vi.advanceTimersByTimeAsync(0);
    expect(asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(499);
    expect(asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(asked).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(999);
    expect(asked).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    await expect(p).resolves.toMatchObject({ memberId: 'm-1' });
    expect(asked).toHaveLength(3);
  });
});
