// A sign-in that runs out during a call: the page watches what the office answers to its own requests, raises one notice when
// the answer is "signed out", asks at most once a minute when a picture fails, and when the person signs in again in a new tab
// that tab shows "back to your call" instead of the join card. Nothing watches unless the page starts it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyOfficeTag } from '../../src/base';
import { OIDC_CARDS, type CardWords } from '../../src/oidc-way';
import { openOidcSession } from '../../src/oidc-client';
import type { Probe } from '../../src/portal-session';
import { askAgain, leaveMark, pictureFailed, sawAnswer, signInInNewTab, takeMark, watchAnswers } from '../../src/signed-out-answers';

const SIGNED_OUT = { error: 'signed-out' };
const MIN = 60_000;
let stop: (() => void) | undefined;
let order: string[];
let store: Map<string, string>;

beforeEach(() => {
  order = [];
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});
afterEach(() => {
  stop?.();
  stop = undefined;
  applyOfficeTag({ base: '', portal: false });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function watch(ask?: () => Promise<{ status: number; body: unknown } | null>, now: () => number = () => clock) {
  const ended = vi.fn(() => void order.push('ended'));
  const renewed = vi.fn(() => void order.push('renewed'));
  stop = watchAnswers({ ended, renewed }, { ask, now });
  return { ended, renewed };
}
let clock = 0;
beforeEach(() => {
  clock = 0;
});

describe('the answers it watches', () => {
  it('raises one notice for many "signed out" answers, and another only after the sign-in came back', () => {
    const { ended, renewed } = watch();
    sawAnswer(401, SIGNED_OUT);
    sawAnswer(401, SIGNED_OUT);
    sawAnswer(401, SIGNED_OUT);
    expect(ended).toHaveBeenCalledTimes(1);
    sawAnswer(200, { ok: true });
    expect(renewed).toHaveBeenCalledTimes(1);
    sawAnswer(200, {});
    expect(renewed).toHaveBeenCalledTimes(1);
    sawAnswer(401, SIGNED_OUT);
    expect(ended).toHaveBeenCalledTimes(2);
    expect(order).toEqual(['ended', 'renewed', 'ended']);
  });

  it('ignores every other answer', () => {
    const { ended, renewed } = watch();
    sawAnswer(401, { error: 'something else' });
    sawAnswer(401, undefined);
    sawAnswer(401, 'signed-out');
    sawAnswer(401, null);
    sawAnswer(403, SIGNED_OUT);
    sawAnswer(500, SIGNED_OUT);
    sawAnswer(503, { error: 'sign-in-unavailable' });
    sawAnswer(200, SIGNED_OUT);
    sawAnswer(204, undefined); // fine, and nothing was ended: nothing to renew
    expect(ended).not.toHaveBeenCalled();
    expect(renewed).not.toHaveBeenCalled();
  });

  it('is silent when nobody watches', () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    expect(() => sawAnswer(401, SIGNED_OUT)).not.toThrow();
    expect(() => pictureFailed()).not.toThrow();
    expect(() => askAgain()).not.toThrow();
    expect(f).not.toHaveBeenCalled();
  });

  it('stops watching when told to', () => {
    const { ended } = watch();
    stop!();
    sawAnswer(401, SIGNED_OUT);
    expect(ended).not.toHaveBeenCalled();
  });
});

describe('a picture that did not load', () => {
  it('asks the office once, at most once a minute, and takes the answer as one of its own', async () => {
    const ask = vi.fn(async () => ({ status: 401, body: SIGNED_OUT }));
    const { ended } = watch(ask);
    pictureFailed();
    pictureFailed();
    pictureFailed();
    expect(ask).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(ended).toHaveBeenCalledTimes(1);
    clock = MIN - 1;
    pictureFailed();
    expect(ask).toHaveBeenCalledTimes(1);
    clock = MIN;
    pictureFailed();
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('does not ask again while an answer is awaited', async () => {
    let answer!: (v: { status: number; body: unknown }) => void;
    const ask = vi.fn(() => new Promise<{ status: number; body: unknown }>((r) => (answer = r)));
    watch(ask);
    pictureFailed();
    clock = 5 * MIN;
    pictureFailed();
    expect(ask).toHaveBeenCalledTimes(1);
    answer({ status: 200, body: [] });
    await Promise.resolve();
    await Promise.resolve();
    pictureFailed();
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('a picture that failed for another reason changes nothing', async () => {
    const { ended } = watch(async () => ({ status: 200, body: [] }));
    pictureFailed();
    await Promise.resolve();
    await Promise.resolve();
    expect(ended).not.toHaveBeenCalled();
  });

  it('a failed question (no network) changes nothing and is not an answer', async () => {
    const { ended, renewed } = watch(async () => null);
    pictureFailed();
    await Promise.resolve();
    await Promise.resolve();
    expect(ended).not.toHaveBeenCalled();
    expect(renewed).not.toHaveBeenCalled();
  });

  it('asks /sprites/index.json at the office\'s own address, not cached, not followed', async () => {
    applyOfficeTag({ base: '/apps/o', portal: false, oidc: true });
    const f = vi.fn(async () => ({ status: 401, json: async () => SIGNED_OUT }) as unknown as Response);
    vi.stubGlobal('fetch', f);
    const ended = vi.fn();
    stop = watchAnswers({ ended, renewed: () => {} });
    pictureFailed();
    await vi.waitFor(() => expect(ended).toHaveBeenCalledTimes(1));
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/apps/o/sprites/index.json');
    expect(init).toMatchObject({ cache: 'no-store', redirect: 'manual' });
  });
});

describe('looking again when the tab is shown', () => {
  it('asks only while the notice is wanted', async () => {
    const ask = vi.fn(async () => ({ status: 200, body: [] }));
    const { renewed } = watch(ask);
    askAgain();
    expect(ask).not.toHaveBeenCalled(); // nothing ended: nothing to look for
    sawAnswer(401, SIGNED_OUT);
    askAgain(); // not held back by the minute: the person has just come back
    expect(ask).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(renewed).toHaveBeenCalledTimes(1);
    askAgain();
    expect(ask).toHaveBeenCalledTimes(1); // renewed: no longer wanted
  });
});

describe('the notice comes back when the tab is shown and the sign-in is still over', () => {
  const settle = async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
  };

  it('a "signed out" answer to that question raises the notice again, and each look raises it once', async () => {
    const ask = vi.fn(async () => ({ status: 401, body: SIGNED_OUT }));
    const { ended, renewed } = watch(ask);
    sawAnswer(401, SIGNED_OUT);
    expect(ended).toHaveBeenCalledTimes(1);
    askAgain();
    await settle();
    expect(ended).toHaveBeenCalledTimes(2);
    askAgain();
    await settle();
    expect(ended).toHaveBeenCalledTimes(3);
    expect(renewed).not.toHaveBeenCalled();
  });

  it('the tab shown and the window focused together (two looks at once) ask one question, and bring the notice back once', async () => {
    const ask = vi.fn(async () => ({ status: 401, body: SIGNED_OUT }));
    const { ended } = watch(ask);
    sawAnswer(401, SIGNED_OUT);
    askAgain(); // visibilitychange
    askAgain(); // focus, in the same moment
    await settle();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ended).toHaveBeenCalledTimes(2); // the first raising, then once for the look
  });

  it('a good answer is renewed, as before, and the next look asks nothing', async () => {
    const ask = vi.fn(async () => ({ status: 200, body: [] }));
    const { ended, renewed } = watch(ask);
    sawAnswer(401, SIGNED_OUT);
    askAgain();
    await settle();
    expect(renewed).toHaveBeenCalledTimes(1);
    expect(ended).toHaveBeenCalledTimes(1);
    askAgain();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('no answer, or any other answer, changes nothing', async () => {
    for (const answer of [null, { status: 401, body: { error: 'something else' } }, { status: 401, body: undefined }, { status: 503, body: SIGNED_OUT }, { status: 500, body: undefined }]) {
      const { ended, renewed } = watch(async () => answer);
      sawAnswer(401, SIGNED_OUT);
      askAgain();
      await settle();
      expect(ended).toHaveBeenCalledTimes(1);
      expect(renewed).not.toHaveBeenCalled();
      stop!();
    }
  });

  it('a question already running when the tab is shown brings the notice back with its 401', async () => {
    let answer!: (v: { status: number; body: unknown }) => void;
    const ask = vi.fn(() => new Promise<{ status: number; body: unknown }>((r) => (answer = r)));
    const { ended } = watch(ask);
    sawAnswer(401, SIGNED_OUT);
    clock = 5 * MIN;
    pictureFailed(); // a picture asked first
    askAgain(); // then the tab was shown: the same question
    expect(ask).toHaveBeenCalledTimes(1);
    answer({ status: 401, body: SIGNED_OUT });
    await settle();
    expect(ended).toHaveBeenCalledTimes(2);
  });

  it('a question that a picture asked alone does not double the notice', async () => {
    const ask = vi.fn(async () => ({ status: 401, body: SIGNED_OUT }));
    const { ended } = watch(ask);
    sawAnswer(401, SIGNED_OUT);
    clock = 5 * MIN;
    pictureFailed();
    await settle();
    sawAnswer(401, SIGNED_OUT);
    sawAnswer(401, SIGNED_OUT);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('a look that was asked once does not make the next picture question bring the notice back', async () => {
    const ask = vi.fn(async () => ({ status: 401, body: SIGNED_OUT }));
    const { ended } = watch(ask);
    sawAnswer(401, SIGNED_OUT);
    askAgain();
    await settle();
    expect(ended).toHaveBeenCalledTimes(2);
    clock = 5 * MIN;
    pictureFailed();
    await settle();
    expect(ended).toHaveBeenCalledTimes(2);
  });

  it('an answer after watching stopped changes nothing', async () => {
    let answer!: (v: { status: number; body: unknown }) => void;
    const { ended } = watch(() => new Promise((r) => (answer = r)));
    sawAnswer(401, SIGNED_OUT);
    askAgain();
    stop!();
    answer({ status: 401, body: SIGNED_OUT });
    await settle();
    expect(ended).toHaveBeenCalledTimes(1);
  });
});

describe('signing in again in a new tab', () => {
  it('writes the mark first, then opens the sign-in without a link back to this tab', () => {
    const open = vi.fn(() => void order.push('open'));
    vi.stubGlobal('window', { open, addEventListener: vi.fn() });
    const set = store.set.bind(store);
    store.set = (k, v) => (order.push(`mark ${k}`), set(k, v));
    signInInNewTab(() => 1234);
    expect(order).toEqual(['mark shyft-office:signing-in-again', 'open']);
    expect(store.get('shyft-office:signing-in-again')).toBe('1234');
    expect(open).toHaveBeenCalledWith('/auth/start', '_blank', 'noopener');
  });

  it('uses the office\'s own address under a prefix', () => {
    applyOfficeTag({ base: '/apps/o', portal: false, oidc: true });
    const open = vi.fn();
    vi.stubGlobal('window', { open, addEventListener: vi.fn() });
    signInInNewTab();
    expect(open).toHaveBeenCalledWith('/apps/o/auth/start', '_blank', 'noopener');
    expect(store.has('/apps/o:shyft-office:signing-in-again')).toBe(true);
  });
});

describe('the tab that left the mark takes it away when it is closed or reloaded', () => {
  it('on pagehide, once, so a reload of the call tab never says "go back to the tab with your call"', () => {
    const listeners: { type: string; fn: () => void; opts: unknown }[] = [];
    vi.stubGlobal('window', {
      open: vi.fn(),
      addEventListener: (type: string, fn: () => void, opts: unknown) => void listeners.push({ type, fn, opts }),
    });
    signInInNewTab(() => 1000);
    expect(store.has('shyft-office:signing-in-again')).toBe(true);
    const gone = listeners.filter((l) => l.type === 'pagehide');
    expect(gone).toHaveLength(1);
    expect(gone[0]!.opts).toEqual({ once: true });
    gone[0]!.fn(); // the call tab is reloaded
    expect(store.has('shyft-office:signing-in-again')).toBe(false);
    expect(takeMark(1000 + 1)).toBe(false);
  });
});

describe('the mark', () => {
  it('is fresh for five minutes, is used once, and an older one is removed and ignored', () => {
    leaveMark(1000);
    expect(takeMark(1000 + 5 * MIN - 1)).toBe(true);
    expect(store.size).toBe(0);
    expect(takeMark(1000 + 5 * MIN - 1)).toBe(false); // used once
    leaveMark(1000);
    expect(takeMark(1000 + 5 * MIN)).toBe(false);
    expect(store.size).toBe(0); // old: removed
    store.set('shyft-office:signing-in-again', 'not a time');
    expect(takeMark(5)).toBe(false);
    expect(store.size).toBe(0);
    leaveMark(9000);
    expect(takeMark(1000)).toBe(false); // from the future: not trusted
  });

  it('blocked storage is no mark at all', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(() => leaveMark(1)).not.toThrow();
    expect(takeMark(2)).toBe(false);
  });
});

describe('the page start of the tab that signed in again', () => {
  const IN: Probe = { kind: 'in', me: { memberId: 'm-1', name: 'Alex' } };
  const OUT: Probe = { kind: 'out' };

  function visit(answer: Probe, now = 2000) {
    applyOfficeTag({ base: '', portal: false, oidc: true });
    vi.stubGlobal('document', { getElementById: () => null });
    const cards: CardWords[] = [];
    const s = openOidcSession({ notice: () => {}, card: (c) => void cards.push(c), ask: async () => answer, now: () => now })!;
    let who: unknown;
    void s.start().then((me) => (who = me));
    return { cards, settle: () => new Promise((r) => setTimeout(r, 0)), who: () => who };
  }

  it('shows back-to-call for a fresh mark, removes the mark, and never goes on to the join card', async () => {
    leaveMark(1000);
    const v = visit(IN);
    await v.settle();
    expect(v.cards).toEqual([OIDC_CARDS['back-to-call']]);
    expect(v.who()).toBeUndefined(); // the promise never resolves: no join card, no socket
    expect(store.size).toBe(0);
  });

  it('goes on to the join card for an old mark, and removes it', async () => {
    leaveMark(1000);
    const v = visit(IN, 1000 + 5 * MIN);
    await v.settle();
    expect(v.cards).toEqual([]);
    expect(v.who()).toEqual({ memberId: 'm-1', name: 'Alex' });
    expect(store.size).toBe(0);
  });

  it('goes on to the join card with no mark', async () => {
    const v = visit(IN);
    await v.settle();
    expect(v.cards).toEqual([]);
    expect(v.who()).toBeDefined();
  });

  it('leaves the mark when the answer is signed out: the person still has to sign in', async () => {
    leaveMark(1000);
    const v = visit(OUT);
    await v.settle();
    expect(v.cards).toEqual([OIDC_CARDS.welcome]);
    expect(store.get('shyft-office:signing-in-again')).toBe('1000');
  });

  it('uses the mark once: the next start meets the join card', async () => {
    leaveMark(1000);
    await visit(IN).settle();
    const second = visit(IN);
    await second.settle();
    expect(second.cards).toEqual([]);
    expect(second.who()).toBeDefined();
  });
});
