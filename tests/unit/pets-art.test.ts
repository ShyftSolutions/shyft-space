import { describe, expect, it } from 'vitest';
import { PET_KINDS, type PetColor, type PetKind, type PetPoseName } from '../../shared/pets';
import { paintPet } from '../../src/pets-art';
import { fakeCtx, pixelHash } from './paint-helpers';

const DIRS = ['left', 'down', 'up'] as const;
const POSES: PetPoseName[] = ['walk', 'sit', 'look', 'sleep'];
const draw = (kind: PetKind, color: number, dir: (typeof DIRS)[number], pose: PetPoseName, frame = 0) => {
  const { c, ctx } = fakeCtx(32, 32);
  paintPet(ctx, kind, color as PetColor, dir, pose, frame);
  return c.data;
};
/** How many pixels are nearly white. */
const white = (d: Uint32Array) => d.filter((v) => (v & 255) > 225 && ((v >> 8) & 255) > 225 && ((v >> 16) & 255) > 225).length;
const shape = (d: Uint32Array) => d.map((v) => (v ? 1 : 0));

describe('pet pictures', () => {
  it('draws every color of every kind in its own way', () => {
    for (const kind of Object.keys(PET_KINDS) as PetKind[]) {
      const seen = new Set(PET_KINDS[kind].colors.map((_, i) => pixelHash(draw(kind, i, 'down', 'sit'))));
      expect(seen.size).toBe(PET_KINDS[kind].colors.length);
    }
  });

  it('shows white on a tuxedo cat from every side and in every pose, in the shape of any other cat', () => {
    for (const dir of DIRS) for (const pose of POSES) for (const frame of [0, 1]) {
      const tux = draw('cat', 3, dir, pose, frame), black = draw('cat', 2, dir, pose, frame);
      expect(white(tux), `${dir} ${pose}`).toBeGreaterThanOrEqual(8);
      expect(white(black)).toBe(0);
      expect(shape(tux), `${dir} ${pose}`).toEqual(shape(black));
    }
  });

  it('draws a color it does not know as the first one', () => {
    for (const kind of Object.keys(PET_KINDS) as PetKind[]) expect(draw(kind, 99, 'down', 'sit')).toEqual(draw(kind, 0, 'down', 'sit'));
  });
});
