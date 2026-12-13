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
