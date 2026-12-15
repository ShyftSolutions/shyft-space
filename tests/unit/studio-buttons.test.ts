import { describe, expect, it } from 'vitest';
import { madeByIn, mineIn } from '../../src/items-client';
import { studioButtons } from '../../src/studio/model';

const base = { editing: true, canChange: true, busy: false, codes: [] as string[] };

describe('items-client helpers (pure lookups)', () => {
  const list = [
    { id: 'a', by: { name: 'Ana' }, mine: true },
    { id: 'b', by: { name: 'Ben' }, mine: false },
    { id: 'c', by: { name: 'Cy' } },
  ];
  it('mineIn is true only for a record the server marked mine', () => {
    expect(mineIn(list, 'a')).toBe(true);
    expect(mineIn(list, 'b')).toBe(false);
    expect(mineIn(list, 'c')).toBe(false);
  });
  it('mineIn is false for an unknown id', () => expect(mineIn(list, 'zzz')).toBe(false));
  it('madeByIn gives the maker name, or undefined when unknown', () => {
    expect(madeByIn(list, 'b')).toBe('Ben');
    expect(madeByIn(list, 'zzz')).toBeUndefined();
  });
});

describe('studioButtons', () => {
  it('a new design: Save is primary, copy is shown but disabled, no delete, no line', () => {
    const b = studioButtons({ ...base, editing: false, canChange: true });
    expect(b.saveLabel).toBe('Save');
    expect(b.save).toEqual({ shown: true, enabled: true, primary: true });
    expect(b.copy).toEqual({ shown: true, enabled: false, primary: false });
    expect(b.delete.shown).toBe(false);
    expect(b.madeBy).toBeNull();
  });

  it('the maker (canChange): Save changes primary, Save as copy and Delete item shown, no line', () => {
    const b = studioButtons({ ...base, maker: 'Ana' });
    expect(b.saveLabel).toBe('Save changes');
    expect(b.save).toEqual({ shown: true, enabled: true, primary: true });
    expect(b.copy).toEqual({ shown: true, enabled: true, primary: false });
    expect(b.delete).toEqual({ shown: true, enabled: true, primary: false });
    expect(b.madeBy).toBeNull();
  });

  it('an admin on someone else\'s item looks the same as the maker (canChange true)', () => {
    const b = studioButtons({ ...base, maker: 'Ana' });
    expect(b.save.shown && b.delete.shown).toBe(true);
    expect(b.madeBy).toBeNull();
  });

  it('another member: only Save as copy, primary, with the Made-by line', () => {
    const b = studioButtons({ ...base, canChange: false, maker: 'Ana' });
    expect(b.save.shown).toBe(false);
    expect(b.delete.shown).toBe(false);
    expect(b.copy).toEqual({ shown: true, enabled: true, primary: true });
    expect(b.madeBy).toBe('Made by Ana. Save a copy to make your own version.');
  });

  it('before the list has loaded (no maker known): copy-only bar without the line', () => {
    const b = studioButtons({ ...base, canChange: false });
    expect(b.save.shown).toBe(false);
    expect(b.delete.shown).toBe(false);
    expect(b.copy.primary).toBe(true);
    expect(b.madeBy).toBeNull();
  });

  it('busy disables save and copy but not delete', () => {
    const b = studioButtons({ ...base, busy: true });
    expect(b.save.enabled).toBe(false);
    expect(b.copy.enabled).toBe(false);
    expect(b.delete.enabled).toBe(true);
  });

  it('an invalid design disables save and copy (for the copy-only bar too)', () => {
    const b = studioButtons({ ...base, codes: ['name-empty'] });
    expect(b.save.enabled).toBe(false);
    expect(b.copy.enabled).toBe(false);
    const c = studioButtons({ ...base, canChange: false, maker: 'Ana', codes: ['name-empty'] });
    expect(c.copy.enabled).toBe(false);
    expect(c.copy.primary).toBe(true);
  });
});
