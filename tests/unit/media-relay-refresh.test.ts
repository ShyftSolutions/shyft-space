import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeNet, Harness, installFakeRtc, uninstallFakeRtc, type FakePc, type RtcStats } from './fixtures/fake-rtc';

let net: FakeNet;
let stats: RtcStats;

beforeEach(() => {
  vi.useFakeTimers();
  ({ net, stats } = installFakeRtc());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
  uninstallFakeRtc();
});

/** A relay login as the server sends it: STUN plus one time-limited TURN entry. */
function logins(tag: string): RTCIceServer[] {
  return [
    { urls: ['stun:stun.example.test:3478'] },
    { urls: ['turn:relay.example.test:3478'], username: `${1_000_000 + tag.length}:${tag}`, credential: `pw-${tag}` },
  ];
}

/** Two linked transports, each with its own list from the welcome. `'2'` is the impolite side (A), `'1'` the polite one (B). */
function pairWith(oldA: RTCIceServer[], oldB: RTCIceServer[]) {
  const h = new Harness(['2', '1']);
  h.t('2').setIceServers(oldA);
  h.t('1').setIceServers(oldB);
  h.setLinks('2', ['1']);
  h.setLinks('1', ['2']);
  return { h, A: '2', B: '1' };
}

const listOf = (pc: FakePc | undefined) => pc?.getConfiguration().iceServers;
const lastGathering = (pc: FakePc | undefined) => pc?.gatherings[pc.gatherings.length - 1]?.iceServers;

describe('a new relay login reaches calls that are already open', () => {
  // (a)
  it('(a) a refresh on a settled pair is one setConfiguration per connection, and nothing else happens', async () => {
    const newA = logins('new-a');
    const newB = logins('new-b');
    const { h, A, B } = pairWith(logins('old-a'), logins('old-b'));
    expect(await h.until(() => h.settled(A, B), 2000)).not.toBeNull();
    const pcA = h.pc(A, B)!;
    const pcB = h.pc(B, A)!;
    const spyA = vi.spyOn(pcA, 'setConfiguration');
    const spyB = vi.spyOn(pcB, 'setConfiguration');
    const since = h.log.length;
    const created = stats.created;

    h.t(A).setIceServers(newA);
    h.t(B).setIceServers(newB);
    expect(spyA).toHaveBeenCalledTimes(1);
    expect(spyA).toHaveBeenCalledWith({ iceServers: newA });
    expect(spyB).toHaveBeenCalledTimes(1);
    expect(spyB).toHaveBeenCalledWith({ iceServers: newB });

    await h.advance(10000);
    expect(h.log.length).toBe(since); // no offer, no answer, no candidate
    expect(stats.restartIce).toBe(0);
    expect(stats.created).toBe(created);
    expect(h.pc(A, B)).toBe(pcA);
    expect(h.pc(B, A)).toBe(pcB);
    expect(h.settled(A, B)).toBe(true);
  });

  // (b)
  it('(b) after a refresh and a drop that heals, the same two connections gather with their own new login', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0); // the first look comes after 6 s, inside the 7 s cut
    const newA = logins('new-a');
    const newB = logins('new-b');
    const { h, A, B } = pairWith(logins('old-a'), logins('old-b'));
    expect(await h.until(() => h.settled(A, B), 2000)).not.toBeNull();
    const pcA = h.pc(A, B)!;
    const pcB = h.pc(B, A)!;
    const created = stats.created;

    h.t(A).setIceServers(newA);
    h.t(B).setIceServers(newB);
    net.cut();
    await h.advance(7000);
    net.restore();
    expect(await h.until(() => h.connected(A, B), 3000)).not.toBeNull();
    await h.advance(5000);

    expect(h.pc(A, B)).toBe(pcA);
    expect(h.pc(B, A)).toBe(pcB);
    expect(stats.created).toBe(created);
    expect(pcA.gatherings.length).toBeGreaterThan(1); // the restart gathered again
    expect(lastGathering(pcA)).toEqual(newA);
    expect(lastGathering(pcB)).toEqual(newB);
  });

  // (c)
  describe('(c) a refresh while the call is being set up', () => {
    // 0: before anything; ~1: A's offer is out (have-local-offer); 20-25: B has answered and its own offer is not sent yet.
    it.each([0, 1, 5, 15, 20, 21, 25, 30, 50, 75, 100])('(c) at %i ms: settles within 3 s with two connections, no rollback, both hold the new list', async (at) => {
      const newA = logins('new-a');
      const newB = logins('new-b');
      const { h, A, B } = pairWith(logins('old-a'), logins('old-b'));
      await h.advance(at);
      const pcA = h.pc(A, B)!;
      const pcB = h.pc(B, A)!;
      h.t(A).setIceServers(newA);
      h.t(B).setIceServers(newB);

      expect(await h.until(() => h.settled(A, B), 3000)).not.toBeNull();
      expect(stats.created).toBe(2);
      expect(stats.firstOfferRollbacks).toBe(0);
      expect(h.pc(A, B)).toBe(pcA);
      expect(h.pc(B, A)).toBe(pcB);
      expect(listOf(pcA)).toEqual(newA);
      expect(listOf(pcB)).toEqual(newB);
    });

    it('(c) a gathering already begun keeps the login it began with', async () => {
      const oldA = logins('old-a');
      const newA = logins('new-a');
      const { h, A, B } = pairWith(oldA, logins('old-b'));
      await h.advance(1); // A's offer is set: it gathers with what it had
      const pcA = h.pc(A, B)!;
      expect(pcA.signalingState).toBe('have-local-offer');
      h.t(A).setIceServers(newA);
      expect(pcA.gatherings[0]?.iceServers).toEqual(oldA);
      expect(listOf(pcA)).toEqual(newA);
      expect(await h.until(() => h.settled(A, B), 3000)).not.toBeNull();
    });

    it('(c) the times above do reach both states the plan names', async () => {
      const seen = new Set<string>();
      for (const at of [0, 1, 5, 15, 20, 21, 25, 30, 50, 75, 100]) {
        const { h, A, B } = pairWith(logins('old-a'), logins('old-b'));
        await h.advance(at);
        const a = h.pc(A, B)!;
        const b = h.pc(B, A)!;
        if (a.signalingState === 'have-local-offer') seen.add('A in have-local-offer');
        if (b.localDescription?.type === 'answer' && h.sent('offer', B) === 0) seen.add('B answered, own offer not yet sent');
        h.t(A).setLinks([], A);
        h.t(B).setLinks([], B);
        vi.clearAllTimers();
      }
      expect([...seen].sort()).toEqual(['A in have-local-offer', 'B answered, own offer not yet sent']);
    });
  });

  // (d)
  it('(d) the same list again calls nothing: a change is one call, an equal copy still one, another change two', async () => {
    const { h, A, B } = pairWith(logins('old-a'), logins('old-b'));
    expect(await h.until(() => h.settled(A, B), 2000)).not.toBeNull();
    const spy = vi.spyOn(h.pc(A, B)!, 'setConfiguration');
    const next = logins('next');

    h.t(A).setIceServers(next);
    expect(spy).toHaveBeenCalledTimes(1);
    h.t(A).setIceServers(JSON.parse(JSON.stringify(next)) as RTCIceServer[]);
    expect(spy).toHaveBeenCalledTimes(1);
    h.t(A).setIceServers(logins('another'));
    expect(spy).toHaveBeenCalledTimes(2);
  });

  // (e)
  it('(e) one connection that cannot take the list does not stop the others, and a later link starts with the new list', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const h = new Harness(['z', 'p01', 'p02', 'p03', 'p04']);
    h.t('z').setIceServers(logins('old'));
    h.setLinks('z', ['p01', 'p02', 'p03']);
    for (const o of ['p01', 'p02', 'p03']) h.setLinks(o, ['z']);
    expect(await h.until(() => ['p01', 'p02', 'p03'].every((o) => h.settled('z', o)), 3000)).not.toBeNull();
    const next = logins('next');

    h.pc('z', 'p01')!.close(); // closed underneath the transport: its setConfiguration throws InvalidStateError
    warn.mockClear();
    expect(() => h.t('z').setIceServers(next)).not.toThrow();

    expect(listOf(h.pc('z', 'p02'))).toEqual(next);
    expect(listOf(h.pc('z', 'p03'))).toEqual(next);
    expect(warn).toHaveBeenCalledTimes(1);
    const said = warn.mock.calls[0].map(String).join(' ');
    expect(said).toContain('p01');
    expect(said).not.toContain('pw-next'); // the login itself is never logged

    h.setLinks('z', ['p01', 'p02', 'p03', 'p04']);
    expect(listOf(h.pc('z', 'p04'))).toEqual(next);
  });
});
