import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeNet, installFakeRtc, makePair, uninstallFakeRtc, type RtcStats } from './fixtures/fake-rtc';

let net: FakeNet;
let stats: RtcStats;

beforeEach(() => {
  vi.useFakeTimers();
  ({ net, stats } = installFakeRtc());
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  uninstallFakeRtc();
});

describe('a healthy pair', () => {
  it('connects within 2 s with one offer and one answer, plus the one renegotiation the fake produces', async () => {
    const { h, A, B } = makePair();
    const at = await h.until(() => h.connected(A, B), 2000);
    expect(at).not.toBeNull();
    // A (impolite) offers once; B answers, then renegotiates once because its own four slots were never negotiated,
    // and A answers that. No rollback of a first offer.
    expect(h.sent('offer', A)).toBe(1);
    expect(h.sent('answer', B)).toBe(1);
    expect(h.sent('offer', B)).toBe(1);
    expect(h.sent('answer', A)).toBe(1);
    expect(stats.firstOfferRollbacks).toBe(0);
    expect(stats.created).toBe(2);
    expect(net.up).toBe(true);
  });

  it('gives each side a stream for the other with video in it', async () => {
    const { h, A, B, a, b } = makePair();
    await h.until(() => h.connected(A, B), 2000);
    expect(a.streams().get(B)?.getVideoTracks().length).toBeGreaterThan(0);
    expect(b.streams().get(A)?.getVideoTracks().length).toBeGreaterThan(0);
  });
});

const offerOf = (pc: number, creds = 1) => ({ type: 'offer', sdp: `fake:${pc}:${creds}` });

describe('stale messages and rebuilt connections', () => {
  // (e) A link that flaps closes and reopens the connection on both sides. Messages the old connections had in flight reach
  // the new ones; they must not be applied there.
  it('(e) a flap with stale messages still ends connected, with no rolled back first offer', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { h, A, B } = makePair();
    expect(await h.until(() => h.connected(A, B), 2000)).not.toBeNull();
    const old = [...h.log];
    const oldOffer = old.find((m) => m.kind === 'offer' && m.from === A)!;
    const oldAnswer = old.find((m) => m.kind === 'answer' && m.from === B)!;
    const oldCandidates = old.filter((m) => m.kind === 'candidate');

    h.setLinks(A, []);
    h.setLinks(B, []);
    h.setLinks(A, [B]);
    h.setLinks(B, [A]);
    // Sent before the flap, arriving after it and ahead of everything the new connections say.
    for (const m of [oldOffer, oldAnswer, ...oldCandidates]) h.deliver(m, 5);

    const rolledBefore = stats.firstOfferRollbacks;
    const at = await h.until(() => h.connected(A, B), 2000);
    expect(at).not.toBeNull();
    expect(stats.firstOfferRollbacks).toBe(rolledBefore);
    expect(stats.staleAnswers).toBe(0); // the old connection's answer never reached the new one
  });
});

describe('messages from a client without tags (an old tab)', () => {
  it('are handled as before: an untagged offer is answered and its candidates applied', async () => {
    const { Harness } = await import('./fixtures/fake-rtc');
    const h = new Harness(['1']);
    h.setLinks('1', ['2']);
    const t = h.t('1');
    await h.advance(5);
    await t.onSignal('2', { description: offerOf(900) });
    expect(h.pc('1', '2')?.remoteDescription?.sdp).toBe('fake:900:1');
    expect(h.sent('answer', '1')).toBe(1);
    await t.onSignal('2', { candidate: { candidate: 'x', usernameFragment: '900:1' } });
    expect(h.pc('1', '2')?.received.has('900:1')).toBe(true);
  });

  it('ignores a tagged message whose tag is not a short string', async () => {
    const { Harness } = await import('./fixtures/fake-rtc');
    const h = new Harness(['1']);
    h.setLinks('1', ['2']);
    await h.t('1').onSignal('2', { gen: 12345, description: offerOf(900) });
    await h.t('1').onSignal('2', { gen: 'x'.repeat(40), description: offerOf(900) });
    expect(h.pc('1', '2')?.remoteDescription).toBeNull();
  });
});

describe('a peer that rebuilt makes us follow', () => {
  /** The wire between the two sides after `from` rebuilt on its own: what each side sent since `since`. */
  async function rebuiltOnOneSide(rebuilder: 'A' | 'B') {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const pair = makePair();
    const { h, A, B } = pair;
    expect(await h.until(() => h.connected(A, B), 2000)).not.toBeNull();
    const since = h.log.length;
    const createdBefore = stats.created;
    const side = rebuilder === 'A' ? A : B;
    h.setLinks(side, []);
    h.setLinks(side, [rebuilder === 'A' ? B : A]);
    return { ...pair, since, createdBefore };
  }

  it('(i) a follower answers first, then renegotiates at most once: polite follower', async () => {
    const { h, A, B, since, createdBefore } = await rebuiltOnOneSide('A');
    expect(await h.until(() => h.connected(A, B), 3000)).not.toBeNull();
    await h.advance(3000);
    expect(stats.created - createdBefore).toBe(2); // A's own new connection, and B's, rebuilt to follow it
    const wire = h.log.slice(since).filter((m) => m.kind === 'offer' || m.kind === 'answer');
    const fromB = wire.filter((m) => m.from === B);
    expect(fromB[0].kind).toBe('answer'); // the follower answers before it offers
    expect(fromB.filter((m) => m.kind === 'answer')).toHaveLength(1);
    expect(fromB.filter((m) => m.kind === 'offer').length).toBeLessThanOrEqual(1);
    expect(h.sent('offer', A) - 1).toBe(1); // A offered once more, no more
    expect(stats.firstOfferRollbacks).toBe(0);
  });

  it('(i) a follower answers first, then renegotiates at most once: impolite follower', async () => {
    const { h, A, B, since, createdBefore } = await rebuiltOnOneSide('B');
    expect(await h.until(() => h.connected(A, B), 4000)).not.toBeNull();
    await h.advance(3000);
    expect(stats.created - createdBefore).toBe(2);
    const wire = h.log.slice(since).filter((m) => m.kind === 'offer' || m.kind === 'answer');
    const fromA = wire.filter((m) => m.from === A);
    expect(fromA[0].kind).toBe('answer'); // E2: no offer of its own before it answered
    expect(fromA.filter((m) => m.kind === 'answer')).toHaveLength(1);
    expect(fromA.filter((m) => m.kind === 'offer').length).toBeLessThanOrEqual(1);
    expect(stats.firstOfferRollbacks).toBe(0);
  });

  it('(j) a peer that sends many offers with new tags makes us build at most 5 connections in 10 s', async () => {
    const { Harness } = await import('./fixtures/fake-rtc');
    const h = new Harness(['1']);
    h.setLinks('1', ['2']);
    const before = stats.created;
    for (let i = 0; i < 20; i++) {
      void h.t('1').onSignal('2', { gen: `tag${i}`, description: offerOf(900 + i) });
      await h.advance(50);
    }
    expect(stats.created - before).toBeLessThanOrEqual(5);
    expect(stats.created - before).toBeGreaterThanOrEqual(1);
  });

  it('(k) a share survives a rebuild: the sharer is still seen, on the new connection, and the panel is told', async () => {
    const { fakeTrack } = await import('./fixtures/fake-rtc');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { h, A, B, a, b } = makePair();
    expect(await h.until(() => h.connected(A, B), 2000)).not.toBeNull();
    a.setScreen(fakeTrack('video'), null);
    const oldScreen = b.screens().get(A);
    expect(oldScreen).toBeDefined();
    const changed = h.changes.get(B) ?? 0;
    h.setLinks(A, []);
    h.setLinks(A, [B]); // A rebuilds on its own: B has to follow
    expect(await h.until(() => h.connected(A, B), 3000)).not.toBeNull();
    const now = b.screens().get(A);
    expect(now).toBeDefined();
    expect(now).not.toBe(oldScreen);
    expect(now?.getVideoTracks().length).toBeGreaterThan(0);
    expect(h.changes.get(B) ?? 0).toBeGreaterThan(changed);
    expect(a.localScreen()).not.toBeNull();
  });
});
