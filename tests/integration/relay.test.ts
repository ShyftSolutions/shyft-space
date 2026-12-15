import crypto from 'node:crypto';
import net from 'node:net';
import { inspect } from 'node:util';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RunningServer } from '../../server/app';
import { relayLogin } from '../../server/turn';
import { connectClient, newMemberId, startTestServer, type TestClient } from './helpers';

const STUN = { urls: 'stun:stun.l.google.com:19302' };
const turn = { urls: ['turn:relay.example:3478', 'turns:relay.example:5349'], secret: 'north-wind-secret-0123456789abcdef', ttlS: 3600 };

const iceOf = (c: TestClient) => c.all('welcome')[0].ice!;

describe('time-limited relay logins in the welcome', () => {
  let s: RunningServer;
  const open: TestClient[] = [];
  beforeAll(async () => {
    // The office clock is moved on purpose: logins follow the real clock, not this one.
    s = await startTestServer({ turn, clock: { startAt: Date.parse('2020-01-01T00:00:00Z') } });
  });
  afterAll(async () => {
    // Nothing anyone received, the welcome included, carries the secret.
    for (const c of open) {
      expect(c.all('welcome')).toHaveLength(1);
      for (const frame of c.log()) expect(JSON.stringify(frame)).not.toContain(turn.secret);
    }
    open.forEach((c) => c.close());
    await s.close();
  });

  const join = async (name: string, memberId = newMemberId()) => {
    const c = await connectClient(s.port, name, { memberId });
    open.push(c);
    return c;
  };

  const check = (ice: ReturnType<typeof iceOf>, before: number, after: number) => {
    expect(ice).toHaveLength(2);
    expect(ice[0]).toEqual(STUN);
    const entry = ice[1];
    expect(entry.urls).toEqual(turn.urls);
    expect(entry.username).toMatch(/^\d+:[0-9a-f]{8}$/);
    const [expiry, tag] = entry.username!.split(':');
    const expiresAt = Number(expiry);
    expect(expiresAt).toBeGreaterThanOrEqual(Math.floor(before / 1000) + turn.ttlS - 2);
    expect(expiresAt).toBeLessThanOrEqual(Math.floor(after / 1000) + turn.ttlS + 2);
    expect(entry).toEqual({ urls: turn.urls, ...relayLogin(turn.secret, expiresAt, tag) });
    return entry.username!;
  };

  it('gives everyone who joins their own login, after STUN', async () => {
    const before = Date.now();
    const anaMember = newMemberId();
    const benMember = newMemberId();
    const ana = await join('Ana', anaMember);
    const ben = await join('Ben', benMember);
    const after = Date.now();
    const a = check(iceOf(ana), before, after);
    const b = check(iceOf(ben), before, after);
    expect(a).not.toBe(b);
    // The login names nobody: its name is only the expiry and a random tag.
    for (const tag of [a.split(':')[1], b.split(':')[1]]) {
      for (const who of [anaMember, benMember, 'Ana', 'Ben', String(ana.id), String(ben.id)]) expect(tag).not.toBe(who);
      expect(anaMember.replace(/-/g, '')).not.toContain(tag);
      expect(benMember.replace(/-/g, '')).not.toContain(tag);
    }
  });

  it('gives a person who reconnects a new login', async () => {
    const memberId = newMemberId();
    const first = await join('Cy', memberId);
    const before = Date.now();
    first.close();
    const second = await join('Cy', memberId);
    const again = check(iceOf(second), before, Date.now());
    expect(again).not.toBe(iceOf(first)[1].username);
  });
});

describe('without a relay secret', () => {
  it('the welcome carries exactly today\'s list', async () => {
    const fixed = [STUN, { urls: 'turn:relay.example:3478', username: 'u', credential: 'p' }];
    for (const ice of [undefined, fixed]) {
      const s = await startTestServer(ice ? { ice } : {});
      const c = await connectClient(s.port, 'Dee');
      expect(iceOf(c)).toEqual(ice ?? [STUN]);
      c.close();
      await s.close();
    }
  });
});

describe('relay logins renewed while a page is open', () => {
  // A new login every second: these two tests wait for the server's real timer.
  const quick = { ...turn, ttlS: 2 };
  const WAIT_MS = 10_000;
  let s: RunningServer | undefined;
  const open: TestClient[] = [];
  afterEach(async () => {
    open.splice(0).forEach((c) => c.close());
    await s?.close();
    s = undefined;
    vi.restoreAllMocks();
  });

  it('sends a page a fresh login every half lifetime, on the real clock', async () => {
    s = await startTestServer({ turn: quick, clock: { startAt: Date.parse('2020-01-01T00:00:00Z') } });
    const before = Date.now();
    const ana = await connectClient(s.port, 'Ana');
    open.push(ana);
    const tags = [iceOf(ana)[1].username!.split(':')[1]];
    const expiries: number[] = [];
    for (let i = 0; i < 3; i++) {
      const { ice } = await ana.next('ice', undefined, WAIT_MS);
      const [expiry, tag] = ice[1].username!.split(':');
      expect(ice).toEqual([STUN, { urls: turn.urls, ...relayLogin(turn.secret, Number(expiry), tag) }]);
      expect(Number(expiry)).toBeGreaterThanOrEqual(Math.floor(before / 1000) + quick.ttlS);
      expect(Number(expiry)).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + quick.ttlS);
      tags.push(tag);
      expiries.push(Number(expiry));
    }
    expect(new Set(tags).size).toBe(4);
    expect(expiries[2]).toBeGreaterThan(expiries[0]);
  }, 20_000);

  it('never shows one page the login of another, and never logs a login or the secret', async () => {
    const printed = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    s = await startTestServer({ turn: quick });
    const pages = [await connectClient(s.port, 'Ana'), await connectClient(s.port, 'Ben')];
    open.push(...pages);
    for (const page of pages) for (let i = 0; i < 2; i++) await page.next('ice', undefined, WAIT_MS);

    const received = pages.map((page) => JSON.stringify(page.log()));
    const output = inspect(printed.flatMap((spy) => spy.mock.calls), { depth: null, maxArrayLength: null, maxStringLength: null });
    pages.forEach((page, i) => {
      const logins = [iceOf(page), ...page.all('ice').map((m) => m.ice)].map((ice) => ice[1]);
      expect(logins.length).toBeGreaterThanOrEqual(3);
      for (const { username, credential } of logins) {
        for (const value of [username!, credential!]) {
          expect(received[i]).toContain(value);
          expect(received[1 - i]).not.toContain(value);
          expect(output).not.toContain(value);
        }
      }
    });
    for (const text of [...received, output]) expect(text).not.toContain(turn.secret);
  }, 20_000);
});

describe('the timer that renews relay logins', () => {
  // Half of this lifetime is a delay no other timer of the server has, so the timer is found by it and nothing waits.
  const odd = { ...turn, ttlS: 1234 };
  const DELAY_MS = 617_000;
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Every `setInterval` from here on, and the one renewing logins among them. */
  const watchTimers = () => {
    const spy = vi.spyOn(globalThis, 'setInterval');
    return {
      delays: () => spy.mock.calls.map((call) => call[1]),
      refresh: () => {
        const found = spy.mock.calls.flatMap((call, i) => (call[1] === DELAY_MS ? [i] : []));
        expect(found, `timers started with a delay of ${DELAY_MS} ms`).toHaveLength(1);
        return { run: spy.mock.calls[found[0]][0] as () => void, handle: spy.mock.results[found[0]].value as NodeJS.Timeout };
      },
    };
  };

  it('does not keep the process alive, and stops when the office closes', async () => {
    const timers = watchTimers();
    const cleared = vi.spyOn(globalThis, 'clearInterval');
    const s = await startTestServer({ turn: odd });
    try {
      const { handle } = timers.refresh();
      expect(handle.hasRef()).toBe(false);
      expect(cleared).not.toHaveBeenCalledWith(handle);
      await s.close();
      expect(cleared).toHaveBeenCalledWith(handle);
    } finally {
      await s.close();
    }
  });

  it('stops when the server cannot start because its port is taken', async () => {
    const timers = watchTimers();
    const cleared = vi.spyOn(globalThis, 'clearInterval');
    const blocker = net.createServer();
    await new Promise<void>((r) => blocker.listen(0, () => r()));
    try {
      await expect(startTestServer({ port: (blocker.address() as net.AddressInfo).port, turn: odd })).rejects.toThrow(/EADDRINUSE/);
      expect(cleared).toHaveBeenCalledWith(timers.refresh().handle);
    } finally {
      blocker.close();
    }
  });

  it('logs a round that fails and carries on with the next one', async () => {
    const timers = watchTimers();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = await startTestServer({ turn: odd });
    const ana = await connectClient(s.port, 'Ana');
    try {
      const { run } = timers.refresh();
      const broken = new Error('no random numbers');
      vi.spyOn(crypto, 'randomBytes').mockImplementationOnce(() => {
        throw broken;
      });
      expect(run).not.toThrow();
      expect(errors).toHaveBeenCalledWith('relay login refresh failed:', broken);
      run();
      const { ice } = await ana.next('ice');
      expect(ice).toHaveLength(2);
      expect(ana.all('ice')).toHaveLength(1);
    } finally {
      ana.close();
      await s.close();
    }
  });

  it('does not exist without a relay secret', async () => {
    const delaysOf = async (opts: Parameters<typeof startTestServer>[0]) => {
      const timers = watchTimers();
      const s = await startTestServer(opts);
      const delays = timers.delays();
      await s.close();
      vi.restoreAllMocks();
      return delays;
    };
    const withSecret = await delaysOf({ turn: odd });
    expect(withSecret.filter((ms) => ms === DELAY_MS)).toHaveLength(1);
    const others = withSecret.filter((ms) => ms !== DELAY_MS);
    expect(await delaysOf({})).toEqual(others);
    expect(await delaysOf({ ice: [STUN, { urls: 'turn:relay.example:3478', username: 'u', credential: 'p' }] })).toEqual(others);
  });
});
