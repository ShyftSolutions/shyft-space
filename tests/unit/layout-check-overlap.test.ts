import { describe, expect, it } from 'vitest';
import { checkLayout, type Problem } from '../../shared/layout-check';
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
});
