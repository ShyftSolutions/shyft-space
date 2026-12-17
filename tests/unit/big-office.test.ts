import { describe, expect, it } from 'vitest';
import { GEAR, arenaSpawns, castShot } from '../../shared/arena';
import { bigOfficeLayout } from '../../shared/big-office';
import { builtInCatalog, parseLayoutWith } from '../../shared/catalog';
import { checkLayout } from '../../shared/layout-check';
import { compileWorld, type World } from '../../shared/world';

const catalog = builtInCatalog();
const layout = bigOfficeLayout(catalog);
const world = compileWorld(layout, catalog);
const at = (x: number, y: number) => y * world.w + x;
const tileOf = (p: { x: number; y: number }) => ({ x: Math.floor(p.x), y: Math.floor(p.y) });

/** Every tile that can be walked to from `from`, with some extra tiles closed. */
function reach(w: World, from: { x: number; y: number }, closed: (x: number, y: number) => boolean = () => false): Set<number> {
  const seen = new Set([at(from.x, from.y)]);
  for (const k of seen) {
    const x = k % w.w, y = (k - x) / w.w;
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      if (nx >= 0 && ny >= 0 && nx < w.w && ny < w.h && !w.block[at(nx, ny)] && !closed(nx, ny)) seen.add(at(nx, ny));
    }
  }
  return seen;
}
const open = [...world.block].flatMap((b, i) => (b ? [] : [{ x: i % world.w, y: Math.floor(i / world.w) }]));

describe('the big office', () => {
  it('has nothing for the builder to complain about, and reads back as the same layout', () => {
    expect(checkLayout(layout, catalog)).toEqual([]);
    expect(parseLayoutWith(JSON.parse(JSON.stringify(layout)), catalog)).toEqual({ ok: true, layout });
    expect([layout.w, layout.h]).toEqual([72, 48]);
  });

  it('can be walked everywhere from the spawn: every room, every desk and every open tile', () => {
    const seen = reach(world, layout.spawn);
    for (const a of world.areas) expect(a.rects.some(([x0, y0, x1, y1]) => open.some((t) => t.x >= x0 && t.x <= x1 && t.y >= y0 && t.y <= y1 && seen.has(at(t.x, t.y)))), a.name).toBe(true);
    for (const d of world.desks) expect(seen.has(at(d.seat.x, d.seat.y)), d.id).toBe(true);
    expect(open.filter((t) => !seen.has(at(t.x, t.y)))).toEqual([]);
  });

  it('has 32 desks with a full 3x3 space each, one Jam Room and one Pointing Room', () => {
    expect(world.desks).toHaveLength(32);
    for (const d of world.desks) expect(d.tiles, d.id).toHaveLength(9);
    expect(layout.rooms.filter((r) => r.jam).map((r) => r.id)).toEqual(['kitchen']);
    expect(layout.rooms.filter((r) => r.pointing).map((r) => r.id)).toEqual(['pointing']);
  });

  const spawns = arenaSpawns(world)!;

  it('starts the teams in the library and the games corner, five free tiles each', () => {
    for (const [team, room] of [['blue', 'library'], ['orange', 'games']] as const) {
      const [x0, y0, x1, y1] = layout.rooms.find((r) => r.id === room)!.rects[0];
      expect(new Set(spawns[team].map((p) => `${p.x},${p.y}`)).size).toBe(5);
      for (const p of spawns[team].map(tileOf)) {
        expect(world.block[at(p.x, p.y)]).toBe(0);
        expect(p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1, `${team} at ${p.x},${p.y}`).toBe(true);
      }
    }
    expect(Math.hypot(spawns.blue[0].x - spawns.orange[0].x, spawns.blue[0].y - spawns.orange[0].y)).toBeGreaterThan(75);
  });

  it('joins the two sides by four separate ways, none of them through a private room', () => {
    const priv = (x: number, y: number) => world.areas.some((a) => a.private && a.rects.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1));
    // Where each way crosses the middle column: kitchen, top of the plaza, bottom of the plaza, lobby.
    for (const [y0, y1] of [[1, 9], [10, 17], [30, 36], [37, 46]]) {
      const seen = reach(world, tileOf(spawns.blue[0]), (x, y) => priv(x, y) || (x === 35 && (y < y0 || y > y1)));
      expect(seen.has(at(tileOf(spawns.orange[0]).x, tileOf(spawns.orange[0]).y)), `rows ${y0} to ${y1}`).toBe(true);
    }
  });

  it('gives every private room one way in, so nobody runs through a meeting', () => {
    for (const a of world.areas.filter((r) => r.private)) {
      const inside = (x: number, y: number) => a.rects.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
      const doors = open.filter((t) => !inside(t.x, t.y) && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => inside(t.x + dx, t.y + dy)));
      expect(doors.length, a.name).toBeGreaterThanOrEqual(1);
      expect(doors.length, a.name).toBeLessThanOrEqual(2);
      expect(Math.max(...doors.map((t) => t.x)) - Math.min(...doors.map((t) => t.x)), a.name).toBeLessThanOrEqual(1);
      expect(new Set(doors.map((t) => t.y)).size, a.name).toBe(1);
    }
  });

  it('has no shot right across the map', () => {
    const gear = { ...GEAR.stapler, range: 200, spread: 0 };
    let longest = 0;
    for (const t of open) {
      for (let k = 0; k < 180; k++) {
        const from = { x: t.x + 0.5, y: t.y + 0.5 };
        const [ray] = castShot(world, from, [], (k * Math.PI) / 90, gear, () => 0.5);
        longest = Math.max(longest, Math.hypot(ray.x1 - from.x, ray.y1 - from.y));
      }
    }
    expect(longest).toBeLessThan(46);
  });
});
