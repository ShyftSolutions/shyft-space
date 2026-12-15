import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LinkTiming } from '../../src/call-timings';
import type { MeshTransport } from '../../src/media';
import { FakeNet, FakePc, Harness, installFakeRtc, makePair, uninstallFakeRtc } from './fixtures/fake-rtc';

// Call timings on the real MeshTransport over the fake RTC harness (media mode): the "Connecting…" state of a remote
// person's tile, and the per-link connect steps that ?calldebug shows. Fake time only.

let net: FakeNet;

beforeEach(() => {
  vi.useFakeTimers();
  ({ net } = installFakeRtc({ media: true }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
  uninstallFakeRtc();
});

const now = () => performance.now();

describe('a tile for a person whose voice has not arrived', () => {
  // (a) Both microphones on, the voice takes 600 ms after the connection is up.
  it('(a) is connecting until their voice unmutes, and shows the text only after 400 ms', async () => {
    FakePc.mediaDelayMs = 600;
    const { h, A, B, a } = makePair();
    await h.devices(A, { mic: true, cam: false });
    await h.devices(B, { mic: true, cam: false });
    const linked = now();

    const first = a.tileState(B, true, now());
    expect(first).toMatchObject({ connecting: true, showText: false });
    expect(first?.textAt).toBeCloseTo(linked + 400, -1);

    expect(await h.until(() => h.up(A, B), 2000)).not.toBeNull();
    const upAt = now();
    expect(a.tileState(B, true, now())?.connecting).toBe(true);
    await h.advance(100);
    expect(now() - upAt).toBeGreaterThanOrEqual(100);
    const later = a.tileState(B, true, now());
    expect(later?.connecting).toBe(true); // still no voice at connected + 100 ms
    expect(now() - linked).toBeLessThan(400);
    expect(later?.showText).toBe(false); // still before the 400 ms moment

    await h.advance(700); // the voice unmutes at connected + 600 ms
    expect(a.tileState(B, true, now())).toMatchObject({ connecting: false, showText: false });

    const link = a.callTimings().links[0];
    expect(link.id).toBe(B);
    expect(link.path).toBeDefined();
    expect(link.sound).toBeDefined();
    expect((link.sound ?? 0) - (link.path ?? 0)).toBeGreaterThanOrEqual(600);
    expect(link.live).toBeDefined();
  });

  // (b) The other side's microphone is off: its voice slot carries nothing, so it never unmutes.
  it('(b) is live as soon as the connection is up when their microphone is off, with no voice step', async () => {
    const { h, A, B, a } = makePair();
    await h.devices(A, { mic: true, cam: false });
    expect(a.tileState(B, false, now())?.connecting).toBe(true); // not connected yet
    expect(await h.until(() => a.tileState(B, false, now())?.connecting === false, 3000, 5)).not.toBeNull();
    expect(h.up(A, B)).toBe(true);
    await h.advance(2000);
    expect(a.tileState(B, false, now())?.connecting).toBe(false);
    const link = a.callTimings().links[0];
    expect(link.path).toBeDefined();
    expect(link.sound).toBeUndefined();
  });

  it('(b) their voice arrives on the other side: B hears A, so B records a voice step', async () => {
    const { h, A, b } = makePair();
    await h.devices(A, { mic: true, cam: false });
    expect(await h.until(() => b.callTimings().links[0]?.sound !== undefined, 3000, 5)).not.toBeNull();
    expect(b.tileState(A, true, now())?.connecting).toBe(false);
  });

  // (c) The path goes away mid-call and comes back.
  it('(c) shows the text at once when they are lost, and is live again after the path is back', async () => {
    const { h, A, B, a } = makePair();
    await h.devices(A, { mic: true, cam: false });
    await h.devices(B, { mic: true, cam: false });
    expect(await h.until(() => a.tileState(B, true, now())?.connecting === false, 3000, 5)).not.toBeNull();

    net.cut();
    await h.advance(4000);
    expect(a.tileState(B, true, now())?.connecting).toBe(false); // a short wobble changes nothing
    await h.advance(1100); // down for more than 5 s: lost
    const lost = a.tileState(B, true, now());
    expect(lost).toMatchObject({ connecting: true, showText: true, textAt: null });

    net.restore();
    expect(await h.until(() => a.tileState(B, true, now())?.connecting === false, 2000, 25)).not.toBeNull();
    expect(a.tileState(B, true, now())?.showText).toBe(false);
  });

  // (d) A relay that loses every first offer: the offering side rebuilds after its first check.
  it('(d) keeps the link time over a rebuild and counts it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { h, A, B, a } = makePair();
    const linked = now();
    h.dropRule = (m) => m.kind === 'offer' && m.at < 5500;
    expect(await h.until(() => h.up(A, B), 20000, 50)).not.toBeNull();
    const link = a.callTimings().links[0];
    expect(link.linkedAt).toBeCloseTo(linked, -1);
    expect(link.rebuilds).toBeGreaterThanOrEqual(1);
    expect((link.path ?? 0) - link.linkedAt).toBeGreaterThanOrEqual(6000);
    expect(a.callTimings().links).toHaveLength(1); // a rebuild is not a new link
  });

  // (e) The one timer that brings the text up on its own.
  it('(e) re-renders once at the 400 ms moment even when nothing else happens', async () => {
    const { h, A, B, a } = makePair();
    h.dropRule = () => true; // nothing is ever set up: no events at all
    const linked = now();
    a.tileState(B, true, now());
    await h.advance(350 - (now() - linked));
    const before = h.changes.get(A) ?? 0;
    await h.advance(100);
    expect((h.changes.get(A) ?? 0) - before).toBe(1);
    expect(a.tileState(B, true, now())?.showText).toBe(true);
    await h.advance(1000);
    expect((h.changes.get(A) ?? 0) - before).toBe(1); // one shot, not a loop
  });
});

describe('microphone ready time', () => {
  // (f)
  it('(f) is how long the device took to answer', async () => {
    FakePc.deviceDelayMs = 120;
    const { h, A, a } = makePair();
    expect(a.callTimings().micMs).toBeNull();
    const done = h.devices(A, { mic: true, cam: false });
    await h.advance(150);
    await done;
    const ms = a.callTimings().micMs;
    expect(ms).not.toBeNull();
    expect(ms ?? 0).toBeGreaterThanOrEqual(120);
    expect(ms ?? 0).toBeLessThan(130);
  });
});

describe('links that end', () => {
  // (g)
  it('(g) an unlinked person gets an ended record, reports it once, and a new link is a new record', async () => {
    const { h, A, B, a } = makePair();
    const due: (LinkTiming | null)[] = [];
    a.onTimings = (d) => due.push(d);
    expect(await h.until(() => h.up(A, B), 2000)).not.toBeNull();

    h.setLinks(A, []);
    expect(a.tileState(B, true, now())).toBeNull(); // no connection, no state
    const ended = a.callTimings().links;
    expect(ended).toHaveLength(1);
    expect(ended[0].ended).toBeDefined();
    expect(due.filter((d): d is LinkTiming => d !== null).map((d) => d.id)).toEqual([B]);

    h.setLinks(A, [B]);
    const links = a.callTimings().links;
    expect(links).toHaveLength(2);
    expect(links[0].ended).toBeUndefined(); // newest first
    expect(links[1].ended).toBeDefined();
    expect(links[0].linkedAt).toBeGreaterThanOrEqual(links[1].linkedAt);
  });
});

describe('quiet by default', () => {
  // (h)
  it('(h) leaves no timer after close, forgets its records, and has the debug flag off by default', async () => {
    const { h, B, a, b } = makePair();
    h.dropRule = () => true;
    a.tileState(B, true, now()); // arms the one text timer
    await h.advance(100);
    a.close();
    b.close();
    await h.advance(1000);
    expect(vi.getTimerCount()).toBe(0);
    expect(a.callTimings().links).toEqual([]); // close forgets the records
    expect(a.debugTimings).toBe(false);
  });

  it('(h) reads the route only with the debug flag, and a connection with no stats gives unknown', async () => {
    const { h, A, B, a, b } = makePair();
    a.debugTimings = true;
    expect(await h.until(() => h.up(A, B), 2000)).not.toBeNull();
    await h.advance(200);
    expect(a.callTimings().links[0].route).toBe('unknown'); // the fake has no getStats
    expect(a.callTimings().links[0].up).toBeDefined();
    expect(b.callTimings().links[0].route).toBeNull(); // b has the flag off
  });
});

describe('the first picture', () => {
  // (i)
  it('(i) is recorded when their camera is on', async () => {
    const { h, A, B, a } = makePair();
    await h.devices(B, { mic: false, cam: true });
    await h.advance(1500);
    expect(h.up(A, B)).toBe(true);
    expect(a.callTimings().links[0].picture).toBeDefined();
  });

  it('(i) is not recorded when their camera is off', async () => {
    const { h, A, B, a } = makePair();
    await h.devices(B, { mic: true, cam: false });
    await h.advance(1500);
    expect(h.up(A, B)).toBe(true);
    expect(a.callTimings().links[0].picture).toBeUndefined();
    expect(a.callTimings().links[0].sound).toBeDefined();
  });

  it('(i) reports a link once, when the picture comes after the tile went live', async () => {
    // Their microphone is off, so the tile is live as soon as the path is up; the picture follows 300 ms later.
    FakePc.mediaDelayMs = 300;
    const { h, A, B, a } = makePair();
    const got: LinkTiming[] = [];
    a.onTimings = (d) => d && got.push(d);
    await h.devices(B, { mic: false, cam: true });
    expect(await h.until(() => a.tileState(B, false, now())?.connecting === false, 3000, 5)).not.toBeNull();
    expect(h.up(A, B)).toBe(true);
    expect(got).toHaveLength(0); // live, but no picture yet
    await h.advance(600);
    expect(got).toHaveLength(1); // the picture step made it due
    expect(got[0].picture).toBeDefined();
    expect(got[0].live).toBeDefined();
    a.tileState(B, false, now());
    expect(got).toHaveLength(1); // once
  });

  it('(i) reports a link once, when the tile is asked about after the picture came', async () => {
    const { h, B, a } = makePair();
    const got: LinkTiming[] = [];
    a.onTimings = (d) => d && got.push(d);
    await h.devices(B, { mic: true, cam: true });
    await h.advance(1500);
    expect(got).toHaveLength(0); // nobody asked about the tile yet
    a.tileState(B, true, now()); // asking latches live and the report is due
    expect(got).toHaveLength(1);
    a.tileState(B, true, now());
    expect(got).toHaveLength(1);
  });
});

/** Ask for `a`'s tile of `peer` (their mic on) every 25 ms for `ms`, as the page does each frame; null while it stays connecting. */
const askingTile = (h: Harness, a: MeshTransport, peer: string, ms: number) =>
  h.until(() => a.tileState(peer, true, now())?.connecting === false, ms, 25);

describe('a browser that never unmutes the voice track', () => {
  // (j) The voice bytes rise 35 s after the connection is up; the track stays muted for good.
  it('(j) stays connecting until the voice bytes rise, then is live within about a second, with a voice step', async () => {
    FakePc.voiceNeverUnmutes = true;
    FakePc.mediaDelayMs = 35000;
    const { h, A, B, a } = makePair();
    await h.devices(B, { mic: true, cam: false });
    await h.devices(A, { mic: false, cam: false });
    expect(await h.until(() => h.up(A, B), 2000)).not.toBeNull();
    const upAt = now();

    expect(await askingTile(h, a, B, 1000)).toBeNull();
    expect(a.tileState(B, true, now())).toMatchObject({ connecting: true, showText: true });
    expect(await askingTile(h, a, B, 29000)).toBeNull(); // 30 s after connect: still no bytes
    expect(now() - upAt).toBeGreaterThanOrEqual(30000);
    expect(FakePc.voiceBytesRoseAt).toBeNull();
    expect(a.callTimings().links[0].sound).toBeUndefined();

    expect(await askingTile(h, a, B, 8000)).not.toBeNull();
    const rose = FakePc.voiceBytesRoseAt;
    expect(rose).not.toBeNull();
    const link = a.callTimings().links[0];
    expect(link.sound).toBeDefined();
    expect((link.sound ?? 0) - (rose ?? 0)).toBeGreaterThanOrEqual(0);
    expect((link.sound ?? 0) - (rose ?? 0)).toBeLessThanOrEqual(1050);
    expect(link.live).toBeDefined();
  });

  it('(j) a read that fails is ignored and tried again at the next second', async () => {
    FakePc.voiceNeverUnmutes = true;
    FakePc.mediaDelayMs = 3000;
    const { h, A, B, a } = makePair();
    await h.devices(B, { mic: true, cam: false });
    expect(await h.until(() => h.up(A, B), 2000)).not.toBeNull();
    const rx = h.pc(A, B)?.transceivers[0].receiver;
    if (!rx) throw new Error('no voice receiver');
    const real = rx.getStats;
    let failures = 0;
    rx.getStats = () => {
      failures++;
      return failures <= 2 ? Promise.reject(new Error('no stats')) : real();
    };
    expect(await askingTile(h, a, B, 8000)).not.toBeNull();
    expect(a.callTimings().links[0].sound).toBeDefined();
    expect(failures).toBeGreaterThanOrEqual(3);
  });
});

describe('the voice poll runs only for a tile that waits for the voice', () => {
  // (k)
  it('(k) a person whose tile is never asked about is never read', async () => {
    FakePc.voiceNeverUnmutes = true;
    FakePc.mediaDelayMs = 3000;
    const { h, A, B, a, b } = makePair();
    await h.devices(B, { mic: true, cam: false });
    expect(await h.until(() => h.up(A, B), 2000)).not.toBeNull();
    await h.advance(10000); // their mic is on and the bytes have risen, but no tile asks
    expect(FakePc.voiceStatsReads).toBe(0);
    expect(a.callTimings().links[0].sound).toBeUndefined();
    a.close();
    b.close();
    await h.advance(61000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('(k) a tile asked with their mic off starts no read', async () => {
    FakePc.voiceNeverUnmutes = true;
    FakePc.mediaDelayMs = 60000;
    const { h, A, B, a, b } = makePair();
    await h.devices(B, { mic: true, cam: false }); // their sound is sent, but presence says the mic is off
    expect(await h.until(() => h.up(A, B), 2000)).not.toBeNull();
    expect(await h.until(() => a.tileState(B, false, now())?.connecting === false, 5000, 25)).not.toBeNull();
    await h.advance(5000);
    expect(FakePc.voiceStatsReads).toBe(0);
    a.close();
    b.close();
    await h.advance(61000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('(k) with a normal unmute there is no read after the voice arrived, and no timer after close', async () => {
    const { h, B, a, b } = makePair();
    await h.devices(B, { mic: true, cam: false });
    expect(await askingTile(h, a, B, 3000)).not.toBeNull();
    expect(a.callTimings().links[0].sound).toBeDefined();
    const reads = FakePc.voiceStatsReads;
    await askingTile(h, a, B, 5000);
    expect(FakePc.voiceStatsReads).toBe(reads);
    a.close();
    b.close();
    await h.advance(1000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('(k) the poll stops once the tile is live, and no poll timer is left', async () => {
    FakePc.voiceNeverUnmutes = true;
    FakePc.mediaDelayMs = 3000;
    const { h, B, a, b } = makePair();
    await h.devices(B, { mic: true, cam: false });
    expect(await askingTile(h, a, B, 8000)).not.toBeNull();
    expect(FakePc.voiceStatsReads).toBeGreaterThan(0);
    await h.advance(1500);
    const reads = FakePc.voiceStatsReads;
    await askingTile(h, a, B, 5000);
    expect(FakePc.voiceStatsReads).toBe(reads);
    const peerOf = (t: unknown) => (t as { peers: Map<string, { voiceTimer?: number }> }).peers.get(B);
    expect(peerOf(a)?.voiceTimer).toBeUndefined();
    a.close();
    b.close();
    await h.advance(61000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('(k) close() while the poll is waiting leaves no timer', async () => {
    FakePc.voiceNeverUnmutes = true;
    FakePc.mediaDelayMs = 60000;
    const { h, B, a, b } = makePair();
    await h.devices(B, { mic: true, cam: false });
    expect(await askingTile(h, a, B, 3000)).toBeNull();
    expect(FakePc.voiceStatsReads).toBeGreaterThan(0);
    expect(a.callTimings().links[0].sound).toBeUndefined();
    a.close();
    b.close();
    await h.advance(61000); // the fake's own 60 s unmute timers end too
    expect(vi.getTimerCount()).toBe(0);
  });

  // (l)
  it('(l) a rebuilt or dropped connection stops its poll, and a late read from it stamps nothing', async () => {
    FakePc.voiceNeverUnmutes = true;
    FakePc.mediaDelayMs = 4000;
    FakePc.voiceStatsDelayMs = 2500; // a slow read: it is still out when the link ends
    const { h, A, B, a } = makePair();
    await h.devices(B, { mic: true, cam: false });
    expect(await h.until(() => h.up(A, B), 2000)).not.toBeNull();
    const oldPc = h.pc(A, B);
    expect(await askingTile(h, a, B, 5000)).toBeNull(); // the bytes rose at 4 s; the read started at about 4.5 s is out
    expect(FakePc.voiceStatsReads).toBeGreaterThanOrEqual(2);
    expect(a.callTimings().links[0].sound).toBeUndefined();

    h.setLinks(A, []); // dropped while a read is out
    h.setLinks(A, [B]); // a new link, a new connection
    expect(h.pc(A, B)).not.toBe(oldPc);
    expect(a.callTimings().links).toHaveLength(2);
    await h.advance(2400); // the old read comes back, with bytes in it
    const links = a.callTimings().links; // newest first
    expect(links[1].sound).toBeUndefined(); // the ended record got no voice step from the old connection
    expect(links[0].sound).toBeUndefined(); // and the new link did not take it either
  });

  it('(l) a rebuild keeps one poll at a time and drops the old one', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    FakePc.voiceNeverUnmutes = true;
    FakePc.mediaDelayMs = 60000;
    const { h, A, B, a } = makePair();
    await h.devices(B, { mic: true, cam: false });
    h.dropRule = (m) => m.kind === 'offer' && m.at < 5500;
    expect(await h.until(() => h.up(A, B) && a.tileState(B, true, now()) !== null, 20000, 25)).not.toBeNull();
    expect(a.callTimings().links[0].rebuilds).toBeGreaterThanOrEqual(1);
    await askingTile(h, a, B, 1500);
    const before = FakePc.voiceStatsReads;
    await askingTile(h, a, B, 3000);
    const reads = FakePc.voiceStatsReads - before;
    expect(reads).toBeGreaterThanOrEqual(2);
    expect(reads).toBeLessThanOrEqual(3); // one poll at a time, about once a second
    a.close();
    await h.advance(1000);
    const peerCount = (t: unknown) => (t as { peers: Map<string, unknown> }).peers.size;
    expect(peerCount(a)).toBe(0);
  });
});

describe('the debug "live" time', () => {
  // (m)
  it('(m) a call with their mic on and camera off shows live in the last debug render', async () => {
    const { h, B, a } = makePair();
    const seen: (LinkTiming | undefined)[] = [];
    a.debugTimings = true;
    a.onTimings = () => seen.push(a.callTimings().links[0]);
    await h.devices(B, { mic: true, cam: false });
    expect(await h.until(() => a.callTimings().links[0]?.sound !== undefined, 3000, 5)).not.toBeNull();
    expect(a.tileState(B, true, now())?.connecting).toBe(false); // latches live
    expect(seen.at(-1)?.live).toBeDefined();
    const renders = seen.length;
    a.tileState(B, true, now()); // not on every call
    a.tileState(B, true, now());
    expect(seen.length).toBe(renders);
  });

  it('(m) with the flag off, onTimings is not called for it', async () => {
    const { h, B, a } = makePair();
    const calls: unknown[] = [];
    a.onTimings = (d) => calls.push(d);
    await h.devices(B, { mic: true, cam: false });
    expect(await h.until(() => a.callTimings().links[0]?.sound !== undefined, 3000, 5)).not.toBeNull();
    expect(a.tileState(B, true, now())?.connecting).toBe(false);
    expect(a.callTimings().links[0].live).toBeDefined();
    expect(calls).toEqual([]);
  });
});
