// A repaint of the top-down map (updateMapCanvas) must leave every tile outside the repainted area as it was: the repaint
// clips to the changed tiles and their neighbours, and anything painted outside that clip lands on furniture and walls
// the clipped pass cannot put back. Vitest runs in plain node, so the map is a small recording canvas that behaves as a
// browser canvas does here: fillRect, clearRect and drawImage obey the clip, putImageData ignores it.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { builtInCatalog } from '../../shared/catalog';
import type { Layout } from '../../shared/layout';
import { getWorld, setWorld } from '../../shared/map';
import { compileWorld } from '../../shared/world';
import { TILE } from '../../src/art';
import { Renderer2D, buildMapCanvas, updateMapCanvas } from '../../src/render2d';
import { withObject, withWall } from './fixtures/layouts';
import { tinyLayout, withPaint } from './paint-helpers';

/** The fake canvases made so far, so a test can see whether a map-sized one was built. */
const made: FakeCanvas[] = [];

function parseColor(s: string): [number, number, number, number] {
  let m = /^#([0-9a-f]{6})$/i.exec(s);
  if (m) { const n = parseInt(m[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255]; }
  m = /^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(s);
  if (m) return [+m[1], +m[2], +m[3], Math.round(+m[4] * 255)];
  throw new Error(`fake canvas does not know the color ${s}`);
}

/** RGBA pixels, packed like ImageData on a little-endian machine (ABGR in a Uint32). */
class FakeCanvas {
  width = 0;
  height = 0;
  private ctx: FakeCtx | undefined;
  constructor() { made.push(this); }
  getContext(): FakeCtx { return (this.ctx ??= new FakeCtx(this)); }
}

class FakeCtx {
  readonly px: Uint32Array;
  /** Pixels written since the last `resetWrites`. */
  readonly written = new Set<number>();
  imageSmoothingEnabled = true;
  private color: [number, number, number, number] = [0, 0, 0, 255];
  private clipMask: Uint8Array | null = null;
  private stack: (Uint8Array | null)[] = [];
  private path: [number, number, number, number][] = [];

  constructor(readonly canvas: FakeCanvas) {
    this.px = new Uint32Array(canvas.width * canvas.height);
  }

  set fillStyle(v: string) { this.color = parseColor(v); }
  resetWrites() { this.written.clear(); }

  private inClip(i: number) { return !this.clipMask || this.clipMask[i] === 1; }
  /** Source-over: what a canvas does when it draws a color with some see-through in it onto what is there. */
  private blend(i: number, r: number, g: number, b: number, a: number) {
    if (a === 0) return;
    const d = this.px[i], da = d >>> 24;
    if (a === 255 || da === 0) this.px[i] = ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
    else {
      const k = a / 255, mixc = (s: number, t: number) => Math.round(s * k + t * (1 - k));
      this.px[i] = (((a + Math.round(da * (1 - k))) << 24) | (mixc(b, (d >> 16) & 255) << 16) | (mixc(g, (d >> 8) & 255) << 8) | mixc(r, d & 255)) >>> 0;
    }
    this.written.add(i);
  }

  save() { this.stack.push(this.clipMask ? this.clipMask.slice() : null); }
  restore() { this.clipMask = this.stack.pop() ?? null; }
  beginPath() { this.path = []; }
  rect(x: number, y: number, w: number, h: number) { this.path.push([x, y, w, h]); }
  clip() {
    const { width: W, height: H } = this.canvas;
    const mask = new Uint8Array(W * H);
    for (const [x, y, w, h] of this.path) for (let yy = Math.max(0, y); yy < Math.min(H, y + h); yy++) for (let xx = Math.max(0, x); xx < Math.min(W, x + w); xx++) mask[yy * W + xx] = 1;
    if (this.clipMask) for (let i = 0; i < mask.length; i++) mask[i] &= this.clipMask[i];
    this.clipMask = mask;
  }

  fillRect(x: number, y: number, w: number, h: number) {
    const { width: W, height: H } = this.canvas;
    for (let yy = Math.max(0, y); yy < Math.min(H, y + h); yy++) {
      for (let xx = Math.max(0, x); xx < Math.min(W, x + w); xx++) if (this.inClip(yy * W + xx)) this.blend(yy * W + xx, ...this.color);
    }
  }
  clearRect(x: number, y: number, w: number, h: number) {
    const { width: W, height: H } = this.canvas;
    for (let yy = Math.max(0, y); yy < Math.min(H, y + h); yy++) {
      for (let xx = Math.max(0, x); xx < Math.min(W, x + w); xx++) if (this.inClip(yy * W + xx)) { this.px[yy * W + xx] = 0; this.written.add(yy * W + xx); }
    }
  }
  /** Whole-pixel copies only (source and destination the same size), which is all the map does. */
  drawImage(src: FakeCanvas, ...a: number[]) {
    const [sx, sy, sw, sh, dx, dy] = a.length === 2 ? [0, 0, src.width, src.height, a[0], a[1]] : a.length === 4 ? [0, 0, src.width, src.height, a[0], a[1]] : a;
    const { width: W, height: H } = this.canvas;
    const s = src.getContext().px;
    for (let yy = 0; yy < sh; yy++) {
      for (let xx = 0; xx < sw; xx++) {
        const tx = dx + xx, ty = dy + yy;
        if (tx < 0 || ty < 0 || tx >= W || ty >= H || !this.inClip(ty * W + tx)) continue;
        const p = s[(sy + yy) * src.width + sx + xx];
        this.blend(ty * W + tx, p & 255, (p >> 8) & 255, (p >> 16) & 255, p >>> 24);
      }
    }
  }
  /** Replaces the pixels (see-through ones too) and ignores the clip, as a browser does. */
  putImageData(img: { data: Uint8ClampedArray; width: number; height: number }, dx: number, dy: number, sx = 0, sy = 0, sw = img.width, sh = img.height) {
    const { width: W, height: H } = this.canvas;
    const s = new Uint32Array(img.data.buffer, img.data.byteOffset, img.data.byteLength / 4);
    for (let yy = 0; yy < sh; yy++) {
      for (let xx = 0; xx < sw; xx++) {
        const tx = dx + sx + xx, ty = dy + sy + yy;
        if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
        this.px[ty * W + tx] = s[(sy + yy) * img.width + sx + xx];
        this.written.add(ty * W + tx);
      }
    }
  }
}

const saved = { document: (globalThis as { document?: unknown }).document, ImageData: (globalThis as { ImageData?: unknown }).ImageData };
beforeAll(() => {
  vi.stubGlobal('document', { createElement: () => new FakeCanvas() });
  vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
});
afterAll(() => {
  vi.unstubAllGlobals();
  Object.assign(globalThis, Object.fromEntries(Object.entries(saved).filter(([, v]) => v !== undefined)));
});

const world = (l: Layout) => compileWorld(l, builtInCatalog());
/** The fake canvas behind a map. It stands in for the browser's canvas; the renderer only calls what it implements. */
const surface = (c: unknown) => (c as FakeCanvas).getContext();

const W = 16 * TILE;
/** Whether pixel `i` of the map lies in a tile within one tile of (cx, cy). */
const nearTile = (i: number, cx: number, cy: number) => {
  const tx = Math.floor((i % W) / TILE), ty = Math.floor(i / W / TILE);
  return Math.abs(tx - cx) <= 1 && Math.abs(ty - cy) <= 1;
};

/** Builds the map of `before`, repaints it to `after`, and returns what the repaint wrote and the map built whole from `after`. */
function repaint(before: Layout, after: Layout) {
  const prev = world(before), next = world(after);
  const map = buildMapCanvas(prev);
  const ctx = surface(map);
  ctx.resetWrites();
  const mapSized = made.length;
  const ok = updateMapCanvas(map as unknown as HTMLCanvasElement, prev, next);
  const rebuilt = made.slice(mapSized).some((c) => c.width === map.width && c.height === map.height);
  return { ok, ctx, full: surface(buildMapCanvas(next)), rebuilt };
}

const sameAsFull = (r: ReturnType<typeof repaint>) => {
  let bad = 0;
  for (let i = 0; i < r.full.px.length; i++) if (r.full.px[i] !== r.ctx.px[i]) bad++;
  return bad;
};

describe('a repaint of the map', () => {
  // The floor of tile (8, 5) changes; a table stands two tiles away, in the ring that is painted again but not clipped.
  const table = withObject(tinyLayout(), { id: 't1', kind: 'table', x: 10, y: 5, rot: 0 });
  const tableBefore = table, tableAfter = withPaint(table, [[8, 5]], 'tile-square', 'floor');

  it('writes nothing outside the changed tiles and their neighbours, even over a piece of furniture two tiles away', () => {
    const r = repaint(tableBefore, tableAfter);
    expect(r.ok).toBe(true);
    const outside = [...r.ctx.written].filter((i) => !nearTile(i, 8, 5));
    expect(outside.length).toBe(0);
  });

  it('leaves the furniture two tiles away as a full build draws it', () => {
    expect(sameAsFull(repaint(tableBefore, tableAfter))).toBe(0);
  });

  // The floor of tile (5, 2) changes; the wall along the top edge, with its face showing, is two tiles above it.
  const wallBefore = tinyLayout(), wallAfter = withPaint(tinyLayout(), [[5, 2]], 'tile-square', 'floor');

  it('writes nothing outside the changed tiles and their neighbours, even over a wall face two tiles away', () => {
    const r = repaint(wallBefore, wallAfter);
    expect(r.ok).toBe(true);
    const outside = [...r.ctx.written].filter((i) => !nearTile(i, 5, 2));
    expect(outside.length).toBe(0);
  });

  it('leaves the wall two tiles away as a full build draws it', () => {
    expect(sameAsFull(repaint(wallBefore, wallAfter))).toBe(0);
  });

  // The same with that wall painted: a plain (plaster) wall is drawn with rectangles, a painted one has a picture for its face.
  const paintedWall = withPaint(tinyLayout(), [[3, 0], [4, 0], [5, 0], [6, 0], [7, 0]], 'brick-red', 'wall');
  const paintedWallAfter = withPaint(paintedWall, [[5, 2]], 'tile-square', 'floor');

  it('writes nothing over the face of a painted wall two tiles away', () => {
    const r = repaint(paintedWall, paintedWallAfter);
    expect(r.ok).toBe(true);
    const outside = [...r.ctx.written].filter((i) => !nearTile(i, 5, 2));
    expect(outside.length).toBe(0);
    expect(sameAsFull(r)).toBe(0);
  });

  it('puts a wall back next to the change the same as a full build does', () => {
    expect(sameAsFull(repaint(tinyLayout(), withWall(tinyLayout(), 6, 6, '#')))).toBe(0);
  });

  it('touches only the tiles around the change and does not build the map again', () => {
    const r = repaint(tableBefore, tableAfter);
    expect(r.ok).toBe(true);
    expect(r.rebuilt).toBe(false);
    const tiles = new Set([...r.ctx.written].map((i) => `${Math.floor((i % W) / TILE)},${Math.floor(i / W / TILE)}`));
    expect(tiles.size).toBeGreaterThan(0);
    expect(tiles.size).toBeLessThanOrEqual(9);
    // Far from the change: the corner of the map is as the first build left it.
    expect(tiles.has('0,0')).toBe(false);
    expect(tiles.has('15,11')).toBe(false);
  });
});

describe('the map of the page', () => {
  it('is painted when it is first looked at: the built-in office is never painted when another one comes first', () => {
    const builtIn = getWorld(), real = world(withObject(tinyLayout(20, 14), { id: 't1', kind: 'table', x: 10, y: 5, rot: 0 }));
    const n = made.length;
    const r = new Renderer2D();
    r.repaint(); // the season came first
    r.setWorld(real);
    expect(made.length).toBe(n);
    expect(surface(r.map).px).toEqual(surface(buildMapCanvas(real)).px);
    expect(r.map).toBe(r.map); // once
    setWorld(builtIn);
  });

  it('follows a new office of another size, and repaints in place for one that only differs a little', () => {
    const builtIn = getWorld(), a = world(tinyLayout()), b = world(withPaint(tinyLayout(), [[8, 5]], 'tile-square', 'floor')), c = world(tinyLayout(20, 14));
    setWorld(a);
    const r = new Renderer2D(), first = r.map;
    r.setWorld(b);
    expect(r.map).toBe(first);
    expect(surface(r.map).px).toEqual(surface(buildMapCanvas(b)).px);
    r.setWorld(c);
    expect(surface(r.map).px).toEqual(surface(buildMapCanvas(c)).px);
    setWorld(builtIn);
  });
});
