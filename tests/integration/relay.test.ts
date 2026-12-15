import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
