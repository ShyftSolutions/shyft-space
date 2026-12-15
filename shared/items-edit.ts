// Changing an item that is already placed (specs/004-furniture-studio/research.md R9). Pure: given the layout and the old
// and new look of one item, every placed copy that cannot take the new footprint or kind, or would wall off the spawn point
// or a room with it, is pinned to the old version (`v`), so nobody's layout is broken by someone else's edit.
import { currentCatalog, itemAt, type Catalog, type CatalogItem } from './catalog';
import { NO_WALL, rotFootprint, type Layout, type PlacedObject } from './layout';
import { checkLayout } from './layout-check';

const EPS = 1e-6;
const sameFootprint = (a: CatalogItem, b: CatalogItem) => Math.abs(a.footprint[0] - b.footprint[0]) < EPS && Math.abs(a.footprint[1] - b.footprint[1]) < EPS;

/** The older versions placed copies are pinned to, as `<kind>@<version>`. */
export function pinnedVersions(layout: Layout): Set<string> {
  const out = new Set<string>();
  for (const o of layout.objects) if (o.v !== undefined) out.add(`${o.kind}@${o.v}`);
  return out;
}

/** A copy's place on the floor, in tiles. */
type Rect = { x: number; y: number; w: number; d: number };
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.d && b.y < a.y + a.d;

/**
 * Which of the copies `ids` must keep the look `prev`, because with `next` they would block the spawn point, or cut off a room
 * or a desk, that `checkLayout` finds nothing wrong with now. All are looked at together first, and in ever smaller groups
 * only when that finds something, so the copies that do no harm are cleared in a few looks however many there are.
 */
function wallsOff(layout: Layout, kind: string, prev: CatalogItem, next: CatalogItem, ids: readonly string[], catalog: Catalog): string[] {
  // Copies in the old look go by a name of their own: the old version is not kept anywhere yet.
  const oldKind = `${kind}@${prev.version}`;
  const both = new Map(catalog).set(kind, next).set(oldKind, prev);
  const isCopy = (o: PlacedObject) => o.kind === kind && o.v === undefined;
  const problems = (objects: PlacedObject[], taking: ReadonlySet<string>): string[] =>
    checkLayout({ ...layout, objects: objects.map((o) => (isCopy(o) && !taking.has(o.id) ? { ...o, kind: oldKind } : o)) }, both)
      .filter((p) => p.code === 'spawn-blocked' || p.code === 'unreachable')
      .map((p) => JSON.stringify(p));

  let known: Set<string> | undefined;
  const already = (): Set<string> => {
    const none = new Set<string>();
    // While the spawn point is blocked nothing is said about the rooms. So that a copy may still move off it, the rooms are
    // looked at without the copies that stand there.
    const { x, y } = layout.spawn;
    const onSpawn = (o: PlacedObject) => {
      const [w, d] = rotFootprint(prev.footprint, o.rot);
      return isCopy(o) && overlaps({ x: o.x, y: o.y, w, d }, { x, y, w: 1, d: 1 });
    };
    return new Set([...problems(layout.objects, none), ...problems(layout.objects.filter((o) => !onSpawn(o)), none)]);
  };
  const harmful = (taking: ReadonlySet<string>) => {
    const found = problems(layout.objects, taking);
    return found.length > 0 && found.some((p) => !(known ??= already()).has(p));
  };

  let taking = new Set<string>();
  const keep: string[] = [];
  const settle = (group: readonly string[]) => {
    if (!group.length) return;
    const more = new Set([...taking, ...group]);
    if (!harmful(more)) taking = more;
    else if (group.length === 1) keep.push(group[0]);
    else {
      const half = group.length >> 1;
      settle(group.slice(0, half));
      settle(group.slice(half));
    }
  };
  settle(ids);
  return keep;
}

/**
 * Pins the copies of `kind` that cannot take `next`. `prev` is how they look now (at `prev.version`); `catalog` has every
 * other object. Returns the new layout and how many copies were pinned. A copy already pinned stays as it is.
 */
export function pinMisfits(
  layout: Layout,
  kind: string,
  prev: CatalogItem,
  next: CatalogItem,
  catalog: Catalog = currentCatalog(),
): { layout: Layout; pinned: number } {
  // An item that desk items stand on can also stop being something they can stand on (it left the Desks group).
  const losesSurface = prev.surface !== undefined && next.surface === undefined;
  const reshaped = prev.kind !== next.kind || !sameFootprint(prev, next) || losesSurface;
  const canWallOff = next.blocks && (reshaped || !prev.blocks);
  if (!reshaped && !canWallOff) return { layout, pinned: 0 };
  const copies = layout.objects.filter((o) => o.kind === kind && o.v === undefined);
  if (!copies.length) return { layout, pinned: 0 };

  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < layout.w && y < layout.h;
  const wallAt = (x: number, y: number) => !inside(x, y) || (layout.walls[y * layout.w + x] ?? NO_WALL) !== NO_WALL;
  /** The copies that fit in the new look, looked at one after the other, when those in `keep` stay as they are. */
  const fitting = (keep: ReadonlySet<string>): string[] => {
    // What stands on the floor and takes tiles, as it is now (copies of this item at their old size until they are decided).
    const floorRects = new Map<string, Rect>();
    for (const o of layout.objects) {
      const item = o.kind === kind && o.v === undefined ? prev : itemAt(o.kind, o.v, catalog);
      if (!item || item.kind !== 'floor') continue;
      const [w, d] = rotFootprint(item.footprint, o.rot);
      floorRects.set(o.id, { x: o.x, y: o.y, w, d });
    }

    const fits = (o: PlacedObject): boolean => {
      if (!reshaped) return true; // it takes the same tiles as before
      if (prev.kind !== next.kind) return false; // a copy cannot change what it is
      if (losesSurface && layout.objects.some((q) => q.on === o.id)) return false; // keep the desk its items stand on
      if (next.kind === 'floor' || next.kind === 'floorart') {
        const [w, d] = rotFootprint(next.footprint, o.rot);
        for (let y = o.y; y < o.y + d; y++) for (let x = o.x; x < o.x + w; x++) if (wallAt(x, y)) return false;
        if (next.kind === 'floor') {
          const mine = { x: o.x, y: o.y, w, d };
          for (const [id, r] of floorRects) if (id !== o.id && overlaps(mine, r)) return false;
        }
        return true;
      }
      if (next.kind === 'deskitem') {
        const host = layout.objects.find((h) => h.id === o.on);
        const hostItem = host && itemAt(host.kind, host.v, catalog);
        if (!host || !hostItem || !o.at) return false;
        const [iw, id] = rotFootprint(next.footprint, o.rot);
        return o.at[0] + iw <= hostItem.footprint[0] + EPS && o.at[1] + id <= hostItem.footprint[1] + EPS;
      }
      return true; // wall decor: the face and the wall are the same whatever its size
    };

    const taking: string[] = [];
    for (const o of copies) {
      if (keep.has(o.id) || !fits(o)) continue;
      taking.push(o.id);
      if (next.kind !== 'floor') continue;
      const [w, d] = rotFootprint(next.footprint, o.rot);
      floorRects.set(o.id, { x: o.x, y: o.y, w, d });
    }
    return taking;
  };

  // A copy that must stay as it is takes its old tiles again, so the others are fitted anew around it.
  const keep = new Set<string>();
  let taking = fitting(keep);
  while (canWallOff) {
    const harmful = wallsOff(layout, kind, prev, next, taking, catalog);
    if (!harmful.length) break;
    for (const id of harmful) keep.add(id);
    taking = fitting(keep);
  }
  if (taking.length === copies.length) return { layout, pinned: 0 };
  const takes = new Set(taking);
  const pinnedIds = new Set(copies.filter((o) => !takes.has(o.id)).map((o) => o.id));
  return { layout: { ...layout, objects: layout.objects.map((o) => (pinnedIds.has(o.id) ? { ...o, v: prev.version } : o)) }, pinned: pinnedIds.size };
}
