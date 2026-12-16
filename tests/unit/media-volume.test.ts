import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakePc, installFakeRtc, makePair, uninstallFakeRtc } from './fixtures/fake-rtc';

// The start volume of a connection on the real MeshTransport over the fake RTC harness (media mode), with fake time only.
// The page sets volumes from its frame loop, which does not run in a hidden tab or in build mode; so a connection must not
// start silent when a volume was already asked for.

beforeEach(() => {
  vi.useFakeTimers();
  installFakeRtc({ media: true });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
  uninstallFakeRtc();
});

type PeerLike = { gain?: { gain: { value: number } }; gainTarget: number };
const peerOf = (t: unknown, id: string) => (t as { peers: Map<string, PeerLike> }).peers.get(id)!;

describe('the start volume of a connection', () => {
  it('is the volume asked for before the sound arrived', async () => {
    FakePc.mediaDelayMs = 50;
    const { h, A, B, a } = makePair();
    await h.devices(A, { mic: true, cam: false });
    await h.devices(B, { mic: true, cam: false });
    a.setGain(B, 0.6); // asked while the connection was still coming up
    expect(await h.until(() => h.up(A, B), 2000)).not.toBeNull();
    await h.advance(1000); // no page frame in between
    const p = peerOf(a, B);
    expect(p.gain!.gain.value).toBeCloseTo(0.6);
    expect(p.gainTarget).toBeCloseTo(0.6);
  });

  it('is the volume it had, for a connection that was rebuilt', async () => {
    FakePc.mediaDelayMs = 50;
    const { h, A, B, a } = makePair();
    await h.devices(A, { mic: true, cam: false });
    await h.devices(B, { mic: true, cam: false });
    expect(await h.until(() => h.up(A, B), 2000)).not.toBeNull();
    await h.advance(500);
    a.setGain(B, 0.8);
    const before = peerOf(a, B);
    (a as unknown as { rebuild(id: string, o: { answering: boolean }): unknown }).rebuild(B, { answering: false });
    expect(await h.until(() => h.up(A, B), 4000)).not.toBeNull();
    await h.advance(2000);
    const after = peerOf(a, B);
    expect(after).not.toBe(before);
    expect(after.gain!.gain.value).toBeCloseTo(0.8);
    expect(after.gainTarget).toBeCloseTo(0.8);
  });

  it('is 0 for a connection nobody asked a volume for', async () => {
    FakePc.mediaDelayMs = 50;
    const { h, A, B, a } = makePair();
    await h.devices(A, { mic: true, cam: false });
    await h.devices(B, { mic: true, cam: false });
    expect(await h.until(() => h.up(A, B), 2000)).not.toBeNull();
    await h.advance(1000);
    const p = peerOf(a, B);
    expect(p.gain!.gain.value).toBe(0);
    expect(p.gainTarget).toBe(0);
  });

  it('is 0 again for someone who was unlinked and linked again, until a volume is asked', async () => {
    FakePc.mediaDelayMs = 50;
    const { h, A, B, a } = makePair();
    await h.devices(A, { mic: true, cam: false });
    await h.devices(B, { mic: true, cam: false });
    expect(await h.until(() => h.up(A, B), 2000)).not.toBeNull();
    a.setGain(B, 1);
    h.setLinks(A, []); // they step away
    expect((a as unknown as { peers: Map<string, unknown> }).peers.has(B)).toBe(false);
    h.setLinks(A, [B]); // and come back
    expect(await h.until(() => h.up(A, B), 4000)).not.toBeNull();
    await h.advance(1000);
    const p = peerOf(a, B);
    expect(p.gain!.gain.value).toBe(0);
    expect(p.gainTarget).toBe(0);
    a.setGain(B, 0.5);
    expect(p.gainTarget).toBe(0.5);
  });
});
