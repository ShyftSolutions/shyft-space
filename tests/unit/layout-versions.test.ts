import { afterEach, describe, expect, it } from 'vitest';
import { parseEditedLayout, parseLayoutWith, setStudioItems, type StudioRecord } from '../../shared/catalog';
import type { ItemDefinition, Kind } from '../../shared/items';
import type { PlacedObject } from '../../shared/layout';
import { itemDef, part } from './fixtures/items';
import { emptyLayout, withObject } from './fixtures/layouts';

afterEach(() => setStudioItems([]));

const wide = (w: number, kind: Kind = 'floor') => itemDef(kind, { footprint: [w, 1], parts: [part({ w, d: 1, h: 0.05 })] });
const record = (def: ItemDefinition, version: number): StudioRecord => ({ id: 'thing', def, by: 'Tester', version });

/** Version 2 of one item is in use, and version 1 is kept for the copies pinned to it. */
const changed = (old: ItemDefinition, now: ItemDefinition) => setStudioItems([record(now, 2)], [record(old, 1)]);

/** A 16×12 office with one copy of that item; (14, 5) leaves room for two tiles to the east edge. */
const office = (over: Partial<PlacedObject> = {}) => withObject(emptyLayout(), { id: 'copy', kind: 'item:thing', x: 14, y: 5, rot: 0, ...over });

const OUTSIDE = { ok: false, errors: ['object-outside: copy'] };

describe.each([
  ['parseLayoutWith', parseLayoutWith],
  ['parseEditedLayout', parseEditedLayout],
])('%s measures a placed copy at the version it is pinned to', (_name, parse) => {
  it('accepts a copy pinned to a small version at the edge, though the item is wider now', () => {
    changed(wide(1), wide(3));
    const l = office({ v: 1 });
    expect(parse(l)).toEqual({ ok: true, layout: l });
  });

  it('refuses the same copy with no pin, or pinned to a version that is not kept', () => {
    changed(wide(1), wide(3));
    expect(parse(office())).toEqual(OUTSIDE);
    expect(parse(office({ v: 2 }))).toEqual(OUTSIDE);
    expect(parse(office({ v: 7 }))).toEqual(OUTSIDE);
    for (const v of [0, -1, 1.5, '1']) expect(parse(office({ v: v as number }))).toEqual(OUTSIDE);
  });

  it('refuses a copy pinned to a wide version that reaches outside, though the item is small now', () => {
    changed(wide(3), wide(1));
    expect(parse(office({ v: 1 }))).toEqual(OUTSIDE);
    expect(parse(office()).ok).toBe(true);
  });

  it('refuses a copy pinned to a version that was floor art and reaches outside', () => {
    changed(wide(2, 'floorart'), wide(1));
    expect(parse(office({ x: 15, v: 1 }))).toEqual(OUTSIDE);
  });

  it('refuses a copy pinned to a version that hung on a wall when its tile is outside', () => {
    changed(itemDef('wall'), wide(1));
    expect(parse(office({ x: 16, v: 1 }))).toEqual(OUTSIDE);
  });

  it('reads the place of a copy pinned to a version that stood on desks as 0,0, whatever was sent', () => {
    changed(itemDef('deskitem'), wide(1));
    const parsed = parse(office({ x: 1_000_000, y: -1_000_000, v: 1 }));
    expect(parsed).toEqual({ ok: true, layout: office({ x: 0, y: 0, v: 1 }) });
  });
});
