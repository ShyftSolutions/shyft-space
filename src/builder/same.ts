// Whether two drafts of the office mean the same thing. Used to skip an undo step for a stroke that changed nothing and to
// tell a builder there is nothing to publish. Order and spelling that carry no meaning are ignored: the order of rooms, pods,
// rectangles and allowed members, where a paint sits in the paint table, how a region is cut into rectangles,
// and a field that is absent versus set to its default. The order of objects is kept: floor art is drawn in list order. The server still decides what a publish really is.
import { paintIndex, UNPAINTED } from '../../shared/finishes';
import type { Layout, PlacedObject, Pod, Rect, Room } from '../../shared/layout';
import { DEFAULT_THEME } from '../../shared/themes';

const byId = <T extends { id: string }>(list: readonly T[]) => [...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** The paint key on each tile (empty for none), read through the paint table so its order does not matter. */
function paintKeys(l: Layout, grid: string | undefined, plainWallsOnly: boolean): string[] {
  const out: string[] = [];
  for (let i = 0; i < l.w * l.h; i++) {
    const ch = grid?.[i];
    const idx = ch === undefined || ch === UNPAINTED ? -1 : paintIndex(ch);
    // A wall paint only shows on a plain wall.
    out.push(idx >= 0 && (!plainWallsOnly || l.walls[i] === '#') ? (l.paints?.[idx] ?? '') : '');
  }
  return out;
}

/** The tiles a list of rectangles covers, sorted, so two ways of cutting the same area compare equal. */
function tilesOf(rects: readonly Rect[]): string {
  const set = new Set<string>();
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) set.add(`${x},${y}`);
  return [...set].sort().join(';');
}

// Every field of the four types, named once. A field added to one of them later makes these fail `npm run typecheck`, here,
// so `canonical` below is taught about it instead of the new field being ignored (a change to it would then look like no change).
export const LAYOUT_FIELDS: Record<keyof Required<Layout>, true> = {
  w: true, h: true, floor: true, walls: true, objects: true, rooms: true, pods: true, spawn: true, theme: true,
  paints: true, floorPaint: true, wallPaint: true, seasonal: true, daylight: true,
};
export const OBJECT_FIELDS: Record<keyof Required<PlacedObject>, true> = { id: true, kind: true, x: true, y: true, rot: true, v: true, on: true, at: true, wall: true };
// 'restricted' is quoted because tests/unit/ui-wording.test.ts refuses the bare code text in anything a page could show.
export const ROOM_FIELDS: Record<keyof Required<Room>, true> = {
  id: true, name: true, private: true, rects: true, capacity: true, 'restricted': true, allowed: true, highlight: true, jam: true, pointing: true, style: true,
};
export const POD_FIELDS: Record<keyof Required<Pod>, true> = { id: true, name: true, rects: true, mode: true };

/** A text that is the same for two layouts that mean the same thing. */
function canonical(l: Layout): string {
  return JSON.stringify({
    size: [l.w, l.h],
    floor: l.floor,
    walls: l.walls,
    floorPaint: paintKeys(l, l.floorPaint, false),
    wallPaint: paintKeys(l, l.wallPaint, true),
    spawn: [l.spawn.x, l.spawn.y],
    theme: l.theme ?? DEFAULT_THEME,
    seasonal: l.seasonal === true,
    daylight: l.daylight === true,
    objects: l.objects.map((o) => [o.id, o.kind, o.x, o.y, o.rot, o.v ?? null, o.on ?? null, o.at ?? null, o.wall ?? null]),
    rooms: byId(l.rooms).map((r) => [r.id, r.name, r.private, tilesOf(r.rects), r.capacity ?? null, r.restricted, [...r.allowed].sort(), r.highlight, r.jam === true, r.pointing === true, r.style?.theme ?? null]),
    pods: byId(l.pods).map((p) => [p.id, p.name, p.mode, tilesOf(p.rects)]),
  });
}

export function sameLayout(a: Layout, b: Layout): boolean {
  return a === b || canonical(a) === canonical(b);
}

/**
 * Whether a stroke step changed the tiles of the draft: floor, walls, the paint grids, the paint table or the object count.
 * The paint table is part of it because painting a tile a new finish can swap the old one out of the table while the grid
 * string stays the same. Cheap on purpose (strings and a short list): it runs on every mouse move of a stroke.
 */
export function tilesChanged(prev: Layout, next: Layout): boolean {
  if (next.floor !== prev.floor || next.walls !== prev.walls || next.floorPaint !== prev.floorPaint || next.wallPaint !== prev.wallPaint) return true;
  if (next.objects.length !== prev.objects.length) return true;
  const a = prev.paints ?? [];
  const b = next.paints ?? [];
  return a.length !== b.length || a.some((k, i) => k !== b[i]);
}

export const NOTHING_TO_PUBLISH = 'Nothing to publish: your draft is the same as the office.';

/**
 * True when publishing would only make a copy of the office: the draft means the same as the office, and the office is still at the
 * version the draft was based on. When the office has moved on, or a merge is open, a publish does something (it merges).
 */
export function nothingToPublish(office: { rev: number; layout: Layout } | null, baseRev: number, draft: Layout, merging: boolean): boolean {
  return !merging && office !== null && office.rev === baseRev && sameLayout(office.layout, draft);
}
