import { describe, expect, it } from 'vitest';
import { TALK_RANGE } from '../../shared/proximity';
import { HEARING_FADE_MS, MAX_RING_RADIUS, NEAR_RANGE, RING_RADIUS, easeToward, hearingState, type HearingPerson } from '../../src/hearing';

const avail = { kind: 'available' as const };
const person = (id: string, x: number, y: number, status: HearingPerson['status'] = avail): HearingPerson => ({ id, x, y, status });

// Open Office is the open floor (x 14..25, y 1..9 and x 1..38, y 10..17); Meeting Room A is x 1..12, y 1..8.
const floor = person('me', 20.5, 5.5);

describe('hearingState on the open floor', () => {
  it('shows nothing when you are alone', () => {
    expect(hearingState(floor, [])).toEqual({ kind: 'none' });
    expect(hearingState(floor, [floor])).toEqual({ kind: 'none' });
  });

  it('shows a faint ring while someone is near but not yet in talking range', () => {
    expect(hearingState(floor, [person('b', 25.5, 5.5)])).toEqual({ kind: 'ring', strength: 'faint', radius: RING_RADIUS });
  });

  it('shows a strong ring only while the server has you linked to someone', () => {
    const b = person('b', 22.5, 5.5);
    expect(hearingState(floor, [b], new Set(['b']))).toEqual({ kind: 'ring', strength: 'strong', radius: RING_RADIUS });
    expect(hearingState(floor, [b])).toMatchObject({ strength: 'faint' });
  });

  it('is strong when any one person is linked, even with others only near', () => {
    expect(hearingState(floor, [person('b', 25.5, 5.5), person('c', 21.5, 5.5)], new Set(['c']))).toMatchObject({ strength: 'strong' });
  });

  it('keeps the ring strong and grows it to hold a linked pair kept by hysteresis', () => {
    const st = hearingState(person('me', 20.5, 5.5), [person('b', 20.5 + 3.8, 5.5)], new Set(['b']));
    expect(st).toMatchObject({ kind: 'ring', strength: 'strong' });
    if (st.kind === 'ring') {
      expect(st.radius).toBeGreaterThanOrEqual(4.3);
      expect(st.radius).toBeLessThanOrEqual(MAX_RING_RADIUS);
    }
    const far = hearingState(person('me', 20.5, 5.5), [person('b', 20.5 + 9, 5.5)], new Set(['b']));
    expect(far).toMatchObject({ kind: 'ring', radius: MAX_RING_RADIUS });
  });

  it('is neither strong nor faint through a wall, where the server makes no link', () => {
    // Same distance 2, but a wall row lies between these two on the default map.
    expect(hearingState(person('me', 3.5, 17.5), [person('b', 3.5, 19.5)])).toEqual({ kind: 'none' });
  });

  it('shows a faint ring for an unlinked person within 3 tiles in line of sight', () => {
    expect(hearingState(floor, [person('b', 22.5, 5.5)])).toEqual({ kind: 'ring', strength: 'faint', radius: RING_RADIUS });
  });

  it('ignores a linked id that is not among the people given', () => {
    expect(hearingState(floor, [], new Set(['ghost']))).toEqual({ kind: 'none' });
  });

  it('does not throw and shows nothing when you have no status yet (the join-screen backdrop)', () => {
    const stub: HearingPerson = { id: 'local', x: 20.5, y: 5.5 };
    expect(hearingState(stub, [person('b', 21.5, 5.5)])).toEqual({ kind: 'none' });
  });

  it('skips people who have no status', () => {
    expect(hearingState(floor, [{ id: 'b', x: 21.5, y: 5.5 }])).toEqual({ kind: 'none' });
  });

  it('shows nothing past twice the talking range', () => {
    expect(hearingState(floor, [person('b', 20.5 + NEAR_RANGE + 0.5, 5.5)])).toEqual({ kind: 'none' });
  });

  it('draws the circle a little past the talking range so a person at the link distance is inside it', () => {
    expect(RING_RADIUS).toBe(TALK_RANGE + 0.5);
  });

  it('ignores someone whose status blocks conversations', () => {
    for (const status of [{ kind: 'dnd' as const }, { kind: 'available' as const, preset: 'focus' as const }, { kind: 'available' as const, preset: 'lunch' as const }]) {
      expect(hearingState(floor, [person('b', 21.5, 5.5, status)])).toEqual({ kind: 'none' });
    }
  });

  it('counts someone who is busy or in a meeting', () => {
    expect(hearingState(floor, [person('b', 21.5, 5.5, { kind: 'busy' })])).toMatchObject({ kind: 'ring' });
    expect(hearingState(floor, [person('b', 21.5, 5.5, { kind: 'available', preset: 'meeting' })])).toMatchObject({ kind: 'ring' });
  });

  it('shows nothing when you yourself are not taking conversations', () => {
    expect(hearingState(person('me', 20.5, 5.5, { kind: 'dnd' }), [person('b', 21.5, 5.5)])).toEqual({ kind: 'none' });
  });

  it('does not count someone inside a meeting room, who cannot hear the open floor', () => {
    // Open floor at (14.5, 5.5); Meeting Room A is x 1..12.
    expect(hearingState(person('me', 14.5, 5.5), [person('b', 12.5, 5.5)])).toEqual({ kind: 'none' });
  });
});

describe('hearingState in a meeting room', () => {
  const inRoom = person('me', 3.5, 3.5);

  it('shows the room while someone else is in it', () => {
    expect(hearingState(inRoom, [person('b', 9.5, 6.5)])).toEqual({ kind: 'room', areaId: 'meet-a' });
  });

  it('gives the same room state every frame', () => {
    const b = person('b', 9.5, 6.5);
    expect(hearingState(inRoom, [b])).toBe(hearingState(inRoom, [b]));
  });

  it('shows nothing when you are alone in it', () => {
    expect(hearingState(inRoom, [])).toEqual({ kind: 'none' });
  });

  it('shows nothing when the only person near is outside the walls', () => {
    expect(hearingState(person('me', 12.5, 5.5), [person('b', 14.5, 5.5)])).toEqual({ kind: 'none' });
  });

  it('shows nothing when the only other person in the room has a blocking status', () => {
    expect(hearingState(inRoom, [person('b', 4.5, 3.5, { kind: 'dnd' })])).toEqual({ kind: 'none' });
  });

  it('does not count someone in the other meeting room', () => {
    expect(hearingState(inRoom, [person('b', 30.5, 4.5)])).toEqual({ kind: 'none' });
  });
});

describe('hearingState at a desk', () => {
  // desk-5-13 is in pod-1; a cubicle pod makes the desk its own call.
  const office = { cubiclePods: new Set(['pod-1']) };

  it('shows neither the ring nor the room when you sit in a cubicle desk', () => {
    expect(hearingState(person('me', 6.5, 12.5), [person('b', 7.5, 12.5)], new Set(['b']), office)).toEqual({ kind: 'none' });
  });

  it('does not count someone at a cubicle desk when you are on the open floor', () => {
    expect(hearingState(person('me', 6.5, 15.5), [person('b', 6.5, 12.5)], new Set(), office)).toEqual({ kind: 'none' });
  });
});

describe('easeToward', () => {
  it('reaches the target after the fade time and never overshoots', () => {
    expect(easeToward(0, 1, HEARING_FADE_MS)).toBe(1);
    expect(easeToward(0, 1, HEARING_FADE_MS * 5)).toBe(1);
    expect(easeToward(1, 0, HEARING_FADE_MS * 5)).toBe(0);
  });

  it('moves part of the way in a short frame, in either direction', () => {
    expect(easeToward(0, 1, HEARING_FADE_MS / 4)).toBeCloseTo(0.25);
    expect(easeToward(1, 0, HEARING_FADE_MS / 4)).toBeCloseTo(0.75);
  });

  it('stays put with no time passed or when already there', () => {
    expect(easeToward(0.4, 1, 0)).toBe(0.4);
    expect(easeToward(1, 1, 50)).toBe(1);
  });
});
