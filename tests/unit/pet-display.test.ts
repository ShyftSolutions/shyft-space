// How a pet is shown (src/pet-display.ts): steps only while it walks, keeps facing the way it last walked, glides
// instead of jumping, and has a size per kind. Where the pet really is stays with shared/pets.ts.
import { describe, expect, it } from 'vitest';
import type { PetPose } from '../../shared/pets';
import { EASE_SPEED, PLANT_SIZE, PetDisplay, SNAP_TILES, petSize } from '../../src/pet-display';

const at = (x: number, y: number, pose: PetPose['pose'] = 'sit', a = 0): PetPose => ({ x, y, a, pose });

describe('the step frame', () => {
  it('alternates while walking', () => {
    const d = new PetDisplay();
    const steps = new Set<number>();
    for (let t = 0; t <= 1000; t += 16) steps.add(d.update(at(5 + t / 1000, 5, 'walk'), t).step);
    expect([...steps].sort()).toEqual([0, 1]);
  });
  it('stays the same for two seconds of standing', () => {
    for (const pose of ['sit', 'look', 'sleep'] as const) {
      const d = new PetDisplay();
      d.update(at(5, 5, 'walk'), 0);
      const first = d.update(at(5, 5, pose), 200).step;
      for (let t = 216; t <= 2200; t += 16) expect(d.update(at(5, 5, pose), t).step).toBe(first);
      expect(d.pose).toBe(pose);
    }
  });
});

describe('the way it faces', () => {
  it('keeps the last walking angle when the idle pose turns', () => {
    const d = new PetDisplay();
    d.update(at(5, 5, 'walk', 1.2), 0);
    for (const a of [3, -2, 0.4]) expect(d.update(at(5, 5, 'look', a), 4000).a).toBe(1.2);
    expect(d.update(at(5.1, 5, 'walk', -0.5), 4016).a).toBe(-0.5);
  });
  it('starts with the first pose it is given', () => {
    expect(new PetDisplay().update(at(5, 5, 'sit', 2), 0).a).toBe(2);
  });
});

describe('the shown place', () => {
  it('is the pose itself when it moves normally', () => {
    const d = new PetDisplay();
    d.update(at(5, 5, 'walk'), 0);
    d.update(at(5.09, 5.02, 'walk'), 16);
    expect([d.x, d.y]).toEqual([5.09, 5.02]);
  });
  it('glides after a jump of more than a tile, walking the way it goes, and arrives', () => {
    const d = new PetDisplay();
    d.update(at(5, 5), 0);
    let prev = { x: 5, y: 5 };
    let arrived = 0;
    for (let t = 16; t <= 2000; t += 16) {
      d.update(at(5, 8), t);
      expect(Math.hypot(d.x - prev.x, d.y - prev.y)).toBeLessThanOrEqual((EASE_SPEED * 16) / 1000 + 1e-9);
      prev = { x: d.x, y: d.y };
      if (d.y === 8) {
        arrived = t;
        break;
      }
      expect(d.pose).toBe('walk');
      expect(d.a).toBeCloseTo(Math.PI / 2);
    }
    expect(arrived).toBeGreaterThanOrEqual(500); // 3 tiles at 6 tiles a second
    expect(arrived).toBeLessThan(540);
    expect(d.update(at(5, 8), arrived + 16).pose).toBe('sit');
  });
  it('follows a target that keeps moving while it glides', () => {
    const d = new PetDisplay();
    d.update(at(0, 0), 0);
    let t = 0, x = 2;
    for (; t < 3000 && d.x !== x; ) {
      t += 16;
      x += 0.0576; // an owner walking at 3.6 tiles a second
      d.update(at(x, 0, 'walk'), t);
    }
    expect(d.x).toBe(x);
  });
  it('goes straight there when the jump is across the office', () => {
    const d = new PetDisplay();
    d.update(at(5, 5), 0);
    d.update(at(5 + SNAP_TILES + 1, 5), 16);
    expect(d.x).toBe(5 + SNAP_TILES + 1);
  });
});

describe('sizes in first person', () => {
  it('has one per kind of pet, and plants keep theirs', () => {
    expect(petSize('cat')).toBe(0.62);
    expect(petSize('dog')).toBeCloseTo(0.62 * 1.15);
    expect(petSize('rabbit')).toBeCloseTo(0.62 * 0.85);
    expect(petSize('bird')).toBeCloseTo(0.62 * 0.85);
    expect(PLANT_SIZE).toBe(0.5);
  });
});
