import { describe, expect, it } from 'vitest';
import type { Link } from '../../shared/protocol';
import { AMBIENT_GAIN, TALK_RANGE, gainFor } from '../../shared/proximity';
import { applyVoiceVolumes } from '../../src/voice-volume';

// The volume of linked people is set from the reported places, with no frame loop involved.

const run = (links: Link[], me: { x: number; y: number }, people: Record<string, { tx: number; ty: number; x?: number; y?: number }>) => {
  const set = new Map<string, number>();
  applyVoiceVolumes(links, me, new Map(Object.entries(people)), (peer, gain) => set.set(peer, gain));
  return set;
};

describe('applyVoiceVolumes', () => {
  it('gives a volume to linked people only', () => {
    const set = run(
      [{ peer: 'a', kind: 'conversation', context: 'open' }],
      { x: 0, y: 0 },
      { a: { tx: 1, ty: 0 }, stranger: { tx: 0.5, ty: 0 } },
    );
    expect([...set.keys()]).toEqual(['a']);
  });

  it('measures from the place the server reported, not the smoothed drawing place', () => {
    const set = run(
      [{ peer: 'a', kind: 'conversation', context: 'open' }],
      { x: 0, y: 0 },
      { a: { tx: TALK_RANGE, ty: 0, x: 0, y: 0 } }, // still drawn on top of me, but reported at the edge of hearing
    );
    expect(set.get('a')).toBe(0);
  });

  it('follows gainFor for the ambient (pod), open, room (area) and desk contexts', () => {
    const links: Link[] = [
      { peer: 'amb', kind: 'ambient', context: 'pod:p1' },
      { peer: 'open', kind: 'conversation', context: 'open' },
      { peer: 'room', kind: 'conversation', context: 'area:meeting' },
      { peer: 'desk', kind: 'conversation', context: 'desk:d1' },
    ];
    const at = { tx: 2, ty: 0 };
    const set = run(links, { x: 0, y: 0 }, { amb: at, open: at, room: at, desk: at });
    expect(set.get('amb')).toBeCloseTo(gainFor('ambient', 'pod:p1', 2));
    expect(set.get('amb')).toBeLessThanOrEqual(AMBIENT_GAIN);
    expect(set.get('open')).toBeCloseTo(1 - 2 / TALK_RANGE);
    expect(set.get('room')).toBe(1);
    expect(set.get('desk')).toBe(1);
  });

  it('skips a link to someone not known yet, without an error', () => {
    const set = run(
      [
        { peer: 'ghost', kind: 'conversation', context: 'open' },
        { peer: 'a', kind: 'conversation', context: 'area:meeting' },
      ],
      { x: 0, y: 0 },
      { a: { tx: 9, ty: 9 } },
    );
    expect([...set.keys()]).toEqual(['a']);
  });
});
