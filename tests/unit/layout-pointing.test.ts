import { describe, expect, it } from 'vitest';
import { parseLayoutWith } from '../../shared/catalog';
import { defaultLayout } from '../../shared/default-layout';
import { checkLayout } from '../../shared/layout-check';
import { mergeLayouts } from '../../shared/layout-merge';
import { cloneLayout, type Layout } from '../../shared/layout';
import { smallOffice } from './fixtures/layouts';

const parseRoom = (pointing: unknown) => {
  const raw = JSON.parse(JSON.stringify(smallOffice()));
  raw.rooms[0] = { ...raw.rooms[0], pointing };
  const r = parseLayoutWith(raw);
  if (!r.ok) throw new Error(r.errors.join());
  return r.layout.rooms[0];
};

describe('Room.pointing', () => {
  it('is kept only when exactly true', () => {
    expect(parseRoom(true).pointing).toBe(true);
    for (const v of [false, undefined, null, 'yes', 'true', 1, {}, []]) expect('pointing' in parseRoom(v)).toBe(false);
  });

  it('leaves a layout without it unchanged', () => {
    const l = smallOffice();
    const parsed = parseLayoutWith(JSON.parse(JSON.stringify(l)));
    expect(parsed.ok && parsed.layout).toEqual(l);
    expect(l.rooms.every((r) => !('pointing' in r))).toBe(true);
  });

  it('survives a merge', () => {
    const base = smallOffice();
    const mine: Layout = cloneLayout(base);
    mine.rooms[0].pointing = true;
    const { merged, clashes } = mergeLayouts(base, base, mine);
    expect(clashes).toEqual([]);
    expect(merged.rooms.find((r) => r.id === mine.rooms[0].id)?.pointing).toBe(true);
  });

  it('is set on Meeting Room B only in the shipped default layout', () => {
    expect(defaultLayout().rooms.filter((r) => r.pointing).map((r) => r.id)).toEqual(['meet-b']);
  });
});

describe('checkLayout: jam-and-pointing', () => {
  it('refuses a room that is both a Jam Room and a Pointing Room, outlining its tiles', () => {
    const l = smallOffice();
    l.rooms[0] = { ...l.rooms[0], jam: true, pointing: true };
    const problems = checkLayout(l).filter((p) => p.code === 'jam-and-pointing');
    expect(problems).toHaveLength(1);
    expect(problems[0].message).toBe('A room can be a Jam Room or a Pointing Room, not both.');
    const [x0, y0] = l.rooms[0].rects[0];
    expect(problems[0].tiles).toContainEqual([x0, y0]);
  });

  it('accepts either flag alone', () => {
    for (const flags of [{ jam: true }, { pointing: true }]) {
      const l = smallOffice();
      l.rooms[0] = { ...l.rooms[0], ...flags };
      expect(checkLayout(l)).toEqual([]);
    }
  });
});
