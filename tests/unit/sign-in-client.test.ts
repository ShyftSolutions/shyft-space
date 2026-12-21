// The one session class behind both ways to sign in, with a fake socket, a fake answer to /api/me and a fake sign-out request:
// the rows of the plan's table that the page decides (6, 7, 9, 10, 12 to 15), the sign-out and its race with the server's 4401,
// and that no socket is made after a sign-out. The portal's own cases are in portal-client.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyOfficeTag } from '../../src/base';
import { Net } from '../../src/net';
import type { Probe } from '../../src/portal-session';
import { SignInSession, askOffice, type SignInDeps, type Way } from '../../src/sign-in-client';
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
const IN = (memberId = 'm-1'): Probe => ({ kind: 'in', me: { memberId, name: 'Alex' } });
const OUT: Probe = { kind: 'out' };

type Card = 'start' | 'signed-out' | 'no-access';
const START_WORDS = (p: Probe): Card => (p.kind === 'out' && p.note === 'x' ? 'no-access' : 'start');

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.stubGlobal('location', { protocol: 'http:', host: 'x.test' });
  vi.stubGlobal('document', {
    addEventListener() {},
    visibilityState: 'visible',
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

/** A way of its own, so these tests stand on the class and not on either real way. */
function makeWay(other?: (home: string) => void, lines: (string | null)[] = []): Way<Card> {
  return {
    hasBody: (status) => status === 200 || status === 401,
    read: () => ({ kind: 'unknown' }),
    startCard: START_WORDS,
    endCard: (kind) => (kind === 'no-access' ? 'no-access' : 'signed-out'),
    waitLine: (text) => void lines.push(text),
    ...(other ? { onOtherAccount: other } : {}),
  };
}

/** A sign-out request the test settles by hand. */
function signOutRequest() {
  const calls: { url: string; init: RequestInit }[] = [];
  let settle!: (r: 'ok' | 'fail' | 'error') => void;
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Promise((resolve, reject) => {
      settle = (r) => {
        if (r === 'ok') resolve({ type: 'opaqueredirect', status: 0 } as unknown as Response);
        else if (r === 'fail') resolve({ type: 'basic', status: 500 } as unknown as Response);
        else reject(new TypeError('Failed to fetch'));
      };
    });
  }));
  return { calls, settle: (r: 'ok' | 'fail' | 'error') => settle(r) };
}

function build(answers: Probe[], other?: (home: string) => void, extra: Partial<SignInDeps<Card>> = {}) {
  const asked: number[] = [];
  const cards: { card: Card; before: (() => void) | undefined }[] = [];
  const notices: { text: string; key: string }[] = [];
  const lines: (string | null)[] = [];
  const hooks: { onCard?: () => void } = {};
  /** What the page was told, in order: the connection going and coming, and the card. */
  const told: string[] = [];
  let i = 0;
  const deps: SignInDeps<Card> = {
    notice: (text, o) => void notices.push({ text, key: o.key }),
    card: (card, before) => {
      hooks.onCard?.();
      told.push(`card ${card}`);
      cards.push({ card, before });
    },
    ask: async () => {
      asked.push(Date.now());
      return answers[Math.min(i++, answers.length - 1)]!;
    },
    ...extra,
  };
  const s = new SignInSession(deps, makeWay(other, lines));
  const before = vi.fn();
  const net = new Net({ random: () => 1 });
  net.onStatus = (online) => void told.push(online ? 'online' : 'offline');
  s.attach(net, before);
  return { s, net, asked, cards, notices, lines, before, hooks, told };
}

/** Connected and open, as in a visit. */
async function visit(answers: Probe[], other?: () => void) {
  const b = build(answers, other);
  b.net.connect(JOIN);
  last().open();
  await vi.advanceTimersByTimeAsync(0);
  return b;
}

describe('asking /api/me with a way', () => {
  const answer = (status: number, body: unknown, type = 'basic') => vi.fn(async () => ({ status, type, json: async () => body }) as unknown as Response);
  const way = makeWay();

  it('reads the body of the answers the way wants, and asks as the portal does', async () => {
    applyOfficeTag({ base: '/apps/office', portal: false });
    const read = vi.fn(() => ({ kind: 'out' }) as Probe);
    const f = answer(401, { note: 'failed' });
    vi.stubGlobal('fetch', f);
    expect(await askOffice({ ...way, read })).toEqual({ kind: 'out' });
    expect(read).toHaveBeenCalledWith(401, 'basic', { note: 'failed' });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/apps/office/api/me');
    expect(init).toMatchObject({ redirect: 'manual', cache: 'no-store' });
  });

  it('gives undefined for a body that is not JSON, and unknown when nothing answers', async () => {
    const read = vi.fn(() => ({ kind: 'unknown' }) as Probe);
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200, type: 'basic', json: async () => { throw new Error('<html>'); } }) as unknown as Response));
    await askOffice({ ...way, read });
    expect(read).toHaveBeenCalledWith(200, 'basic', undefined);
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }));
    expect((await askOffice(way)).kind).toBe('unknown');
  });

  it('does not read a body the way does not want', async () => {
    const f = vi.fn(async () => ({ status: 503, type: 'basic', json: async () => { throw new Error('no'); } }) as unknown as Response);
    vi.stubGlobal('fetch', f);
    await expect(askOffice(way)).resolves.toEqual({ kind: 'unknown' });
  });
});

describe('page start (rows 1, 14)', () => {
  it('shows the card the way picks and never resolves when signed out', async () => {
    const { s, cards, lines, asked } = build([{ kind: 'out', note: 'x' }]);
    let done = false;
    void s.start().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(done).toBe(false);
    expect(cards.map((c) => c.card)).toEqual(['no-access']);
    expect(lines.at(-1)).toBeNull();
    expect(asked).toHaveLength(1);
  });

  it('says Connecting, asks again with the socket backoff, then goes on and takes the line away', async () => {
    const { s, asked, lines } = build([{ kind: 'unknown' }, { kind: 'unknown' }, IN()]);
    const p = s.start(() => 1);
    await vi.advanceTimersByTimeAsync(0);
    expect(lines).toEqual(['Connecting…']);
    await vi.advanceTimersByTimeAsync(500);
    expect(asked).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(p).resolves.toMatchObject({ memberId: 'm-1' });
    expect(lines.at(-1)).toBeNull();
  });
});

describe('after a close', () => {
  it('row 7 and 10: 4401, then 401: the card, devices off, and no socket ever again', async () => {
    const { net, cards, before } = await visit([IN(), OUT]);
    last().closeWith(4401);
    await vi.advanceTimersByTimeAsync(0);
    expect(cards).toEqual([{ card: 'signed-out', before }]);
    await vi.advanceTimersByTimeAsync(10 * MIN);
    net.checkNow();
    net.drop();
    expect(count()).toBe(1);
  });

  it('row 9: a socket that never opened, then 401: the card', async () => {
    const { net, cards } = build([OUT]);
    net.connect(JOIN);
    last().closeWith(1006);
    await vi.advanceTimersByTimeAsync(0);
    expect(cards.map((c) => c.card)).toEqual(['signed-out']);
    net.checkNow();
    expect(count()).toBe(1);
  });

  it('row 12 and 13: no answer from the office (restart, no network) is never a card; it retries', async () => {
    const { cards } = await visit([IN(), { kind: 'unknown' }]);
    last().closeWith(1012);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(count()).toBe(2);
    last().closeWith(1006); // never opened: asks, nobody answers
    await vi.advanceTimersByTimeAsync(10_000);
    expect(count()).toBe(3);
    expect(cards).toEqual([]);
  });

  it('asks nothing after an ordinary close of an opened socket', async () => {
    const { asked } = await visit([IN()]);
    const before = asked.length;
    last().closeWith(1006);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(asked.length).toBe(before);
    expect(count()).toBe(2);
  });
});

describe('row 15: another account on this browser', () => {
  async function started(answers: Probe[], other?: () => void) {
    const b = build(answers, other);
    await b.s.start();
    b.net.connect(JOIN);
    last().open();
    return b;
  }

  it('is noticed in the close hook: the page is told once and no socket is made', async () => {
    const other = vi.fn();
    const { net, cards } = await started([IN('m-1'), IN('m-1'), IN('m-2')], other);
    await vi.advanceTimersByTimeAsync(0);
    expect(other).not.toHaveBeenCalled();
    last().closeWith(4401);
    await vi.advanceTimersByTimeAsync(0);
    expect(other).toHaveBeenCalledOnce();
    expect(cards).toEqual([]);
    await vi.advanceTimersByTimeAsync(10 * MIN);
    net.checkNow();
    expect(count()).toBe(1);
  });

  it('is noticed in the question after a plain reconnect, too', async () => {
    const other = vi.fn();
    const { net } = await started([IN('m-1'), IN('m-1'), IN('m-2')], other);
    await vi.advanceTimersByTimeAsync(0);
    last().closeWith(1006); // an ordinary gap: the hook asks nothing
    await vi.advanceTimersByTimeAsync(10_000);
    expect(other).not.toHaveBeenCalled();
    last().open(); // the retry opens with whatever cookie the browser holds now: the question after the connect
    await vi.advanceTimersByTimeAsync(0);
    expect(other).toHaveBeenCalledOnce();
    expect(net.stopped).toBe(true);
  });

  it('is not a thing for a way without onOtherAccount, and not before start() told the id', async () => {
    const a = await started([IN('m-1'), IN('m-2')]);
    await vi.advanceTimersByTimeAsync(0);
    last().closeWith(4401);
    await vi.advanceTimersByTimeAsync(500);
    expect(count()).toBe(2); // retry as before
    expect(a.cards).toEqual([]);
    FakeWebSocket.instances = [];
    const other = vi.fn();
    const b = build([IN('m-9')], other); // attach without start(): no id to compare
    b.net.connect(JOIN);
    last().open();
    await vi.advanceTimersByTimeAsync(0);
    expect(other).not.toHaveBeenCalled();
  });
});

describe('sign out (row 6)', () => {
  it('asks the server with a manual redirect, no cache and a limit, and a second press while it runs gets the same promise', async () => {
    applyOfficeTag({ base: '/apps/office', portal: false });
    const { s } = await visit([IN()]);
    const req = signOutRequest();
    const a = s.signOut();
    expect(s.signOut()).toBe(a);
    expect(req.calls).toHaveLength(1);
    expect(req.calls[0]!.url).toBe('/apps/office/auth/sign-out');
    expect(req.calls[0]!.init).toMatchObject({ method: 'POST', redirect: 'manual', cache: 'no-store' });
    expect(req.calls[0]!.init.signal).toBeDefined();
    req.settle('ok');
    await expect(a).resolves.toBe(true);
  });

  it('on success: session over, net stopped, the socket dropped, then the card with beforeCard, in that order', async () => {
    const { s, net, cards, before, hooks } = await visit([IN()]);
    const stop = vi.spyOn(net, 'stop');
    const drop = vi.spyOn(net, 'drop');
    let verdictInCard: unknown;
    let stoppedInCard = false;
    let droppedBeforeCard = -1;
    // the card is shown with the session already over (the close hook says stop), the net already stopped and the socket already dropped
    hooks.onCard = () => {
      verdictInCard = net.onClose!({ code: 4401, opened: true });
      stoppedInCard = net.stopped;
      droppedBeforeCard = drop.mock.calls.length;
    };
    const req = signOutRequest();
    const p = s.signOut();
    req.settle('ok');
    await expect(p).resolves.toBe(true);
    expect(cards).toEqual([{ card: 'signed-out', before }]);
    expect(verdictInCard).toBe('stop');
    expect(stoppedInCard).toBe(true);
    expect(droppedBeforeCard).toBe(1);
    expect(stop).toHaveBeenCalledOnce();
    expect(drop).toHaveBeenCalledOnce();
    expect(stop.mock.invocationCallOrder[0]!).toBeLessThan(drop.mock.invocationCallOrder[0]!);
  });

  it('the server answers before the socket closes: the last thing the page was told is the card, not "offline", and the card shows once', async () => {
    const { s, net, cards, told } = await visit([IN()]);
    const req = signOutRequest();
    const p = s.signOut();
    req.settle('ok');
    await expect(p).resolves.toBe(true);
    last().closeWith(4401); // the browser's close event, one round trip after the answer
    await vi.advanceTimersByTimeAsync(10 * MIN);
    net.checkNow();
    expect(told.at(-1)).toBe('card signed-out');
    expect(told.filter((t) => t.startsWith('card'))).toHaveLength(1);
    expect(cards.map((c) => c.card)).toEqual(['signed-out']);
    expect(count()).toBe(1);
  });

  it('the socket closes (4401) before the server answers: the card is still the last thing the page was told, and shows once', async () => {
    const { s, net, cards, told } = await visit([IN()]);
    const req = signOutRequest();
    const p = s.signOut();
    last().closeWith(4401);
    req.settle('ok');
    await expect(p).resolves.toBe(true);
    await vi.advanceTimersByTimeAsync(10 * MIN);
    net.checkNow();
    expect(told.at(-1)).toBe('card signed-out');
    expect(told.filter((t) => t.startsWith('card'))).toHaveLength(1);
    expect(cards.map((c) => c.card)).toEqual(['signed-out']);
    expect(count()).toBe(1);
  });

  it('the server closes with 4401 BEFORE it answers: the hook waits and does not ask /api/me; one card', async () => {
    const { s, net, cards, asked } = await visit([IN(), OUT]);
    const askedBefore = asked.length;
    const req = signOutRequest();
    const p = s.signOut();
    last().closeWith(4401);
    await vi.advanceTimersByTimeAsync(5000);
    expect(asked.length).toBe(askedBefore);
    expect(count()).toBe(1);
    expect(cards).toEqual([]); // nothing yet: the answer has not come
    req.settle('ok');
    await expect(p).resolves.toBe(true);
    await vi.advanceTimersByTimeAsync(10 * MIN);
    net.checkNow();
    expect(cards.map((c) => c.card)).toEqual(['signed-out']);
    expect(asked.length).toBe(askedBefore);
    expect(count()).toBe(1);
  });

  it('the answer first, the 4401 after: one card, and the late close is ignored', async () => {
    const { s, net, cards, asked } = await visit([IN(), OUT]);
    const askedBefore = asked.length;
    const req = signOutRequest();
    const p = s.signOut();
    req.settle('ok');
    await p;
    last().closeWith(4401);
    await vi.advanceTimersByTimeAsync(10 * MIN);
    net.checkNow();
    expect(cards).toHaveLength(1);
    expect(asked.length).toBe(askedBefore);
    expect(count()).toBe(1);
  });

  it('the answer is lost after the server signed out: the normal question decides (401: the card, once)', async () => {
    const { s, net, cards, asked } = await visit([IN(), OUT]);
    const askedBefore = asked.length;
    const req = signOutRequest();
    const p = s.signOut();
    last().closeWith(4401);
    await vi.advanceTimersByTimeAsync(0);
    req.settle('error');
    await expect(p).resolves.toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(asked.length).toBe(askedBefore + 1);
    expect(cards.map((c) => c.card)).toEqual(['signed-out']);
    net.checkNow();
    expect(count()).toBe(1);
  });

  it('with no network: a notice and nothing else changes; the visit goes on', async () => {
    const { s, net, cards, notices } = await visit([IN()]);
    const req = signOutRequest();
    const p = s.signOut();
    req.settle('error');
    await expect(p).resolves.toBe(false);
    expect(notices.map((n) => n.text)).toEqual(["Couldn't sign out. Check your connection and try again."]);
    expect(cards).toEqual([]);
    expect(net.stopped).toBe(false);
    last().closeWith(1006);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(count()).toBe(2); // still reconnects
    // and a second try is a new request
    const again = signOutRequest();
    const p2 = s.signOut();
    again.settle('ok');
    await expect(p2).resolves.toBe(true);
    expect(cards.map((c) => c.card)).toEqual(['signed-out']);
  });

  it('a server that answers something else is a failure, and a request that hangs ends after 10 s', async () => {
    const { s, notices } = await visit([IN()]);
    const req = signOutRequest();
    const p = s.signOut();
    req.settle('fail');
    await expect(p).resolves.toBe(false);
    vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => new Promise((_res, rej) => init.signal!.addEventListener('abort', () => rej(new DOMException('x', 'AbortError'))))));
    const hung = s.signOut();
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(hung).resolves.toBe(false);
    expect(notices).toHaveLength(2);
  });

  it('while a reconnect timer waits: no socket is made after it, not by the timer and not by checkNow()', async () => {
    const { s, net, cards } = await visit([IN()]);
    last().closeWith(1006); // an ordinary gap: the hook says retry and a timer waits
    expect(count()).toBe(1);
    const req = signOutRequest();
    const p = s.signOut();
    req.settle('ok');
    await expect(p).resolves.toBe(true);
    expect(cards.map((c) => c.card)).toEqual(['signed-out']);
    await vi.advanceTimersByTimeAsync(60_000);
    net.checkNow();
    net.drop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(count()).toBe(1);
  });

  it('while the close hook is asking about an earlier close: still no socket after it', async () => {
    const { s, net } = await visit([IN(), { kind: 'unknown' }]);
    last().closeWith(1006);
    await vi.advanceTimersByTimeAsync(10_000);
    last().closeWith(1006);
    const req = signOutRequest();
    const p = s.signOut();
    req.settle('ok');
    await p;
    await vi.advanceTimersByTimeAsync(60_000);
    net.checkNow();
    const made = count();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(count()).toBe(made);
  });
});

describe('a page that is not the office (the reservation board page)', () => {
  it('another account loads the page again at its own address; the office default is /', async () => {
    const a = vi.fn();
    const first = build([IN('m-1'), IN('m-2')], a);
    await first.s.start();
    first.net.connect(JOIN);
    last().open();
    await vi.advanceTimersByTimeAsync(0);
    expect(a).toHaveBeenCalledWith('/');

    const b = vi.fn();
    const page = build([IN('m-1'), IN('m-2')], b, { home: '/reservations' });
    await page.s.start();
    page.net.connect(JOIN);
    last().open();
    await vi.advanceTimersByTimeAsync(0);
    expect(b).toHaveBeenCalledWith('/reservations');
  });

  it('shows the page\'s own waiting line and not the way\'s', async () => {
    vi.useFakeTimers();
    const mine: (string | null)[] = [];
    const { s } = build([{ kind: 'unknown' }, IN()], undefined, { waitLine: (t) => void mine.push(t) });
    const started = s.start(() => 1);
    await vi.advanceTimersByTimeAsync(0);
    expect(mine).toEqual(['Connecting…']);
    await vi.advanceTimersByTimeAsync(600);
    await started;
    expect(mine).toEqual(['Connecting…', null]);
  });

  it('uses the way\'s line when the page gives none', async () => {
    const { s, lines } = build([{ kind: 'unknown' }, IN()]);
    const started = s.start(() => 1);
    await vi.advanceTimersByTimeAsync(600);
    await started;
    expect(lines).toEqual(['Connecting…', null]);
  });

  it('a start card for a signed-out page goes through the page\'s card', async () => {
    const { s, cards } = build([OUT]);
    void s.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(cards.map((c) => c.card)).toEqual(['start']);
  });
});

describe('the "back to your call" mark', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    store.set('shyft-office:signing-in-again', String(Date.now()));
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });

  const run = async (extra: object) => {
    const { openOidcSession } = await import('../../src/oidc-client');
    const cards: unknown[] = [];
    const s = openOidcSession({ notice() {}, card: (c) => void cards.push(c), ask: async () => IN(), ...extra }, true)!;
    let me: unknown;
    void s.start().then((m) => (me = m));
    await vi.advanceTimersByTimeAsync(0);
    return { me, cards };
  };

  it('is used up by an office tab and shows the back-to-call card', async () => {
    const { me, cards } = await run({});
    expect(me).toBeUndefined();
    expect(cards).toHaveLength(1);
    expect(store.size).toBe(0);
  });

  it('is left alone by the board page (plain): it gets the person and no card, and the mark stays for the call tab', async () => {
    const { me, cards } = await run({ plain: true });
    expect(me).toEqual({ memberId: 'm-1', name: 'Alex' });
    expect(cards).toEqual([]);
    expect(store.has('shyft-office:signing-in-again')).toBe(true);
  });
});
