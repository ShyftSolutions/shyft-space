import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRACK_MAX_S } from '../../shared/jam';
import { JamPlayer } from '../../src/jam/player';

/** A stand-in for the provider's player: what it says about the video is set by each test. */
function setup() {
  const fake = {
    duration: 0,
    isLive: undefined as boolean | undefined,
    seekTo: vi.fn(),
    loadVideoById: vi.fn(),
    playVideo: vi.fn(),
    stopVideo: vi.fn(),
    setVolume: vi.fn(),
    getCurrentTime: () => 0,
    getDuration: () => fake.duration,
    getPlayerState: () => 1,
    getVideoData: () => ({ isLive: fake.isLive }),
    destroy: vi.fn(),
  };
  vi.stubGlobal('window', {
    YT: {
      Player: class {
        constructor(_el: unknown, opts: { events: { onReady: () => void } }) {
          Object.assign(this, fake);
          queueMicrotask(() => opts.events.onReady());
        }
      },
    },
    setInterval: (f: () => void, ms: number) => setInterval(f, ms),
  });
  vi.stubGlobal('document', { createElement: () => ({}) });
  vi.stubGlobal('location', { origin: 'http://localhost' });
  const player = new JamPlayer({ replaceChildren() {} } as never);
  const lengths: number[] = [];
  player.onLength = (n) => lengths.push(n);
  return { player, fake, lengths };
}

async function start(ctx: ReturnType<typeof setup>) {
  ctx.player.load('abcdefghijk', 0);
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('JamPlayer lengths', () => {
  it('reports a normal song as it is, and is not live', async () => {
    const c = setup();
    c.fake.duration = 213.4;
    await start(c);
    await vi.advanceTimersByTimeAsync(600);
    expect(c.lengths).toEqual([213]);
    expect(c.player.isLive()).toBe(false);
    expect(c.fake.seekTo).not.toHaveBeenCalled();
  });

  it('plays a three hour mix: its length is reported, it is not live', async () => {
    const c = setup();
    c.fake.duration = 3 * 3600;
    await start(c);
    await vi.advanceTimersByTimeAsync(600);
    expect(c.lengths).toEqual([3 * 3600]);
    expect(c.player.isLive()).toBe(false);
  });

  it('reports a live stream as the maximum, goes to the live edge once, and stays live', async () => {
    const c = setup();
    c.fake.isLive = true;
    c.fake.duration = 5000;
    await start(c);
    await vi.advanceTimersByTimeAsync(2000);
    expect(c.lengths).toEqual([TRACK_MAX_S]);
    expect(c.player.isLive()).toBe(true);
    c.fake.duration = 5100;
    await vi.advanceTimersByTimeAsync(2000);
    expect(c.player.isLive()).toBe(true);
    expect(c.fake.seekTo).toHaveBeenCalledTimes(1);
    expect(c.fake.seekTo).toHaveBeenCalledWith(5000, true);
  });

  it('reports the maximum for a live stream with no length yet, and goes to the edge once it has one', async () => {
    const c = setup();
    c.fake.isLive = true;
    await start(c);
    await vi.advanceTimersByTimeAsync(600);
    expect(c.lengths).toEqual([TRACK_MAX_S]);
    expect(c.fake.seekTo).not.toHaveBeenCalled();
    c.fake.duration = 42;
    await vi.advanceTimersByTimeAsync(600);
    expect(c.fake.seekTo).toHaveBeenCalledTimes(1);
    expect(c.fake.seekTo).toHaveBeenCalledWith(42, true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(c.fake.seekTo).toHaveBeenCalledTimes(1);
    expect(c.lengths).toEqual([TRACK_MAX_S]);
  });

  it('counts a length above the maximum as live', async () => {
    const c = setup();
    c.fake.duration = TRACK_MAX_S + 100;
    await start(c);
    await vi.advanceTimersByTimeAsync(600);
    expect(c.lengths).toEqual([TRACK_MAX_S]);
    expect(c.player.isLive()).toBe(true);
  });

  it('forgets being live for the next track and when stopped', async () => {
    const c = setup();
    c.fake.isLive = true;
    c.fake.duration = 100;
    await start(c);
    expect(c.player.isLive()).toBe(true);
    c.player.stop();
    expect(c.player.isLive()).toBe(false);
    c.fake.isLive = false;
    c.fake.duration = 200;
    await start(c);
    await vi.advanceTimersByTimeAsync(600);
    expect(c.player.isLive()).toBe(false);
    expect(c.lengths.at(-1)).toBe(200);
  });
});
