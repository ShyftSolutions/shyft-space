import { describe, expect, it } from 'vitest';
import { checkLayout, MAX_SHARED_TILES, type Problem } from '../../shared/layout-check';
import type { Layout, Rect } from '../../shared/layout';
import { emptyLayout, withPod, withRoom } from './fixtures/layouts';

// Which tiles two rooms or pods share. `slowTiles` is the plain way (every rectangle of one against every rectangle of the
// other): it says what the answer is, and costs far too much for a room of thousands of rectangles.
function slowTiles(a: Rect[], b: Rect[]): [number, number][] {
  const out = new Map<string, [number, number]>();
  for (const p of a) {
    for (const q of b) {
      for (let y = Math.max(p[1], q[1]); y <= Math.min(p[3], q[3]); y++) {
        for (let x = Math.max(p[0], q[0]); x <= Math.min(p[2], q[2]); x++) out.set(`${x},${y}`, [x, y]);
      }
    }
  }
  return [...out.values()];
}

function slowOverlaps(l: Layout): Problem[] {
  const out: Problem[] = [];
  const add = (code: Problem['code'], message: string, tiles: [number, number][]) => {
    if (tiles.length) out.push({ code, message, tiles });
  };
  l.rooms.forEach((a, i) => l.rooms.slice(i + 1).forEach((b) => {
    if (a.private === b.private) add('room-overlap', `${a.name} and ${b.name} overlap.`, slowTiles(a.rects, b.rects));
  }));
  l.pods.forEach((a, i) => {
    l.pods.slice(i + 1).forEach((b) => add('pod-overlap', `${a.name} and ${b.name} overlap.`, slowTiles(a.rects, b.rects)));
    for (const r of l.rooms) if (r.private) add('pod-in-private-room', `${a.name} overlaps the private room ${r.name}.`, slowTiles(a.rects, r.rects));
  });
  return out;
}
const overlaps = (l: Layout) => checkLayout(l).filter((p) => ['room-overlap', 'pod-overlap', 'pod-in-private-room'].includes(p.code));

/** A small repeatable random number source. */
function random(seed: number) {
  return (n: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % n;
  };
}

describe('overlapping rooms and pods', () => {
  it('gives the same problems, with the same tiles in the same order, as comparing every two rectangles', () => {
    let found = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const r = random(seed);
      // A third of them reach past the edges of the office, or are written back to front: not parsed, so anything goes.
      const wild = seed % 3 === 0;
      const rect = (): Rect => {
        const x = wild ? r(24) - 4 : r(16), y = wild ? r(20) - 4 : r(12);
        const w = wild ? r(8) - 1 : Math.min(r(7), 15 - x), h = wild ? r(8) - 1 : Math.min(r(7), 11 - y);
        return [x, y, x + w, y + h];
      };
      const rects = () => Array.from({ length: r(6) }, rect);
      let l = emptyLayout();
      for (let i = 0; i < 5; i++) l = withRoom(l, { id: `r${i}`, name: `R${i}`, private: r(2) === 0, rects: rects() });
      for (let i = 0; i < 3; i++) l = withPod(l, { id: `p${i}`, name: `P${i}`, rects: rects() });
      const want = slowOverlaps(l);
      found += want.length;
      expect(overlaps(l), `seed ${seed}`).toEqual(want);
    }
    expect(found).toBeGreaterThan(500);
  });

  it('checks rooms of thousands of office-sized rectangles without holding everyone up', () => {
    const layout = (n: number) => {
      let l = emptyLayout(40, 30);
      const full: Rect = [0, 0, l.w - 1, l.h - 1];
      for (const id of ['r1', 'r2']) l = withRoom(l, { id, rects: Array.from({ length: n }, (): Rect => [...full]) });
      return l;
    };
    const ms = (l: Layout) => {
      const t0 = performance.now();
      const tiles = overlaps(l)[0].tiles;
      expect(tiles).toHaveLength(40 * 30);
      return performance.now() - t0;
    };
    // Every two rectangles: many seconds for 400, minutes for 2,000. On a tile grid: a few ms, so the limit is wide.
    expect(ms(layout(400))).toBeLessThan(2000);
    expect(ms(layout(2000))).toBeLessThan(2000);
  }, 60_000);

  it('lists every overlap of an office full of office-sized rooms and pods, each with a tile to find it by, in an answer of bounded size', () => {
    let l = emptyLayout(100, 100);
    const full = (): Rect[] => [[0, 0, 99, 99]];
    for (let i = 0; i < 50; i++) l = withRoom(l, { id: `r${i}`, name: `R${i}`, private: true, rects: full() });
    for (let i = 0; i < 30; i++) l = withPod(l, { id: `p${i}`, name: `P${i}`, rects: full() });
    const all = checkLayout(l);
    const found = all.filter((p) => ['room-overlap', 'pod-overlap', 'pod-in-private-room'].includes(p.code));
    expect(found).toHaveLength((50 * 49) / 2 + (30 * 29) / 2 + 50 * 30); // 3,160
    expect(new Set(found.map((p) => p.message)).size).toBe(3160);
    expect(found.every((p) => p.tiles.length >= 1)).toBe(true);
    expect(found[0].tiles).toHaveLength(100 * 100); // below the limit: every tile, as ever
    expect(found.at(-1)!.tiles).toHaveLength(1);
    const named = all.reduce((n, p) => n + p.tiles.length, 0);
    expect(named).toBeGreaterThanOrEqual(MAX_SHARED_TILES);
    expect(named).toBeLessThanOrEqual(MAX_SHARED_TILES + all.length);
  });

  it('past the limit still says nothing about rooms that share no tile, and names a tile both have for those that do', () => {
    let l = emptyLayout(100, 100);
    // Six rooms over the whole office use the limit up (15 pairs of 10,000 tiles); the pods come after them.
    for (let i = 0; i < 6; i++) l = withRoom(l, { id: `r${i}`, name: `R${i}`, private: false, rects: [[0, 0, 99, 99]] });
    l = withPod(l, { id: 'a', name: 'A', rects: [[1, 1, 4, 4], [10, 10, 12, 12]] });
    l = withPod(l, { id: 'b', name: 'B', rects: [[11, 11, 14, 14]] });
    l = withPod(l, { id: 'c', name: 'C', rects: [[50, 50, 52, 52]] });
    expect(overlaps(l).filter((p) => p.code === 'pod-overlap')).toEqual([{ code: 'pod-overlap', message: 'A and B overlap.', tiles: [[11, 11]] }]);
  });
});
