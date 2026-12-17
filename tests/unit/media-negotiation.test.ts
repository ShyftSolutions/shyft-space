import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LinkKind } from '../../shared/protocol';
import { tuneVoice } from '../../src/voice-sdp';
import {
  FakeNet,
  FakePc,
  Harness,
  fakeTrack,
  installFakeRtc,
  makePair,
  makeStar,
  realText,
  setAnswerApplyDelay,
  uninstallFakeRtc,
  type Desc,
  type RtcStats,
} from './fixtures/fake-rtc';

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

describe('a healthy pair', () => {
  it('connects within 2 s with one offer and one answer, plus the one renegotiation the fake produces', async () => {
    const { h, A, B } = makePair();
    const at = await h.until(() => h.settled(A, B), 2000);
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
    await h.until(() => h.settled(A, B), 2000);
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
    const at = await h.until(() => h.settled(A, B), 2000);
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

  it('ignore a description that is neither an offer nor an answer (rollback, pranswer)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { Harness } = await import('./fixtures/fake-rtc');
    const h = new Harness(['1']);
    h.setLinks('1', ['2']);
    const t = h.t('1');
    await h.advance(5);
    const pc = h.pc('1', '2');
    expect(pc).toBeTruthy();
    const apply = vi.spyOn(pc!, 'setRemoteDescription');
    await t.onSignal('2', { description: { type: 'rollback' } });
    await t.onSignal('2', { description: { type: 'pranswer', sdp: 'fake:900:1' } });
    await t.onSignal('2', { description: {} });
    expect(apply).not.toHaveBeenCalled();
    // A real offer after them is still taken.
    await t.onSignal('2', { description: offerOf(900) });
    expect(apply).toHaveBeenCalledTimes(1);
    expect(h.sent('answer', '1')).toBe(1);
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
    expect(await h.until(() => h.settled(A, B), 3000)).not.toBeNull();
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
    expect(await h.until(() => h.settled(A, B), 4000)).not.toBeNull();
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
    expect(await h.until(() => h.settled(A, B), 3000)).not.toBeNull();
    const now = b.screens().get(A);
    expect(now).toBeDefined();
    expect(now).not.toBe(oldScreen);
    expect(now?.getVideoTracks().length).toBeGreaterThan(0);
    expect(h.changes.get(B) ?? 0).toBeGreaterThan(changed);
    expect(a.localScreen()).not.toBeNull();
  });
});

describe('a call whose setup was lost connects again by itself', () => {
  // Worst case for the jitter, so the bounds below are the longest the first retry can take: 6 s x 1.25.
  const FIRST_RETRY_BOUND_MS = 6000 * 1.25 + 2000;

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Math, 'random').mockReturnValue(1);
  });

  it('(a) a lost first offer', async () => {
    const { h, A, B } = makePair();
    let dropped = false;
    h.dropRule = (m, from) => {
      if (m.kind !== 'offer' || from !== A || dropped) return false;
      dropped = true;
      return true;
    };
    expect(await h.until(() => h.settled(A, B), FIRST_RETRY_BOUND_MS)).not.toBeNull();
    expect(stats.firstOfferRollbacks).toBe(0);
  });

  it('(b) a lost first answer', async () => {
    const { h, A, B } = makePair();
    let dropped = false;
    h.dropRule = (m, from) => {
      if (m.kind !== 'answer' || from !== B || dropped) return false;
      dropped = true;
      return true;
    };
    expect(await h.until(() => h.settled(A, B), FIRST_RETRY_BOUND_MS)).not.toBeNull();
    expect(stats.firstOfferRollbacks).toBe(0);
  });

  it('(c) every candidate lost for the first 3 s', async () => {
    const { h, A, B } = makePair();
    h.dropRule = (m) => m.kind === 'candidate' && m.at < 3000;
    expect(await h.until(() => h.settled(A, B), FIRST_RETRY_BOUND_MS)).not.toBeNull();
    expect(stats.firstOfferRollbacks).toBe(0);
  });

  it('(d) a lost offer after the call was up (ICE restart), healed once the path is back', async () => {
    const { h, A, B } = makePair();
    expect(await h.until(() => h.connected(A, B), 2000)).not.toBeNull();
    let dropUntil = Infinity;
    h.dropRule = (m) => m.kind === 'offer' && m.at < dropUntil;
    const since = h.log.length;
    net.cut();
    await h.advance(12000); // long enough for the connection to reach `failed`
    net.restore();
    dropUntil = h.now() + 2000;
    expect(await h.until(() => h.settled(A, B), 30000)).not.toBeNull();
    // one lost restart offer and one rebuild from A, not a storm
    expect(h.log.slice(since).filter((m) => m.kind === 'offer' && m.from === A).length).toBeLessThanOrEqual(3);
  });

  it('(f) a relay that loses everything: 4 rebuilds, then silence, and nothing left running after close', async () => {
    const { h, A, B, a, b } = makePair();
    h.dropRule = () => true;
    await h.advance(300000);
    expect(h.sent('offer', A)).toBe(5); // the first offer and 4 rebuilds
    const sent = h.log.length;
    await h.advance(300000);
    expect(h.log.length).toBe(sent);
    a.close();
    b.close();
    await h.advance(1000);
    expect(vi.getTimerCount()).toBe(0);
    expect(h.connected(A, B)).toBe(false);
  });

  it('(f) nothing is sent to a person who is no longer linked, and no timer is left', async () => {
    const { h, A, B } = makePair();
    h.dropRule = () => true;
    await h.advance(3000);
    h.setLinks(A, []);
    h.setLinks(B, []);
    await h.advance(1000);
    const sent = h.log.length;
    await h.advance(200000);
    expect(h.log.length).toBe(sent);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('(g) a healthy pair sends nothing more and rebuilds nothing', async () => {
    const { h, A, B } = makePair();
    expect(await h.until(() => h.connected(A, B), 2000)).not.toBeNull();
    await h.advance(1000);
    const counts = () => [h.sent('offer'), h.sent('answer'), h.sent('candidate'), stats.created, stats.restartIce];
    const before = counts();
    await h.advance(120000);
    expect(counts()).toEqual(before);
    expect(h.connected(A, B)).toBe(true);
  });

  it('(h) a big room: at most 4 rebuild offers a second, and all 45 pairs end connected', async () => {
    const { h, centre, others } = makeStar(45);
    const first = new Set<string>();
    h.dropRule = (m, from, to) => {
      if (m.kind !== 'offer' || from !== centre || first.has(to)) return false;
      first.add(to);
      return true;
    };
    expect(await h.until(() => others.every((o) => h.settled(centre, o)), 60000, 100)).not.toBeNull();
    const seen = new Set<string>();
    const rebuilds = h.log.filter((m) => {
      if (m.kind !== 'offer' || m.from !== centre) return false;
      if (!seen.has(m.to)) {
        seen.add(m.to);
        return false; // the first offer to each person
      }
      return true;
    });
    expect(rebuilds.length).toBeGreaterThanOrEqual(45);
    for (const r of rebuilds) {
      expect(rebuilds.filter((o) => o.at >= r.at && o.at < r.at + 1000).length).toBeLessThanOrEqual(4);
    }
  });

  describe('(h2) a call that connects while it waits to be rebuilt is left alone', () => {
    /** A star of 12 whose first offers are all lost; returns the ones still waiting in the queue once the first 4 were rebuilt. */
    async function queuedStar() {
      const star = makeStar(12);
      const { h, centre, others } = star;
      const first = new Set<string>();
      h.dropRule = (m, from, to) => {
        if (m.kind !== 'offer' || from !== centre || first.has(to)) return false;
        first.add(to);
        return true;
      };
      const offersTo = (o: string) => h.log.filter((m) => m.kind === 'offer' && m.from === centre && m.to === o).length;
      // All 12 wait at about 7.5 s and leave 4 a second: stop once the first 4 are rebuilt and 8 still wait.
      expect(await h.until(() => others.filter((o) => offersTo(o) > 1).length >= 4, 20000, 10)).not.toBeNull();
      const waiting = others.filter((o) => offersTo(o) === 1);
      expect(waiting.length).toBeGreaterThanOrEqual(4);
      return { ...star, waiting, offersTo };
    }

    it('when ICE reports it connected', async () => {
      const { h, centre, others, waiting, offersTo } = await queuedStar();
      const late = waiting.slice(-4);
      const pcs = late.map((o) => h.pc(centre, o));
      for (const pc of pcs) pc?.setIce('connected');
      expect(await h.until(() => others.filter((o) => !late.includes(o)).every((o) => h.connected(centre, o)), 30000, 100)).not.toBeNull();
      await h.advance(5000); // long enough for the queue to have reached them
      late.forEach((o, i) => {
        expect(h.pc(centre, o)).toBe(pcs[i]); // the same connection, not closed and built again
        expect(offersTo(o)).toBe(1);
      });
    });

    it('when it came up without the queue being told', async () => {
      const { h, centre, others, waiting, offersTo } = await queuedStar();
      const late = waiting.slice(-4);
      const pcs = late.map((o) => h.pc(centre, o));
      // a state the drain finds for itself when it looks again
      for (const pc of pcs) if (pc) pc.iceConnectionState = 'connected';
      expect(await h.until(() => others.filter((o) => !late.includes(o)).every((o) => h.connected(centre, o)), 30000, 100)).not.toBeNull();
      await h.advance(5000); // long enough for the queue to have reached them
      late.forEach((o, i) => {
        expect(h.pc(centre, o)).toBe(pcs[i]);
        expect(offersTo(o)).toBe(1);
      });
    });
  });

  it("(n) the polite side's offer after it answered is lost: it is sent again and the call carries both sides' media", async () => {
    const { h, A, B } = makePair();
    let dropped = false;
    h.dropRule = (m, from) => {
      if (m.kind !== 'offer' || from !== B || dropped) return false;
      dropped = true; // B's first offer is the one it makes after answering
      return true;
    };
    expect(await h.until(() => h.connected(A, B), 2000)).not.toBeNull();
    expect(h.pc(B, A)?.signalingState).toBe('have-local-offer'); // stuck without the fix
    const created = stats.created;
    expect(await h.until(() => h.pc(B, A)?.signalingState === 'stable', FIRST_RETRY_BOUND_MS)).not.toBeNull();
    expect(h.pc(A, B)?.signalingState).toBe('stable');
    expect(h.sent('offer', B)).toBe(2); // the same offer once more, nothing else
    expect(stats.created).toBe(created); // no rebuild, no rollback
    expect(stats.firstOfferRollbacks).toBe(0);
  });

  it("(n) the answer to the polite side's post-answer offer is lost: the offer is sent again and answered again", async () => {
    const { h, A, B } = makePair();
    let dropped = false;
    h.dropRule = (m, from) => {
      if (m.kind !== 'answer' || from !== A || dropped) return false;
      dropped = true; // A's first answer is the one to B's offer after B answered
      return true;
    };
    expect(await h.until(() => h.connected(A, B), 2000)).not.toBeNull();
    expect(h.pc(B, A)?.signalingState).toBe('have-local-offer'); // B never got its answer
    const created = stats.created;
    expect(await h.until(() => h.settled(A, B), FIRST_RETRY_BOUND_MS)).not.toBeNull();
    expect(h.sent('offer', B)).toBe(2); // the same offer once more
    expect(h.sent('answer', A)).toBe(2);
    expect(stats.created).toBe(created);
    expect(stats.firstOfferRollbacks).toBe(0);
  });

  it("(o) the polite side's offer arrives while the answer to the first offer is still being applied: taken, nothing re-sent", async () => {
    setAnswerApplyDelay(40); // B's offer reaches A about 1 ms after its answer, inside those 40 ms
    const { h, A, B } = makePair();
    expect(await h.until(() => h.settled(A, B), 2000)).not.toBeNull(); // far inside the 6 s the offer watch would need
    expect(h.sent('offer', B)).toBe(1);
    expect(h.sent('answer', A)).toBe(1); // A answered B's offer the first time it was delivered
    expect(h.sent('offer', A)).toBe(1);
    expect(stats.created).toBe(2);
    expect(stats.firstOfferRollbacks).toBe(0);
  });

  it("(n) the offering side's own renegotiation offer is lost on a connected call: sent again", async () => {
    const { h, A, B } = makePair();
    expect(await h.until(() => h.connected(A, B), 2000)).not.toBeNull();
    await h.advance(1000);
    let dropped = false;
    h.dropRule = (m, from) => {
      if (m.kind !== 'offer' || from !== A || dropped) return false;
      dropped = true;
      return true;
    };
    const created = stats.created;
    h.pc(A, B)?.restartIce(); // a renegotiation the offerer starts
    expect(await h.until(() => h.pc(A, B)?.signalingState === 'have-local-offer', 500)).not.toBeNull();
    expect(await h.until(() => h.pc(A, B)?.signalingState === 'stable', FIRST_RETRY_BOUND_MS)).not.toBeNull();
    expect(h.connected(A, B)).toBe(true);
    expect(stats.created).toBe(created);
  });

  it('(n) a renegotiation offer that is lost every time is sent again at most 4 times, then left alone', async () => {
    const { h, A, B } = makePair();
    expect(await h.until(() => h.connected(A, B), 2000)).not.toBeNull();
    await h.advance(1000);
    h.dropRule = (m) => m.kind === 'offer';
    const before = h.log.length;
    h.pc(B, A)?.restartIce();
    await h.advance(120000);
    const after = h.log.length;
    expect(h.log.slice(before).filter((m) => m.kind === 'offer')).toHaveLength(5); // the offer and 4 repeats
    expect(stats.created).toBe(2);
    await h.advance(120000);
    expect(h.log.length).toBe(after);
  });

  it('(l) a short drop heals by restartIce: one offer, no rebuild', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0); // the first look comes after 6 s, inside the 7 s cut
    const { h, A, B } = makePair();
    expect(await h.until(() => h.connected(A, B), 2000)).not.toBeNull();
    const since = h.log.length;
    const created = stats.created;
    net.cut();
    await h.advance(7000);
    net.restore();
    expect(await h.until(() => h.connected(A, B), 3000)).not.toBeNull();
    await h.advance(30000);
    expect(h.log.slice(since).filter((m) => m.kind === 'offer')).toHaveLength(1);
    expect(stats.created).toBe(created);
    expect(stats.restartIce).toBe(1);
  });

  it('(m1) an old tab mid-call is never rebuilt: a short cut heals by restartIce', async () => {
    const { h, A, B } = makePair({ legacy: 'B' });
    expect(await h.until(() => h.connected(A, B), 2000)).not.toBeNull();
    const created = stats.created;
    net.cut();
    await h.advance(8000);
    net.restore();
    expect(await h.until(() => h.connected(A, B), 3000)).not.toBeNull();
    expect(stats.created).toBe(created);
  });

  it('(m1b) an old tab mid-call that never comes back gets at most 4 restart offers from the timer', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { h, A, B } = makePair({ legacy: 'B' });
    expect(await h.until(() => h.connected(A, B), 2000)).not.toBeNull();
    const created = stats.created;
    const since = h.log.length;
    const cutAt = h.now();
    net.cut();
    await h.advance(120000);
    const offers = h.log.slice(since).filter((m) => m.kind === 'offer' && m.from === A);
    // 4 from the timer (6, 18, 42, 66 s) and the one today's restartIce makes when the connection fails; none after 90 s
    expect(offers.length).toBeLessThanOrEqual(5);
    expect(offers.every((m) => m.at - cutAt < 90000)).toBe(true);
    expect(stats.created).toBe(created);
  });

  it('(m2) an old tab with a lost first offer: the rebuilt offer is taken through the old rollback path', async () => {
    const { h, A, B } = makePair({ legacy: 'B' });
    let dropped = false;
    h.dropRule = (m, from) => {
      if (m.kind !== 'offer' || from !== A || dropped) return false;
      dropped = true;
      return true;
    };
    expect(await h.until(() => h.settled(A, B), FIRST_RETRY_BOUND_MS)).not.toBeNull();
    expect(stats.firstOfferRollbacks).toBe(1); // the old side's own rollback, as today
  });
});

describe('the voice settings in a received description', () => {
  beforeEach(() => {
    FakePc.text = realText;
  });

  /** The text of every remote description this connection was given, in order. */
  const given = (pc: FakePc | undefined) => (pc?.calls ?? []).flatMap((c) => (c.desc ? [c.desc.sdp] : []));
  const results = (pc: FakePc | undefined) => (pc?.calls ?? []).filter((c) => c.op === 'remote').map((c) => `${c.desc?.type} ${c.result}`);
  const mids = (pc: FakePc | undefined) => pc?.transceivers.map((t) => t.mid);
  /** The texts sent from one side to the other since message number `since`, as they left. */
  const sentText = (h: Harness, from: string, to: string, since = 0) =>
    h.log.slice(since).flatMap((m) => {
      const d = m.data.description as Desc | undefined;
      return m.from === from && m.to === to && d ? [d.sdp] : [];
    });
  /** The lines of the section with this mid. */
  const section = (text: string, mid: string) => text.split(/\r\nm=/).find((s) => s.includes(`\r\na=mid:${mid}\r\n`));
  const isTuned = (d: Desc) => d.sdp.includes('usedtx=1');
  /** Whether the voice in slot `mid` was asked for twice (red is the first format), once, or was not touched. */
  const asked = (text: string | undefined, mid: string) => {
    const s = section(text ?? '', mid) ?? '';
    if (!s.includes('usedtx=1')) return 'untouched';
    return /^audio \d+ \S+ 63 /.test(s) ? 'twice' : 'once';
  };
  /** What the transport remembers it asked for. Private, and the live switch reads it, so the test looks there. */
  const remembered = (h: Harness, id: string, peer: string) =>
    (h.t(id) as unknown as { peers: Map<string, { twice?: boolean; answerPending: boolean }> }).peers.get(peer);

  it('a first offer is applied as it came; from the first answer on, each side tunes the slot its own voice leaves on', async () => {
    const { h, A, B } = makePair();
    expect(await h.until(() => h.settled(A, B), 2000)).not.toBeNull();
    const toB = sentText(h, A, B);
    const toA = sentText(h, B, A);
    const twice = { twice: true };
    expect(given(h.pc(B, A))).toEqual([toB[0], tuneVoice(toB[1], '4', twice)]);
    expect(given(h.pc(A, B))).toEqual([tuneVoice(toA[0], '0', twice), tuneVoice(toA[1], '0', twice)]);
    expect(asked(given(h.pc(B, A))[1], '4')).toBe('twice');
    expect(asked(given(h.pc(A, B))[0], '0')).toBe('twice');
    expect(asked(given(h.pc(A, B))[1], '0')).toBe('twice');
    expect(remembered(h, A, B)?.twice).toBe(true);
    expect(remembered(h, B, A)?.twice).toBe(true);
  });

  it('the sound of a shared screen, and everything else outside that slot, is left as it was', async () => {
    const { h, A, B } = makePair();
    expect(await h.until(() => h.settled(A, B), 2000)).not.toBeNull();
    const all = ['0', '1', '2', '3', '4', '5', '6', '7'];
    for (const [me, other, mine] of [[A, B, '0'], [B, A, '4']] as const) {
      const came = sentText(h, other, me)[1];
      const used = given(h.pc(me, other))[1];
      for (const mid of all.filter((m) => m !== mine)) expect(section(used, mid)).toBe(section(came, mid));
      expect(section(used, mine)).not.toBe(section(came, mine));
    }
  });

  it('what is remembered is what was asked for, also when the other side cannot take voice twice', async () => {
    FakePc.text = (type, n) => realText(type, n).replace(/a=rtpmap:63 red\/48000\/2\r\n/g, '');
    const { h, A, B } = makePair();
    await h.until(() => h.sent('offer', A) === 1, 100, 1);
    expect(remembered(h, A, B)?.twice).toBeUndefined();
    expect(await h.until(() => h.settled(A, B), 2000)).not.toBeNull();
    expect(asked(given(h.pc(A, B))[0], '0')).toBe('once');
    expect(remembered(h, A, B)?.twice).toBe(true);
  });

  it('the first offer alone leaves nothing to remember: our slot had no number yet', async () => {
    const { h, A, B } = makePair();
    h.dropRule = (m, from) => from === B && m.kind === 'offer';
    expect(await h.until(() => h.connected(A, B), 2000)).not.toBeNull();
    expect(given(h.pc(B, A))).toHaveLength(1);
    expect(remembered(h, B, A)?.twice).toBeUndefined();
  });

  it('the message itself is not changed, and one with nothing to tune is handed on as it is', async () => {
    const h = new Harness(['2']);
    h.setLinks('2', ['1']);
    await h.advance(5);
    const sdp = `fake:900:1\r\n${realText('answer', 4)}`;
    const answer = Object.freeze({ type: 'answer', sdp });
    await h.t('2').onSignal('1', { description: answer });
    const plain = { type: 'offer', sdp: 'fake:900:1' };
    await h.t('2').onSignal('1', { description: plain });
    const calls = h.pc('2', '1')?.calls.filter((c) => c.op === 'remote') ?? [];
    expect(answer.sdp).toBe(sdp);
    expect(calls[0].desc).toEqual({ type: 'answer', sdp: tuneVoice(sdp, '0', { twice: true }) });
    expect(calls[1].desc).toBe(plain);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const empty = { type: 'offer' };
    await h.t('2').onSignal('1', { description: empty });
    expect(h.pc('2', '1')?.calls.at(-1)?.desc).toBe(empty);
  });

  describe('twice or once', () => {
    /** The centre's links: this many conversation partners, and perhaps a pod neighbour who overhears. */
    async function group(partners: number, ambient: number) {
      const ids = Array.from({ length: partners + ambient }, (_, i) => `p${i + 1}`);
      const kind = (i: number): LinkKind => (i < partners ? 'conversation' : 'ambient');
      const h = new Harness(['z', ...ids]);
      h.t('z').setLinks(ids.map((peer, i) => ({ peer, kind: kind(i), context: 'open' })), 'z');
      ids.forEach((id, i) => h.t(id).setLinks([{ peer: 'z', kind: kind(i), context: 'open' }], id));
      expect(await h.until(() => ids.every((id) => h.settled('z', id)), 3000)).not.toBeNull();
      return ids.map((id) => asked(given(h.pc('z', id)).at(-1), '0'));
    }

    it('two people: twice', async () => {
      expect(await group(1, 0)).toEqual(['twice']);
    });

    it('eight people: twice, and a neighbour who only overhears gets it once and is not counted', async () => {
      expect(await group(7, 1)).toEqual([...Array<string>(7).fill('twice'), 'once']);
    });

    it('nine people: once', async () => {
      expect(await group(8, 0)).toEqual(Array<string>(8).fill('once'));
    });
  });

  describe('a browser that refuses the changed text', () => {
    // Refusing only answers is the hard case: the browser would take the waiting offer before our second try and roll ours back.
    it.each([
      ['answers only', (d: Desc) => d.type === 'answer' && isTuned(d)],
      ['answers and offers', isTuned],
    ])("with the other side's offer already waiting (%s): connects on the original, and our four slots keep their places", async (_name, refuse) => {
      FakePc.refuse = refuse;
      setAnswerApplyDelay(40); // the refusal comes 40 ms after the answer arrives, B's offer about 1 ms after it
      const { h, A, B } = makePair();
      expect(await h.until(() => h.sent('offer', B) === 1, 200, 1)).not.toBeNull();
      await h.advance(h.delayMs + 5);
      expect(results(h.pc(A, B))[0]).toBe('answer undefined'); // B's offer is here and the tuned answer is still busy
      await h.advance(40);
      expect(results(h.pc(A, B))[0]).toBe('answer failed');
      expect(remembered(h, A, B)?.answerPending).toBe(true); // until the original is in too
      expect(await h.until(() => h.settled(A, B), 2000)).not.toBeNull();
      expect(stats.firstOfferRollbacks).toBe(0);
      expect(mids(h.pc(A, B))).toEqual(['0', '1', '2', '3']);
      expect(mids(h.pc(B, A))).toEqual(['4', '5', '6', '7']);
      expect(results(h.pc(A, B))).toEqual(['answer failed', 'answer ok', 'offer ok']);
      expect(remembered(h, A, B)?.answerPending).toBe(false);
      expect(stats.created).toBe(2);
    });

    it('with nothing waiting: the original is applied at once, and nothing is tuned any more, on the next call either', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      FakePc.refuse = isTuned;
      const { h, A, B } = makePair();
      expect(await h.until(() => h.settled(A, B), 2000)).not.toBeNull();
      const toA = sentText(h, B, A);
      expect(given(h.pc(A, B))).toEqual([tuneVoice(toA[0], '0', { twice: true }), toA[0], toA[1]]);
      expect(mids(h.pc(A, B))).toEqual(['0', '1', '2', '3']);
      expect(remembered(h, A, B)?.twice).toBeUndefined();

      const since = h.log.length;
      h.setLinks(A, []);
      h.setLinks(B, []);
      h.setLinks(A, [B]);
      h.setLinks(B, [A]);
      expect(await h.until(() => h.settled(A, B), 2000)).not.toBeNull();
      expect(given(h.pc(A, B))).toEqual(sentText(h, B, A, since));
      expect(given(h.pc(B, A))).toEqual(sentText(h, A, B, since));
      expect(warn).not.toHaveBeenCalled();
    });

    /** Both sides link again from nothing; what A was asked for on the fresh connection. */
    async function askedOnNextCall(h: Harness, A: string, B: string) {
      h.setLinks(A, []);
      h.setLinks(B, []);
      h.setLinks(A, [B]);
      h.setLinks(B, [A]);
      expect(await h.until(() => h.settled(A, B), 2000)).not.toBeNull();
      return asked(given(h.pc(A, B))[0], '0');
    }

    it.each([
      ['a closed connection', (pc: FakePc) => pc.close()],
      ['the wrong state', (pc: FakePc) => void (pc.signalingState = 'have-remote-offer')],
    ])('an ordinary failure (%s) is not a refusal: the next call is tuned', async (_name, spoil) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      setAnswerApplyDelay(40);
      const { h, A, B } = makePair();
      const pc = h.pc(A, B);
      expect(await h.until(() => results(pc).length === 1, 200, 1)).not.toBeNull();
      if (pc) spoil(pc);
      await h.advance(90);
      expect(results(pc).slice(0, 2)).toEqual(['answer failed', 'answer failed']);
      expect(warn).toHaveBeenCalledWith('call setup failed with', B, expect.objectContaining({ name: 'InvalidStateError' }));
      expect(await askedOnNextCall(h, A, B)).toBe('twice');
    });

    it('when the original is refused as well it fails as any bad description does, and nothing is remembered', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      FakePc.refuse = (d) => d.type === 'answer';
      const { h, A, B } = makePair();
      h.dropRule = (m, from) => from === B && m.kind === 'offer';
      await h.advance(200);
      expect(results(h.pc(A, B))).toEqual(['answer failed', 'answer failed']);
      expect(warn.mock.calls.filter((c) => c[0] === 'call setup failed with' && (c[2] as Error).message === 'description refused')).toHaveLength(1);
      expect(remembered(h, A, B)?.answerPending).toBe(false);
      expect(remembered(h, A, B)?.twice).toBeUndefined();
      FakePc.refuse = null;
      h.dropRule = undefined;
      expect(await askedOnNextCall(h, A, B)).toBe('twice');
    });

    it('does not retry on a connection that was replaced meanwhile', async () => {
      FakePc.refuse = isTuned;
      setAnswerApplyDelay(40);
      const { h, A, B } = makePair();
      const old = h.pc(A, B);
      expect(await h.until(() => results(old).length === 1, 200, 1)).not.toBeNull();
      h.setLinks(A, []);
      await h.advance(100);
      expect(results(old)).toEqual(['answer failed']);
    });
  });

  it('who is sent which track does not depend on any of this', async () => {
    /** What A puts on its four slots for a conversation partner and for a neighbour who only overhears. */
    async function sentTracks(text: typeof FakePc.text, refuse: typeof FakePc.refuse) {
      installFakeRtc({ media: true });
      FakePc.text = text;
      FakePc.refuse = refuse;
      const h = new Harness(['3', '2', '1']);
      const a = h.t('3');
      a.setLinks([{ peer: '2', kind: 'conversation', context: 'open' }, { peer: '1', kind: 'ambient', context: 'open' }], '3');
      h.setLinks('2', ['3']);
      h.t('1').setLinks([{ peer: '3', kind: 'ambient', context: 'open' }], '1');
      await h.devices('3', { mic: true, cam: true });
      const screen = [fakeTrack('video'), fakeTrack('audio')];
      a.setScreen(screen[0], screen[1]);
      expect(await h.until(() => h.settled('3', '2') && h.settled('3', '1'), 3000)).not.toBeNull();
      const name = (t: unknown) => (t === null ? null : t === screen[0] ? 'screen' : t === screen[1] ? 'screen sound' : (t as MediaStreamTrack).kind);
      const slots = ['2', '1'].map((p) => h.pc('3', p)?.transceivers.map((t) => name(t.sender.track)));
      for (const t of h.transports.values()) t.close();
      return slots;
    }
    const expected = [['audio', 'video', 'screen', 'screen sound'], ['audio', null, null, null]];
    expect(await sentTracks(null, null)).toEqual(expected); // text that cannot be tuned
    expect(await sentTracks(realText, null)).toEqual(expected);
    expect(await sentTracks(realText, isTuned)).toEqual(expected);
  });
});
