import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LinkKind } from '../../shared/protocol';
import { SWITCH_AFTER_MS, SWITCH_AFTER_POLITE_MS, SWITCH_GAP_MS } from '../../src/voice-switch';
import { FakePc, Harness, installFakeRtc, realText, uninstallFakeRtc, type Desc, type FakeNet, type RtcStats } from './fixtures/fake-rtc';

// The live switch: when the group crosses 8, or a pod neighbour walks up or leaves, no description is exchanged, so one
// normal offer per pair brings each voice up to date. Real description text throughout, so the voice settings can be read.

let stats: RtcStats;
let net: FakeNet;

beforeEach(() => {
  vi.useFakeTimers();
  ({ net, stats } = installFakeRtc());
  FakePc.text = realText;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
  uninstallFakeRtc();
});

interface PrivatePeer {
  twice?: boolean;
  polite: boolean;
  pc: FakePc;
}
/** What the transport remembers about one person. Private: the switch reads it, so the test looks there. */
const peerOf = (h: Harness, id: string, other: string) => (h.t(id) as unknown as { peers: Map<string, PrivatePeer> }).peers.get(other);
/** What the rule says for this person right now, read from the transport. */
const ruleSays = (h: Harness, id: string, other: string) => {
  const t = h.t(id) as unknown as { wantsTwice(p: PrivatePeer | undefined): boolean };
  return t.wantsTwice(peerOf(h, id, other));
};
/** The page's one switch timer; a number while it runs. */
const timerOf = (h: Harness, id: string) => (h.t(id) as unknown as { switchTimer?: number }).switchTimer;

const kindsFor = (id: string, others: string[], kind: (other: string) => LinkKind) => others.filter((o) => o !== id).map((peer) => ({ peer, kind: kind(peer), context: 'open' as const }));

/** Everyone in `ids` in one conversation. */
function linkAll(h: Harness, ids: string[], among = ids) {
  for (const id of ids) h.t(id).setLinks(kindsFor(id, among, () => 'conversation'), id);
}

const pairsOf = (ids: string[]) => ids.flatMap((a, i) => ids.slice(i + 1).map((b) => [a, b] as const));
const allSettled = (h: Harness, ids: string[]) => pairsOf(ids).every(([a, b]) => h.settled(a, b));
const offersAmong = (h: Harness, ids: string[], since: number) => h.log.slice(since).filter((m) => m.kind === 'offer' && ids.includes(m.from) && ids.includes(m.to));

/** A pair; both sides see each other as `kind`. `A` is the side that offers first. */
async function pair(kind: LinkKind) {
  const h = new Harness(['2', '1']);
  h.setLinks('2', ['1']);
  h.setLinks('1', ['2']);
  setKind(h, kind);
  expect(await h.until(() => h.settled('2', '1'), 3000)).not.toBeNull();
  return { h, A: '2', B: '1' };
}
function setKind(h: Harness, kind: LinkKind, sides: string[] = ['2', '1']) {
  for (const id of sides) h.t(id).setLinks([{ peer: id === '2' ? '1' : '2', kind, context: 'open' }], id);
}

describe('8 to 9 to 8 people', () => {
  const eight = Array.from({ length: 8 }, (_, i) => `p${i + 1}`);
  const nine = [...eight, 'p9'];

  it('gives one offer per pair for each crossing, from the side that offers first, 250 ms apart, and both sides end right', async () => {
    const h = new Harness(nine);
    linkAll(h, eight);
    expect(await h.until(() => allSettled(h, eight), 8000)).not.toBeNull();
    for (const [a, b] of pairsOf(eight)) {
      expect(peerOf(h, a, b)?.twice).toBe(true);
      expect(peerOf(h, b, a)?.twice).toBe(true);
    }
    await h.advance(10_000);
    const created = stats.created;

    // The ninth person joins.
    let since = h.log.length;
    linkAll(h, nine);
    expect(await h.until(() => allSettled(h, nine), 15_000)).not.toBeNull();
    await h.advance(30_000);
    let offers = offersAmong(h, eight, since);
    expect(offers).toHaveLength(pairsOf(eight).length);
    for (const [a, b] of pairsOf(eight)) {
      const between = offers.filter((m) => (m.from === a && m.to === b) || (m.from === b && m.to === a));
      expect(between.map((m) => m.from)).toEqual([b]); // the higher id is the one that offers first
    }
    for (const id of eight) {
      const times = offers.filter((m) => m.from === id).map((m) => m.at);
      for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(SWITCH_GAP_MS);
    }
    for (const [a, b] of pairsOf(nine)) {
      expect(peerOf(h, a, b)?.twice).toBe(false);
      expect(peerOf(h, b, a)?.twice).toBe(false);
    }
    expect(stats.created - created).toBe(2 * eight.length); // only the ninth person's own connections
    expect(stats.firstOfferRollbacks).toBe(0);

    // The ninth person leaves.
    since = h.log.length;
    linkAll(h, eight);
    h.t('p9').setLinks([], 'p9');
    expect(await h.until(() => allSettled(h, eight), 15_000)).not.toBeNull();
    await h.advance(30_000);
    offers = offersAmong(h, eight, since);
    expect(offers).toHaveLength(pairsOf(eight).length);
    for (const [a, b] of pairsOf(eight)) {
      const between = offers.filter((m) => (m.from === a && m.to === b) || (m.from === b && m.to === a));
      expect(between.map((m) => m.from)).toEqual([b]);
      expect(peerOf(h, a, b)?.twice).toBe(true);
      expect(peerOf(h, b, a)?.twice).toBe(true);
    }
    for (const id of eight) {
      const times = offers.filter((m) => m.from === id).map((m) => m.at);
      for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(SWITCH_GAP_MS);
    }
    expect(stats.created - created).toBe(2 * eight.length);
    expect(stats.firstOfferRollbacks).toBe(0);
    expect(eight.every((id) => timerOf(h, id) === undefined)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('a pod neighbour', () => {
  it('walking up gives one offer, and leaving gives one more, from the side that offers first', async () => {
    const { h, A, B } = await pair('ambient');
    expect(peerOf(h, A, B)?.twice).toBe(false);
    expect(peerOf(h, B, A)?.twice).toBe(false);
    const created = stats.created;
    let since = h.log.length;

    setKind(h, 'conversation');
    expect(timerOf(h, A)).toBeDefined(); // somebody differs: the page's timer runs
    await h.advance(20_000);
    let offers = h.log.slice(since).filter((m) => m.kind === 'offer');
    expect(offers.map((m) => m.from)).toEqual([A]);
    expect(peerOf(h, A, B)?.twice).toBe(true);
    expect(peerOf(h, B, A)?.twice).toBe(true);

    since = h.log.length;
    setKind(h, 'ambient');
    await h.advance(20_000);
    offers = h.log.slice(since).filter((m) => m.kind === 'offer');
    expect(offers.map((m) => m.from)).toEqual([A]);
    expect(peerOf(h, A, B)?.twice).toBe(false);
    expect(peerOf(h, B, A)?.twice).toBe(false);
    expect(h.settled(A, B)).toBe(true);
    expect(stats.created).toBe(created);
    expect(stats.firstOfferRollbacks).toBe(0);
    expect(timerOf(h, A)).toBeUndefined();
    expect(timerOf(h, B)).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  // A page whose messages carry no tag (built before tags): the switch works on the offers it gets, whichever side it is.
  it.each([
    ['the side that offers first', '2'],
    ['the side that waits', '1'],
  ])('the other side sends no tags (%s): walking up and leaving each give one offer, both voices end right, nothing is rebuilt', async (_name, untagged) => {
    const h = new Harness(['2', '1'], new Set([untagged]));
    h.setLinks('2', ['1']);
    h.setLinks('1', ['2']);
    setKind(h, 'ambient');
    expect(await h.until(() => h.settled('2', '1'), 3000)).not.toBeNull();
    await h.advance(10_000);
    const created = stats.created;

    let since = h.log.length;
    setKind(h, 'conversation');
    await h.advance(30_000);
    expect(h.log.slice(since).filter((m) => m.kind === 'offer')).toHaveLength(1);
    expect(peerOf(h, '2', '1')?.twice).toBe(true);
    expect(peerOf(h, '1', '2')?.twice).toBe(true);

    since = h.log.length;
    setKind(h, 'ambient');
    await h.advance(30_000);
    expect(h.log.slice(since).filter((m) => m.kind === 'offer')).toHaveLength(1);
    expect(peerOf(h, '2', '1')?.twice).toBe(false);
    expect(peerOf(h, '1', '2')?.twice).toBe(false);
    expect(h.settled('2', '1')).toBe(true);
    expect(stats.created).toBe(created);
    expect(stats.firstOfferRollbacks).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the offer goes after 2 s, not before', async () => {
    const { h, A } = await pair('ambient');
    const since = h.log.length;
    const start = h.now();
    setKind(h, 'conversation');
    await h.advance(SWITCH_AFTER_MS - 100);
    expect(h.log.slice(since).filter((m) => m.kind === 'offer')).toHaveLength(0);
    await h.advance(100 + 300);
    const offers = h.log.slice(since).filter((m) => m.kind === 'offer' && m.from === A);
    expect(offers).toHaveLength(1);
    expect(offers[0].at - start).toBeGreaterThanOrEqual(SWITCH_AFTER_MS);
    expect(offers[0].at - start).toBeLessThan(SWITCH_AFTER_MS + SWITCH_GAP_MS + 50);
  });

  it('flapping inside 2 s gives nothing, now or later', async () => {
    const { h, A, B } = await pair('ambient');
    const since = h.log.length;
    setKind(h, 'conversation');
    await h.advance(1500);
    setKind(h, 'ambient');
    await h.advance(60_000);
    expect(h.log.slice(since).filter((m) => m.kind === 'offer')).toHaveLength(0);
    expect(peerOf(h, A, B)?.twice).toBe(false);
    expect(timerOf(h, A)).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('when no switch is wanted', () => {
  it('a peer whose description has no red for our slot: no offer in 60 s', async () => {
    FakePc.text = (type, n) => realText(type, n).replace(/a=rtpmap:63 red\/48000\/2\r\n/g, '');
    const { h, A, B } = await pair('ambient');
    const since = h.log.length;
    setKind(h, 'conversation');
    expect(ruleSays(h, A, B)).toBe(true); // the rule differs from what was asked: this really is a case for a switch
    expect(peerOf(h, A, B)?.twice).toBe(false);
    await h.advance(60_000);
    expect(h.log.slice(since).filter((m) => m.kind === 'offer')).toHaveLength(0);
    expect(peerOf(h, A, B)?.twice).toBe(false);
    expect(h.settled(A, B)).toBe(true);
    expect(timerOf(h, A)).toBeUndefined();
  });

  it('a browser that refused the tuned text: no offer in 60 s', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    FakePc.refuse = (d) => d.sdp.includes('usedtx=1');
    const h = new Harness(['2', '1']);
    h.setLinks('2', ['1']);
    h.setLinks('1', ['2']);
    setKind(h, 'ambient');
    expect(await h.until(() => h.settled('2', '1'), 3000)).not.toBeNull();
    const since = h.log.length;
    setKind(h, 'conversation');
    expect(ruleSays(h, '2', '1')).toBe(true);
    await h.advance(60_000);
    expect(h.log.slice(since).filter((m) => m.kind === 'offer')).toHaveLength(0);
    expect(timerOf(h, '2')).toBeUndefined();
    expect(timerOf(h, '1')).toBeUndefined();
    expect(h.settled('2', '1')).toBe(true);
  });

  it('the same group for 60 s: nothing is offered and no timer runs', async () => {
    const ids = ['p1', 'p2', 'p3', 'p4'];
    const h = new Harness(ids);
    linkAll(h, ids);
    expect(await h.until(() => allSettled(h, ids), 4000)).not.toBeNull();
    await h.advance(5000);
    const since = h.log.length;
    await h.advance(60_000);
    expect(h.log.slice(since)).toHaveLength(0);
    expect(ids.every((id) => timerOf(h, id) === undefined)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('while a switch is due', () => {
  it('the link is dropped: nothing is sent to them and no timer is left', async () => {
    const { h, A, B } = await pair('ambient');
    const since = h.log.length;
    setKind(h, 'conversation');
    await h.advance(1000);
    h.t(A).setLinks([], A);
    h.t(B).setLinks([], B);
    await h.advance(60_000);
    expect(h.log.slice(since).filter((m) => m.kind === 'offer')).toHaveLength(0);
    expect(timerOf(h, A)).toBeUndefined();
    expect(timerOf(h, B)).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the connection is rebuilt: the new connection is not offered a switch it does not need', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { h, A, B } = await pair('ambient');
    const created = stats.created;
    setKind(h, 'conversation');
    await h.advance(1000);
    const since = h.log.length;
    h.t(A).setLinks([], A);
    h.t(A).setLinks([{ peer: B, kind: 'conversation', context: 'open' }], A);
    expect(await h.until(() => h.settled(A, B), 5000)).not.toBeNull();
    await h.advance(60_000);
    expect(stats.created - created).toBe(2); // A's new connection and B's, rebuilt to follow it
    expect(h.log.slice(since).filter((m) => m.kind === 'offer' && m.from === A)).toHaveLength(1); // the rebuild's own offer
    expect(peerOf(h, A, B)?.twice).toBe(true);
    expect(peerOf(h, B, A)?.twice).toBe(true);
    expect(stats.firstOfferRollbacks).toBe(0);
    expect(timerOf(h, A)).toBeUndefined();
    expect(timerOf(h, B)).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the switch offer is lost once: the existing offer watch sends it again and both sides end right', async () => {
    const { h, A, B } = await pair('ambient');
    const created = stats.created;
    const flipped = h.now();
    let lost = 0;
    h.dropRule = (m, from) => {
      if (m.kind === 'offer' && from === A && m.at >= flipped && lost === 0) {
        lost++;
        return true;
      }
      return false;
    };
    setKind(h, 'conversation');
    expect(await h.until(() => peerOf(h, A, B)?.twice === true && peerOf(h, B, A)?.twice === true, 30_000)).not.toBeNull();
    await h.advance(60_000);
    expect(lost).toBe(1);
    const offers = h.log.filter((m) => m.kind === 'offer' && m.from === A && m.at >= flipped);
    expect(offers).toHaveLength(2); // the one that was lost and its repeat; no second switch offer on top
    expect(offers[0].data.description).toEqual(offers[1].data.description);
    expect(h.settled(A, B)).toBe(true);
    expect(stats.created).toBe(created);
    expect(stats.firstOfferRollbacks).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the switch offer is lost and the path is down when the offer watch looks: it is sent again once the path is back, once', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0); // the offer watch looks 6 s after the offer, the connect check 6 s after the cut
    const { h, A, B } = await pair('ambient');
    const created = stats.created;
    const flipped = h.now();
    let lost = 0;
    h.dropRule = (m, from) => {
      if (m.kind === 'offer' && from === A && m.at >= flipped && lost === 0) {
        lost++;
        return true;
      }
      return false;
    };
    setKind(h, 'conversation');
    expect(await h.until(() => lost === 1, 10_000)).not.toBeNull();
    await h.advance(3000);
    net.cut();
    await h.advance(4000); // the watch looked at 6 s: the path was down, so it did nothing
    expect(h.pc(A, B)?.signalingState).toBe('have-local-offer');
    net.restore();
    expect(await h.until(() => peerOf(h, A, B)?.twice === true && peerOf(h, B, A)?.twice === true && h.settled(A, B), 30_000)).not.toBeNull();
    await h.advance(60_000);
    const offers = h.log.filter((m) => m.kind === 'offer' && m.from === A && m.at >= flipped);
    expect(offers).toHaveLength(2); // the one that was lost and one repeat
    expect(offers[0].data.description).toEqual(offers[1].data.description);
    expect(stats.created).toBe(created);
    expect(stats.firstOfferRollbacks).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('both sides offer at the same moment: both end connected with the right value, nothing rebuilt', async () => {
    const { h, A, B } = await pair('ambient');
    const created = stats.created;
    const since = h.log.length;
    setKind(h, 'conversation', [B]); // the polite side differs 3 s earlier ...
    await h.advance(SWITCH_AFTER_POLITE_MS - SWITCH_AFTER_MS);
    setKind(h, 'conversation', [A]); // ... so both are due at the same moment
    await h.advance(60_000);
    const offers = h.log.slice(since).filter((m) => m.kind === 'offer');
    const fromA = offers.filter((m) => m.from === A);
    const fromB = offers.filter((m) => m.from === B);
    expect(fromA.length).toBeGreaterThanOrEqual(1);
    expect(fromB.length).toBeGreaterThanOrEqual(1);
    expect(Math.abs(fromA[0].at - fromB[0].at)).toBeLessThanOrEqual(2); // a real collision
    expect(h.settled(A, B)).toBe(true);
    expect(peerOf(h, A, B)?.twice).toBe(true);
    expect(peerOf(h, B, A)?.twice).toBe(true);
    expect(stats.created).toBe(created);
    expect(stats.firstOfferRollbacks).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the polite side left on the old value corrects itself after 5 s, and only then', async () => {
    const { h, A, B } = await pair('conversation');
    const created = stats.created;
    const since = h.log.length;
    const start = h.now();
    setKind(h, 'ambient', [B]); // only B's view changes: A never offers
    await h.advance(SWITCH_AFTER_POLITE_MS - 200);
    expect(h.log.slice(since).filter((m) => m.kind === 'offer')).toHaveLength(0);
    await h.advance(200 + 500);
    const offers = h.log.slice(since).filter((m) => m.kind === 'offer');
    expect(offers.map((m) => m.from)).toEqual([B]);
    expect(offers[0].at - start).toBeGreaterThanOrEqual(SWITCH_AFTER_POLITE_MS);
    await h.advance(30_000);
    expect(peerOf(h, B, A)?.twice).toBe(false);
    expect(h.log.slice(since).filter((m) => m.kind === 'offer')).toHaveLength(1);
    expect(h.settled(A, B)).toBe(true);
    expect(stats.created).toBe(created);
    expect(stats.firstOfferRollbacks).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the other side is a page built before this change: it gets one offer and no more', async () => {
    const h = new Harness(['2', '1']);
    // That page applies descriptions as they come and never remembers what it asked for, so it never offers a switch itself.
    const old = h.t('1') as unknown as { applyDescription: (peer: { pc: FakePc }, d: Desc) => Promise<void> };
    old.applyDescription = async (peer, d) => peer.pc.setRemoteDescription(d);
    h.setLinks('2', ['1']);
    h.setLinks('1', ['2']);
    setKind(h, 'ambient');
    expect(await h.until(() => h.settled('2', '1'), 3000)).not.toBeNull();
    const created = stats.created;
    const since = h.log.length;
    setKind(h, 'conversation');
    await h.advance(60_000);
    const offers = h.log.slice(since).filter((m) => m.kind === 'offer');
    expect(offers.map((m) => m.from)).toEqual(['2']);
    expect(peerOf(h, '2', '1')?.twice).toBe(true);
    expect(peerOf(h, '1', '2')?.twice).toBeUndefined();
    expect(h.settled('2', '1')).toBe(true);
    expect(stats.created).toBe(created);
    expect(stats.firstOfferRollbacks).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('after close', () => {
  it('the timer is gone', async () => {
    const { h, A, B } = await pair('ambient');
    setKind(h, 'conversation');
    expect(timerOf(h, A)).toBeDefined();
    h.t(A).close();
    h.t(B).close();
    expect(timerOf(h, A)).toBeUndefined();
    await h.advance(1000);
    expect(vi.getTimerCount()).toBe(0);
  });
});
