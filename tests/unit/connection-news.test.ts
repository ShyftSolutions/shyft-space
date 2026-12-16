// What the page says about the connection: the module alone with plain fakes, then the real order with the real Net and
// SignInSession (fake WebSocket, as in sign-in-client.test.ts), where the card must leave no "Connection lost" behind.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectionNews } from '../../src/connection-news';
import { Net } from '../../src/net';
import type { Probe } from '../../src/portal-session';
import { SignInSession, type SignInDeps, type Way } from '../../src/sign-in-client';
import type { ClientMsg } from '../../shared/protocol';

/** A notice area and a chat log that can be read back. */
function page() {
  const notices = new Map<string, { text: string; ttlMs: number }>();
  const shown: { text: string; ttlMs: number; key: string }[] = [];
  const chat: { text: string }[] = [];
  const news = new ConnectionNews({
    notice: (text, o) => {
      notices.set(o.key, { text, ttlMs: o.ttlMs });
      shown.push({ text, ...o });
    },
    dropNotice: (key) => void notices.delete(key),
    line: (text) => {
      const el = { text };
      chat.push(el);
      return { remove: () => void chat.splice(chat.indexOf(el), 1) };
    },
  });
  return { news, notices, shown, chat, lines: () => chat.map((c) => c.text) };
}

describe('ConnectionNews', () => {
  it('a first visit shows nothing, not even when the first try fails', () => {
    const p = page();
    p.news.down();
    expect(p.shown).toEqual([]);
    expect(p.lines()).toEqual([]);
    expect(p.news.up()).toBe(false);
    expect(p.shown).toEqual([]);
    expect(p.lines()).toEqual([]);
  });

  it('a real loss shows the notice (24 h) and one line, however many retries fail', () => {
    const p = page();
    p.news.up();
    p.news.down();
    p.news.down();
    p.news.down();
    expect(p.shown).toEqual([{ text: 'Connection lost. Reconnecting…', ttlMs: 24 * 3600 * 1000, key: 'conn' }]);
    expect(p.lines()).toEqual(['Connection lost']);
  });

  it('the return says Back online (3 s) and in a line, tells the caller it was a return, and keeps the earlier line', () => {
    const p = page();
    expect(p.news.up()).toBe(false);
    p.news.down();
    expect(p.news.up()).toBe(true);
    expect(p.notices.get('conn')).toEqual({ text: 'Back online', ttlMs: 3000 });
    expect(p.lines()).toEqual(['Connection lost', 'Back online']);
    expect(p.news.up()).toBe(false); // an up with no loss before it is no return
    p.news.signInEnded(); // later: nothing of the earlier loss is taken back
    expect(p.lines()).toEqual(['Connection lost', 'Back online']);
  });

  it('a second loss after a return is news again', () => {
    const p = page();
    p.news.up();
    p.news.down();
    p.news.up();
    p.news.down();
    expect(p.lines()).toEqual(['Connection lost', 'Back online', 'Connection lost']);
  });

  it('the sign-in ending drops the notice and takes back the line of a loss that is still open', () => {
    const p = page();
    p.news.up();
    p.news.down();
    p.news.signInEnded();
    expect(p.notices.has('conn')).toBe(false);
    expect(p.lines()).toEqual([]);
  });

  it('the sign-in ending with no loss drops the notice only and writes nothing', () => {
    const p = page();
    p.news.up();
    p.notices.set('conn', { text: 'x', ttlMs: 1 });
    p.news.signInEnded();
    expect(p.notices.has('conn')).toBe(false);
    expect(p.lines()).toEqual([]);
  });
});

// ------------------------------------------------------------------ the real order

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
const last = () => FakeWebSocket.instances[FakeWebSocket.instances.length - 1]!;
const IN: Probe = { kind: 'in', me: { memberId: 'm-1', name: 'Alex' } };
const OUT: Probe = { kind: 'out' };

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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The wiring main.ts has: the net's status into the news, the card's `beforeCard` into `signInEnded`. */
function wired(answers: Probe[]) {
  const p = page();
  let i = 0;
  const deps: SignInDeps<'signed-out'> = {
    notice: () => {},
    card: (_card, before) => before?.(),
    ask: async () => answers[Math.min(i++, answers.length - 1)]!,
  };
  const way: Way<'signed-out'> = {
    hasBody: (status) => status === 200 || status === 401,
    read: () => ({ kind: 'unknown' }),
    startCard: () => 'signed-out',
    endCard: () => 'signed-out',
    waitLine: () => {},
  };
  const s = new SignInSession(deps, way);
  const net = new Net({ random: () => 1 });
  net.onStatus = (online) => (online ? void p.news.up() : p.news.down());
  s.attach(net, () => p.news.signInEnded());
  return { ...p, s, net };
}

async function visit(answers: Probe[]) {
  const w = wired(answers);
  w.net.connect(JOIN);
  last().open();
  await vi.advanceTimersByTimeAsync(0);
  return w;
}

function signOutRequest() {
  let settle!: () => void;
  vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => {
    settle = () => resolve({ type: 'opaqueredirect', status: 0 } as unknown as Response);
  })));
  return { settle: () => settle() };
}

describe('the card leaves nothing of a lost connection behind (real Net and SignInSession)', () => {
  it('(a) a second tab: the close 4401, then /api/me says signed out, then the card', async () => {
    const w = await visit([IN, OUT]);
    last().closeWith(4401);
    await vi.advanceTimersByTimeAsync(0);
    expect(w.lines()).not.toContain('Connection lost');
    expect(w.notices.has('conn')).toBe(false);
  });

  it('(b) the tab that signs out, the close before the answer', async () => {
    const w = await visit([IN, OUT]);
    const req = signOutRequest();
    const done = w.s.signOut();
    last().closeWith(4401);
    await vi.advanceTimersByTimeAsync(0);
    req.settle();
    await expect(done).resolves.toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(w.lines()).not.toContain('Connection lost');
    expect(w.notices.has('conn')).toBe(false);
  });

  it('(c) the tab that signs out, the answer before the close', async () => {
    const w = await visit([IN, OUT]);
    const req = signOutRequest();
    const done = w.s.signOut();
    req.settle();
    await expect(done).resolves.toBe(true);
    last().closeWith(4401);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(w.lines()).not.toContain('Connection lost');
    expect(w.notices.has('conn')).toBe(false);
  });

  it('(d) a real loss that retries keeps its one line and its notice', async () => {
    const w = await visit([IN]);
    last().closeWith(1006);
    await vi.advanceTimersByTimeAsync(0);
    last().closeWith(1006); // a retry that never opened
    await vi.advanceTimersByTimeAsync(10_000);
    last().closeWith(1006);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(w.lines()).toEqual(['Connection lost']);
    expect(w.notices.get('conn')?.text).toBe('Connection lost. Reconnecting…');
  });
});
