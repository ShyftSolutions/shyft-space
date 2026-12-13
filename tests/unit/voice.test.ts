import { describe, expect, it } from 'vitest';
import { gainFor } from '../../shared/proximity';
import { AUDIBLE_MIN, HIGHLIGHT, VoiceDetector, heardTalking, rmsLevel } from '../../src/voice';

const LOUD = 0.2;
const QUIET = 0.001;

/** Feeds a level every 100 ms (as the browser loop does) and returns the talking state after each reading. */
function run(d: VoiceDetector, levels: number[], start = 1000) {
  return levels.map((level, i) => {
    d.update(level, start + i * 100);
    return d.talking;
  });
}

describe('rmsLevel', () => {
  it('is 0 for silence and grows with loudness', () => {
    expect(rmsLevel(new Uint8Array(512).fill(128))).toBe(0);
    const soft = Uint8Array.from({ length: 512 }, (_, i) => (i % 2 ? 132 : 124));
    const loud = Uint8Array.from({ length: 512 }, (_, i) => (i % 2 ? 200 : 56));
    expect(rmsLevel(soft)).toBeCloseTo(4 / 128);
    expect(rmsLevel(loud)).toBeGreaterThan(rmsLevel(soft));
    expect(rmsLevel([])).toBe(0);
  });
});

describe('VoiceDetector (outline timing)', () => {
  it('lights up once sound lasts 100 ms, not on a single click', () => {
    expect(run(new VoiceDetector(HIGHLIGHT), [LOUD, QUIET, QUIET])).toEqual([false, false, false]);
    expect(run(new VoiceDetector(HIGHLIGHT), [LOUD, LOUD, LOUD])).toEqual([false, true, true]);
  });

  it('stays lit through short pauses between words, and goes out after half a second of quiet', () => {
    const d = new VoiceDetector(HIGHLIGHT);
    run(d, [LOUD, LOUD]);
    expect(d.talking).toBe(true);
    // A 300 ms pause between words keeps it lit.
    expect(run(d, [QUIET, QUIET, QUIET, LOUD], 1200)).toEqual([true, true, true, true]);
    // A long silence ends it.
    expect(run(d, [QUIET, QUIET, QUIET, QUIET, QUIET, QUIET, QUIET], 1600).at(-1)).toBe(false);
  });

  it('never lights up for sound below the threshold, however long', () => {
    expect(run(new VoiceDetector(HIGHLIGHT), Array(30).fill(HIGHLIGHT.threshold / 2)).some(Boolean)).toBe(false);
  });

  it('reports only real changes, and can be reset', () => {
    const d = new VoiceDetector(HIGHLIGHT);
    expect(d.update(LOUD, 0)).toBe(false);
    expect(d.update(LOUD, 100)).toBe(true); // lit
    expect(d.update(LOUD, 200)).toBe(false); // still lit: no change
    d.reset();
    expect(d.talking).toBe(false);
  });
});

/** Speech-like levels every 100 ms: words at about 0.12 (a few softer at 0.05), pauses at about 0.005. */
const SPEECH: number[] = [];
for (let w = 0; w < 12; w++) {
  const word = w % 4 === 3 ? 0.05 : 0.12;
  SPEECH.push(word, word, word, word, 0.005, 0.005);
}

/** The share of readings that show as talking. */
const lit = (levels: number[]) => {
  const on = run(new VoiceDetector(HIGHLIGHT), levels);
  return on.filter(Boolean).length / on.length;
};

describe('heardTalking (call tile outline)', () => {
  it('measuring before the distance volume lights up on speech', () => {
    expect(lit(SPEECH)).toBeGreaterThan(0.7);
  });

  it('needs the volume to reach the floor, which is inclusive', () => {
    expect(AUDIBLE_MIN).toBe(0.1);
    for (const g of [1, 0.67, 0.33, 0.1]) expect(heardTalking(true, g)).toBe(true);
    for (const g of [0.099, 0.067, 0, Number.NaN]) expect(heardTalking(true, g)).toBe(false);
  });

  it('is false when nobody is talking, and a muted person (level 0) never lights', () => {
    expect(heardTalking(false, 1)).toBe(false);
    expect(lit(Array(60).fill(0))).toBe(0);
  });

  it('follows the open floor: outlined up to about 2.7 tiles, never from 2.8', () => {
    const shown = (d: number) => heardTalking(true, gainFor('conversation', 'open', d));
    for (const d of [1, 2, 2.6]) expect(shown(d)).toBe(true);
    for (const d of [2.8, 3, 3.5]) expect(shown(d)).toBe(false);
  });

  it('applies the same floor to ambient volume', () => {
    const shown = (d: number) => heardTalking(true, gainFor('ambient', 'pod:x', d));
    for (const d of [1, 2]) expect(shown(d)).toBe(true);
    expect(shown(3.5)).toBe(false);
  });
});
