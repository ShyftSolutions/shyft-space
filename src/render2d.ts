import { FURNITURE, WALLS, areaAt, getWorld, type World } from '../shared/map';
import type { WorldObject } from '../shared/world';
import { frameAt, viewCanvas } from './custom-objects';
import { drawablesOf, isPictured, tileSignatures, type Drawable } from './drawables';
import { flatPicture, itemPicture } from './item2d';
import type { Companion } from './pets';
import { drawMoodMark, drawPressX, drawReaction } from './pets-art';
import { TILE, drawFurniture2D, drawTurned2D, drawWall2D, drawWelcomeMat, makeCanvas, withPalette, type Dir, type Texture } from './art';
import { legacyPalette } from './finish';
import { paletteFor } from './palette';
import { floorPixels, seasonIn, wallFaceTexture } from './surfaces';
import { seasonLayer } from './seasonal';
import { themeById } from '../shared/themes';
import { outlineEdges } from '../shared/desk-presence';
import { hopHeight } from '../shared/jump';
import type { DeskTag } from './office-ui';
import { statusColor, walkFrame, type Player } from './types';
import { DIM_ALPHA, blocksConversations, dims, statusIcon, statusLabel } from '../shared/status';
import { TALK_RANGE } from '../shared/proximity';
import type { PlayerStatus } from '../shared/protocol';
import { placeMapLabel, type Box } from './hudLayout';
import { RING_RADIUS, easeToward, hearingState } from './hearing';
import { bodyCanvas, drawnAt } from './seating';
import { CART_BELOW, CART_H, CART_W, cartPicture, drawDust2D, drawMarks2D } from './cart';

export const UI_FONT = '"Inter", system-ui, sans-serif';

export function dirFromAngle(a: number): Dir {
  const c = Math.cos(a), s = Math.sin(a);
  if (Math.abs(c) > Math.abs(s)) return c > 0 ? 'right' : 'left';
  return s > 0 ? 'down' : 'up';
}

/** The same desk space: equal tile lists (the two lists may be different arrays of one desk). */
const sameTiles = (a: readonly { x: number; y: number }[], b: readonly { x: number; y: number }[]) =>
  a.length === b.length && a.every((t, i) => t.x === b[i].x && t.y === b[i].y);

const gridAt = (w: World, x: number, y: number) => (x < 0 || y < 0 || x >= w.w || y >= w.h ? '#' : w.grid[y][x]);

/** Which placed object stands on each tile, for the objects that face a way. Built once per world. */
const facingCache = new WeakMap<World, Map<number, WorldObject>>();
function facingAt(w: World, x: number, y: number): WorldObject | undefined {
  let m = facingCache.get(w);
  if (!m) {
    m = new Map();
    for (const o of w.objects) {
      if (!o.item.facing || o.item.custom) continue;
      for (let ty = o.y; ty < o.y + o.d; ty++) for (let tx = o.x; tx < o.x + o.w; tx++) m.set(ty * w.w + tx, o);
    }
    facingCache.set(w, m);
  }
  return m.get(y * w.w + x);
}

/** The custom objects in a world. They are drawn every frame (they may animate), not into the map. */
const customCache = new WeakMap<World, WorldObject[]>();
const customIn = (w: World) => {
  let list = customCache.get(w);
  if (!list) customCache.set(w, (list = w.objects.filter((o) => o.item.custom)));
  return list;
};

const layerCanvases = new WeakMap<Texture, HTMLCanvasElement>();
/** A seasonal touch as a canvas, so it can be drawn over a wall (putImageData would replace what is under the clear pixels). */
function layerCanvas(layer: Texture): HTMLCanvasElement {
  let c = layerCanvases.get(layer);
  if (!c) {
    const [canvas, cctx] = makeCanvas(layer.w, layer.h);
    cctx.putImageData(imageOf(layer), 0, 0);
    layerCanvases.set(layer, (c = canvas));
  }
  return c;
}

const imageCache = new WeakMap<Texture, ImageData>();
/** A finished 32×32 picture as something a canvas can draw. */
function imageOf(tex: Texture): ImageData {
  let img = imageCache.get(tex);
  if (!img) imageCache.set(tex, (img = new ImageData(new Uint8ClampedArray(tex.data.buffer as ArrayBuffer, tex.data.byteOffset, tex.data.byteLength), tex.w, tex.h)));
  return img;
}

let scratch: ReturnType<typeof makeCanvas> | undefined;
/**
 * Copies a rectangle of a finished (opaque) picture onto `ctx` at (dx, dy). It goes through one scratch canvas and drawImage,
 * not putImageData, because putImageData ignores the clip a partial repaint relies on. One scratch, not one canvas per picture:
 * the legacy floors have a different picture for every tile.
 */
function drawPicture(ctx: CanvasRenderingContext2D, tex: Texture, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number) {
  const [c, cctx] = (scratch ??= makeCanvas(tex.w, tex.h));
  if (c.width !== tex.w || c.height !== tex.h) { c.width = tex.w; c.height = tex.h; cctx.imageSmoothingEnabled = false; }
  cctx.putImageData(imageOf(tex), 0, 0);
  ctx.drawImage(c, sx, sy, sw, sh, dx, dy, sw, sh);
}

/** The office theme and room styles. When they change the whole map is painted again. */
const themeSignature = (w: World) => JSON.stringify([w.layout.theme, w.layout.seasonal === true, w.layout.rooms.map((r) => [r.id, r.rects, r.style?.theme ?? ''])]);
/** What a tile's floor and wall are painted with, so a repaint touches only the tiles whose paint changed. */
const paintSignature = (w: World, x: number, y: number) => {
  const f = w.paintAt(x, y, 'floor'), a = w.wallFacePaint(x, y, 's');
  return `${f.key}|${f.color}|${a.key}|${a.color}`;
};

/** Paints one tile's floor and what stands on it (the whole map is this, tile by tile). `drawn` stops a turned piece being painted once per tile. */
function paintTile(ctx: CanvasRenderingContext2D, w: World, x: number, y: number, pass: 'floor' | 'top', drawn: Set<string>) {
  const t = gridAt(w, x, y);
  if (pass === 'floor') {
    drawPicture(ctx, floorPixels(w, x, y), 0, 0, TILE, TILE, x * TILE, y * TILE);
    if (t === 'S') drawWelcomeMat(ctx, x * TILE, y * TILE);
    // Floor art lies on the floor, in list order, so the later piece is on top.
    for (const a of w.floorArt) {
      if (x >= a.x && y >= a.y && x < a.x + a.w && y < a.y + a.d) {
        ctx.drawImage(flatPicture(a.item, a.rot), (x - a.x) * TILE, (y - a.y) * TILE, TILE, TILE, x * TILE, y * TILE, TILE, TILE);
      }
    }
    return;
  }
  if (WALLS.has(t)) {
    // The cap and the face follow the style of the floor the wall looks onto.
    const base = paletteFor(themeById(w.styleAt(x, Math.min(w.h - 1, y + 1))));
    const paint = w.wallFacePaint(x, y, 's');
    const plaster = paint.finish.painter === 'legacy-plaster';
    const pal = plaster ? legacyPalette(paint.finish, paint.color, base) : base;
    const face = plaster || t !== '#' ? undefined : (c: CanvasRenderingContext2D, fx: number, fy: number) => drawPicture(c, wallFaceTexture(w, x, y, 's'), 0, 12, TILE, 20, fx, fy);
    const faceVisible = !WALLS.has(gridAt(w, x, y + 1));
    withPalette(pal, () => drawWall2D(ctx, t, x * TILE, y * TILE, faceVisible, y > 0 && !WALLS.has(gridAt(w, x, y - 1)), face));
    // Seasonal touches go over the finished face: frost on a window, a garland along a plain wall.
    const season = seasonIn(w);
    if (season && faceVisible && (t === 'G' || t === '#')) {
      const layer = seasonLayer(t, themeById(w.styleAt(x, Math.min(w.h - 1, y + 1))).seasons[season], 12);
      ctx.drawImage(layerCanvas(layer), 0, 12, TILE, 20, x * TILE, y * TILE + 12, TILE, 20);
    }
  } else if (FURNITURE.has(t)) {
    // Built-in furniture wears the colors of the theme that applies where it stands.
    withPalette(paletteFor(themeById(w.styleAt(x, y))), () => paintFurnitureTile(ctx, w, x, y, t, drawn));
  }
}

function paintFurnitureTile(ctx: CanvasRenderingContext2D, w: World, x: number, y: number, t: string, drawn: Set<string>) {
  const o = facingAt(w, x, y);
  const nb = (dx: number, dy: number) => gridAt(w, x + dx, y + dy);
  const rot = o?.obj.rot;
  if (o && (rot === 1 || rot === 3 || (rot !== 0 && t === 's'))) {
    // Turned west or east (or a turned sofa): the whole piece is drawn once, facing south, and turned.
    if (!drawn.has(o.obj.id)) {
      drawn.add(o.obj.id);
      drawTurned2D(ctx, t, o.obj.rot, o.x * TILE, o.y * TILE, o.w, o.d);
    }
  } else drawFurniture2D(ctx, t, x * TILE, y * TILE, nb, rot);
}

/** Wall decor on a face other than the south one is a thin strip along that edge of the wall tile. */
const STRIP = 6;

/** Draws one picture-made thing: a floor item, a desk item or wall decor. */
function paintDrawable(ctx: CanvasRenderingContext2D, d: Drawable) {
  const { canvas, pad } = itemPicture(d.item, d.rot);
  const lifted = d.base * TILE * 0.5; // a desk's top, or how high a poster hangs
  if (d.kind === 'wall' && d.face && d.face !== 's') {
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    const cx = (d.x + 0.5) * TILE, cy = (d.y + 0.5) * TILE, len = Math.min(TILE, d.w * TILE);
    if (d.face === 'n') ctx.drawImage(canvas, cx - len / 2, d.y * TILE, len, STRIP);
    else if (d.face === 'e') ctx.drawImage(canvas, (d.x + 1) * TILE - STRIP, cy - len / 2, STRIP, len);
    else ctx.drawImage(canvas, d.x * TILE, cy - len / 2, STRIP, len);
    ctx.restore();
    return;
  }
  const left = d.kind === 'wall' ? (d.x + 0.5) * TILE - (d.w * TILE) / 2 : d.x * TILE;
  const bottom = d.kind === 'wall' ? (d.y + 1) * TILE - lifted : (d.y + d.d) * TILE - lifted;
  // The picture's footprint ends `pad` pixels above its bottom edge, so that edge goes at `bottom + pad`.
  ctx.drawImage(canvas, Math.round(left - pad), Math.round(bottom + pad - canvas.height));
}

/** Paints the picture-made things, back to front. With `only`, just those touching one of those tiles. */
function paintDrawables(ctx: CanvasRenderingContext2D, w: World, only?: Set<number>) {
  for (const d of drawablesOf(w)) {
    if (d.kind === 'floorart' || !isPictured(d.item)) continue;
    if (only) {
      let touches = false;
      for (let y = Math.max(0, d.y0); y <= Math.min(w.h - 1, d.y1) && !touches; y++) {
        for (let x = Math.max(0, d.x0); x <= Math.min(w.w - 1, d.x1); x++) if (only.has(y * w.w + x)) { touches = true; break; }
      }
      if (!touches) continue;
    }
    paintDrawable(ctx, d);
  }
}

/** Pre-renders the static office (floors, walls, furniture) once. */
export function buildMapCanvas(w: World = getWorld()): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(w.w * TILE, w.h * TILE);
  const drawn = new Set<string>();
  for (const pass of ['floor', 'top'] as const) {
    for (let y = 0; y < w.h; y++) for (let x = 0; x < w.w; x++) paintTile(ctx, w, x, y, pass, drawn);
  }
  paintDrawables(ctx, w);
  return c;
}

/**
 * Brings a map canvas painted from `prev` up to date with `next`, repainting only the tiles that changed and their
 * neighbours (painters look at the tiles around them). Returns false when the size changed and a full rebuild is needed.
 */
export function updateMapCanvas(c: HTMLCanvasElement, prev: World, next: World): boolean {
  if (prev.w !== next.w || prev.h !== next.h) return false;
  if (themeSignature(prev) !== themeSignature(next)) return false;
  const changed = new Set<number>();
  const before = tileSignatures(prev), after = tileSignatures(next);
  for (let y = 0; y < next.h; y++) {
    for (let x = 0; x < next.w; x++) {
      // A chair or desk turned on the spot leaves the same tile code but looks different; so does a picture that moved.
      if (prev.grid[y][x] !== next.grid[y][x] || prev.floor[y][x] !== next.floor[y][x]
        || paintSignature(prev, x, y) !== paintSignature(next, x, y)
        || facingAt(prev, x, y)?.obj.rot !== facingAt(next, x, y)?.obj.rot
        || before[y * next.w + x] !== after[y * next.w + x]) changed.add(y * next.w + x);
    }
  }
  if (!changed.size) return true;
  const grow = (set: Set<number>) => {
    const out = new Set<number>();
    for (const k of set) {
      const x = k % next.w, y = (k - x) / next.w;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (x + dx >= 0 && y + dy >= 0 && x + dx < next.w && y + dy < next.h) out.add((y + dy) * next.w + x + dx);
        }
      }
    }
    return out;
  };
  const clip = grow(changed);   // repainted
  const draw = grow(clip);      // painted again around it, so a neighbour's overhang is not lost
  const ctx = c.getContext('2d')!;
  ctx.save();
  ctx.beginPath();
  for (const k of clip) ctx.rect((k % next.w) * TILE, Math.floor(k / next.w) * TILE, TILE, TILE);
  ctx.clip();
  for (const k of clip) ctx.clearRect((k % next.w) * TILE, Math.floor(k / next.w) * TILE, TILE, TILE);
  const order = [...draw].sort((a, b) => a - b);
  const drawn = new Set<string>();
  for (const pass of ['floor', 'top'] as const) {
    for (const k of order) paintTile(ctx, next, k % next.w, Math.floor(k / next.w), pass, drawn);
  }
  paintDrawables(ctx, next, draw);
  ctx.restore();
  return true;
}

/** Draws a rounded rectangle, or a plain one on a browser without `roundRect`. */
function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

type StatusLike = Pick<PlayerStatus, 'kind' | 'preset' | 'emoji'>;

/**
 * Draws a name tag as a pill and returns its top edge. `size` is the old label size: the text is drawn at
 * about three quarters of it but never below 14 CSS px, which reads as large as the old pixel font did.
 * `dotOrStatus` adds a small status circle before the name: a color, or a status (which also adds its icon).
 */
/** The look of a name tag, in both views: a dark rounded tag with white text, a status dot and a small tail (FR15). */
export const NAME_TAG = { fill: '#27252a', text: '#ffffff', radius: 8, tail: 4, weight: 600 } as const;

// Measuring text is the costly part of a tag, and a name is drawn every frame: widths are kept by font and text. They are measured with
// whatever font is loaded at the time, so main.ts clears them once Inter has loaded (clearNameTagWidths) and the next frame measures again.
const tagWidths = new Map<string, number>();
const TAG_WIDTHS_MAX = 400;

/** Drops every kept name width: the interface font has loaded, so the ones measured with the fallback are wrong. */
export function clearNameTagWidths() {
  tagWidths.clear();
}

/** The box of a name tag (and its text size), measured with the tag font. */
export function nameTagBox(ctx: CanvasRenderingContext2D, text: string, size: number, withDot: boolean) {
  const px = Math.max(14, Math.round(size * 0.78));
  ctx.font = `${NAME_TAG.weight} ${px}px ${UI_FONT}`;
  const key = `${px}|${text}`;
  let textW = tagWidths.get(key);
  if (textW === undefined) {
    textW = Math.ceil(ctx.measureText(text).width);
    if (tagWidths.size >= TAG_WIDTHS_MAX) tagWidths.clear();
    tagWidths.set(key, textW);
  }
  const d = Math.round(px * 0.55);
  const h = px + 8;
  const w = textW + 18 + (withDot ? d + 5 : 0);
  return { px, w, h, d };
}

export function drawNameTag(ctx: CanvasRenderingContext2D, text: string, cx: number, bottom: number, size = 18, dotOrStatus?: string | StatusLike) {
  // A status draws its color dot and, unless Available, its icon before the name.
  const dot = typeof dotOrStatus === 'string' ? dotOrStatus : dotOrStatus && statusColor(dotOrStatus);
  if (dotOrStatus && typeof dotOrStatus !== 'string') {
    const icon = statusIcon(dotOrStatus);
    if (icon) text = `${icon} ${text}`;
  }
  const { w, h, d } = nameTagBox(ctx, text, size, !!dot);
  const dotW = dot ? d + 5 : 0;
  const x = Math.round(cx - w / 2), y = Math.round(bottom - h);
  ctx.fillStyle = NAME_TAG.fill;
  roundedRect(ctx, x, y, w, h, NAME_TAG.radius);
  ctx.fill();
  ctx.beginPath(); // the small tail, pointing down at the person
  ctx.moveTo(Math.round(cx) - NAME_TAG.tail, y + h - 1);
  ctx.lineTo(Math.round(cx) + NAME_TAG.tail, y + h - 1);
  ctx.lineTo(Math.round(cx), y + h + NAME_TAG.tail);
  ctx.closePath();
  ctx.fill();
  if (dot) {
    ctx.fillStyle = dot;
    ctx.beginPath();
    ctx.arc(x + 9 + d / 2, y + h / 2, d / 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = NAME_TAG.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx + dotW / 2, y + h / 2 + 1);
  return y;
}

/**
 * A small line under a name tag saying why no conversation opens with this person ("Focusing", "At lunch").
 * `tagBottom` is the tag's bottom edge.
 */
export function drawWhyNot(ctx: CanvasRenderingContext2D, text: string, cx: number, tagBottom: number) {
  ctx.font = `600 12px ${UI_FONT}`;
  const w = Math.ceil(ctx.measureText(text).width) + 12;
  ctx.fillStyle = 'rgba(39, 37, 42, 0.92)'; // NAME_TAG.fill, a little see-through
  roundedRect(ctx, Math.round(cx - w / 2), Math.round(tagBottom + 2), w, 16, 8);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, Math.round(tagBottom + 11));
}

/** The label for someone whose status keeps conversations away, when `me` is close enough that one would have opened. */
export function whyNotText(me: { x: number; y: number }, p: { x: number; y: number; status: PlayerStatus }): string | null {
  if (!blocksConversations(p.status) || Math.hypot(p.x - me.x, p.y - me.y) > TALK_RANGE) return null;
  return p.status.preset === 'lunch' ? 'At lunch' : p.status.preset === 'coffee' ? 'On a coffee break' : statusLabel(p.status);
}

export function drawBubble(ctx: CanvasRenderingContext2D, text: string, cx: number, bottom: number) {
  ctx.font = `600 15px ${UI_FONT}`;
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > 200 && line) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  const shown = lines.slice(0, 4);
  if (lines.length > 4) shown[3] += '…';

  const lh = 19;
  const w = Math.ceil(Math.max(...shown.map((l) => ctx.measureText(l).width))) + 20;
  const h = shown.length * lh + 12;
  const x = Math.round(cx - w / 2), y = Math.round(bottom - h - 9);
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.3)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = '#fff';
  roundedRect(ctx, x, y, w, h, 12);
  ctx.fill();
  ctx.beginPath(); // the little tail pointing at the speaker
  ctx.moveTo(cx - 6, y + h - 1);
  ctx.lineTo(cx + 6, y + h - 1);
  ctx.lineTo(cx, y + h + 7);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#141414';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  shown.forEach((l, i) => ctx.fillText(l, cx, y + 6 + i * lh));
}

/** What the builder draws over the map, in device pixels: `ox`/`oy` is the map's corner, `s` the tile size. */
export interface MapView {
  ox: number;
  oy: number;
  s: number;
  k: number;
  dpr: number;
}

/** What Office Arena adds to the top-down picture: a team ring under each match player, tracer lines, and tag-out puffs. */
export interface Arena2D {
  ring(id: string): string | null;
  tracers: { x0: number; y0: number; x1: number; y1: number; color: string; alpha: number }[];
  puffs: { x: number; y: number; t: number }[];
}

export class Renderer2D {
  arena: Arena2D | null = null;
  /** The painted office. It is painted when it is first looked at, so an office that never shows costs nothing. */
  get map(): HTMLCanvasElement {
    return (this.painted ??= buildMapCanvas(this.built));
  }
  private painted: HTMLCanvasElement | null = null;
  /** The world the map canvas shows. */
  private built: World = getWorld();
  /** Drawn over the map and under the people; set while building. */
  overlay: ((ctx: CanvasRenderingContext2D, v: MapView, now: number) => void) | null = null;
  /** Looks at this point (in tiles) instead of following the player; used while building. */
  focus: { x: number; y: number } | null = null;
  /** Skip the spotlight on the room you stand in; used while building. */
  noSpotlight = false;
  /** Text for the room you are in ("Meeting Room A · 2 here"), drawn at its top edge. */
  areaLabel: string | null = null;
  /** Page boxes (CSS pixels) the room label keeps clear of, such as the call panel. */
  labelAvoid: readonly Box[] = [];
  /** Boxes the room label only steps sideways around: the side panel and the chat (main.ts measures them). */
  labelAside: readonly Box[] = [];
  /** The box (CSS pixels) the room label was last drawn in, or null when none is drawn; read by `?uicheck`. */
  mapLabelBox: Box | null = null;
  /** Claimed desks to label and highlight. */
  deskTags: DeskTag[] = [];
  /** The desk space you are standing in, drawn with a strong fill and an edge; null when you are in none. */
  deskPresence: { tiles: readonly { x: number; y: number }[]; mine: boolean } | null = null;
  /** The Customize desk panel's unsaved look: its picture of the desk space (a TILE-sized pixel canvas) at tile (x, y). Drawn dashed. */
  deskDraft: { x: number; y: number; w: number; h: number; picture: CanvasImageSource } | null = null;
  /** Pets and plants to draw this frame, sorted in with the people (feature 014). */
  companions: Companion[] = [];
  private view = { ox: 0, oy: 0, s: TILE, dpr: 1 };
  /** The hearing circle's fade: how visible the ring is (0..1), how strong (0..1), how dimmed the world outside your room is (0..1). */
  private hear = { ring: 0, strong: 0, room: 0, areaId: '', at: 0 };
  /** Who the server has me linked to in an open-floor conversation (set from the links message). */
  hearingLinks: ReadonlySet<string> = new Set();

  /** Where a point in the office is on screen, in CSS pixels (the inverse of tileUnder). */
  screenOf(x: number, y: number): { x: number; y: number } {
    const { ox, oy, s, dpr } = this.view;
    return { x: (ox + x * s) / dpr, y: (oy + y * s) / dpr };
  }

  /** The desk space you are in: a strong fill over every tile and an edge along its outside (warm for your own, cool for another's). */
  private drawDeskSpace(ctx: CanvasRenderingContext2D, ox: number, oy: number, s: number, dpr: number, p: { tiles: readonly { x: number; y: number }[]; mine: boolean }) {
    ctx.fillStyle = p.mine ? 'rgba(241, 196, 83, 0.35)' : 'rgba(120, 170, 255, 0.3)';
    for (const t of p.tiles) ctx.fillRect(ox + t.x * s, oy + t.y * s, s, s);
    ctx.strokeStyle = p.mine ? 'rgba(241, 196, 83, 0.95)' : 'rgba(150, 190, 255, 0.95)';
    ctx.lineWidth = 3 * dpr;
    ctx.lineCap = 'square';
    ctx.beginPath();
    for (const e of outlineEdges(p.tiles)) {
      ctx.moveTo(ox + e.x1 * s, oy + e.y1 * s);
      ctx.lineTo(ox + e.x2 * s, oy + e.y2 * s);
    }
    ctx.stroke();
  }

  /**
   * Works out who can hear me and eases the circle's fades toward it, once per frame. Nothing while building or while
   * standing in a desk space (a desk is its own call).
   */
  private stepHearing(me: Player, players: readonly Player[], now: number) {
    const h = this.hear;
    const dt = h.at ? Math.min(100, Math.max(0, now - h.at)) : 0;
    h.at = now;
    if (this.noSpotlight || this.focus || this.deskPresence) {
      h.ring = h.strong = h.room = 0;
      return;
    }
    const st = hearingState(me, players, this.hearingLinks);
    h.ring = easeToward(h.ring, st.kind === 'ring' ? 1 : 0, dt);
    h.strong = easeToward(h.strong, st.kind === 'ring' && st.strength === 'strong' ? 1 : 0, dt);
    h.room = easeToward(h.room, st.kind === 'room' ? 1 : 0, dt);
    if (st.kind === 'room') h.areaId = st.areaId;
  }

  /** The dashed circle around me: faint while someone is near, stronger while someone is in talking range. */
  private drawHearingRing(ctx: CanvasRenderingContext2D, fx: number, fy: number, s: number, dpr: number) {
    const { ring, strong } = this.hear;
    const line = Math.max(1, Math.round(dpr));
    ctx.save();
    ctx.fillStyle = `rgba(255, 255, 255, ${(0.05 + 0.09 * strong) * ring})`;
    ctx.strokeStyle = `rgba(255, 255, 255, ${(0.5 + 0.45 * strong) * ring})`;
    ctx.lineWidth = line;
    ctx.beginPath();
    ctx.arc(fx, fy, RING_RADIUS * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.setLineDash([5 * line, 4 * line]);
    ctx.stroke();
    ctx.restore();
  }

  /** Custom objects: the top view of the sheet's current frame, turned the way the object faces. */
  private drawCustom(ctx: CanvasRenderingContext2D, ox: number, oy: number, s: number) {
    const clock = Date.now();
    for (const o of customIn(this.built)) {
      const id = o.item.id.slice('custom:'.length);
      const top = viewCanvas(id, 'top', frameAt(id, clock));
      if (!top) continue;
      const [fw, fd] = o.item.footprint;
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.translate(ox + (o.x + o.w / 2) * s, oy + (o.y + o.d / 2) * s);
      ctx.rotate((o.obj.rot * Math.PI) / 2);
      ctx.drawImage(top, (-fw * s) / 2, (-fd * s) / 2, fw * s, fd * s);
      ctx.restore();
    }
  }

  /** Shows `world` on the map, repainting only what changed since the last one. */
  setWorld(world: World) {
    if (world === this.built) return;
    if (this.painted && !updateMapCanvas(this.painted, this.built, world)) this.painted = null;
    this.built = world;
  }

  /** Paints the whole map again from the world already shown. */
  repaint() {
    this.painted = null;
  }

  /** The world being shown. */
  get shown(): World {
    return this.built;
  }

  /** The map point under a point of the page (CSS pixels), in tiles with fractions. */
  pointUnder(px: number, py: number): { x: number; y: number } {
    const { ox, oy, s, dpr } = this.view;
    return { x: (px * dpr - ox) / s, y: (py * dpr - oy) / s };
  }

  /** The map tile under a point of the page (CSS pixels). */
  tileUnder(px: number, py: number): { x: number; y: number } {
    const { ox, oy, s, dpr } = this.view;
    return { x: Math.floor((px * dpr - ox) / s), y: Math.floor((py * dpr - oy) / s) };
  }

  /**
   * `w` and `h` are the canvas size in device pixels; `k` is the zoom in device pixels per art pixel and `dpr`
   * the device pixel ratio. The world is drawn in device pixels, text and labels in CSS pixels.
   */
  private drawArenaFx(ctx: CanvasRenderingContext2D, ox: number, oy: number, s: number, k: number) {
    const arena = this.arena!;
    ctx.lineCap = 'round';
    for (const t of arena.tracers) {
      ctx.globalAlpha = t.alpha;
      ctx.strokeStyle = t.color;
      ctx.lineWidth = Math.max(2, 1.5 * k);
      ctx.beginPath();
      ctx.moveTo(ox + t.x0 * s, oy + t.y0 * s);
      ctx.lineTo(ox + t.x1 * s, oy + t.y1 * s);
      ctx.stroke();
    }
    for (const p of arena.puffs) {
      ctx.globalAlpha = 1 - p.t;
      ctx.fillStyle = '#f5f5f7';
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const r = (0.15 + p.t * 0.5) * s;
        ctx.beginPath();
        ctx.arc(ox + p.x * s + Math.cos(a) * r, oy + p.y * s + Math.sin(a) * r - s * 0.4, (1 - p.t) * 3 * k, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  render(ctx: CanvasRenderingContext2D, w: number, h: number, k: number, dpr: number, me: Player, players: Player[], now: number) {
    const s = TILE * k;
    const mapW = this.built.w * s, mapH = this.built.h * s;
    const cx = this.focus?.x ?? me.x, cy = this.focus?.y ?? me.y;
    const camX = mapW <= w ? (mapW - w) / 2 : Math.min(Math.max(cx * s - w / 2, 0), mapW - w);
    const camY = mapH <= h ? (mapH - h) / 2 : Math.min(Math.max(cy * s - h / 2, 0), mapH - h);
    const ox = Math.round(-camX), oy = Math.round(-camY);

    ctx.fillStyle = '#14152a';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.map, ox, oy, mapW, mapH);
    this.view = { ox, oy, s, dpr };
    this.drawCustom(ctx, ox, oy, s);
    this.overlay?.(ctx, { ox, oy, s, k, dpr }, now);

    // A soft glow on your own desk, so you can find it at a glance.
    const inside = this.deskPresence;
    ctx.fillStyle = 'rgba(241, 196, 83, 0.2)';
    for (const tag of this.deskTags) {
      // The space you are standing in gets the stronger fill below instead, so the two do not stack.
      if (tag.mine && !(inside && sameTiles(inside.tiles, tag.tiles))) for (const t of tag.tiles) ctx.fillRect(ox + t.x * s, oy + t.y * s, s, s);
    }
    if (inside) this.drawDeskSpace(ctx, ox, oy, s, dpr, inside);
    const draft = this.deskDraft;
    if (draft) {
      ctx.drawImage(draft.picture, 0, 0, draft.w * TILE, draft.h * TILE, ox + draft.x * s, oy + draft.y * s, draft.w * s, draft.h * s);
      ctx.save();
      ctx.setLineDash([6 * dpr, 4 * dpr]);
      ctx.lineWidth = 2 * dpr;
      ctx.strokeStyle = '#f1c453';
      ctx.strokeRect(ox + draft.x * s, oy + draft.y * s, draft.w * s, draft.h * s);
      ctx.restore();
    }

    // Jam Rooms: a soft tint and a note beside the name, whether or not you are inside.
    for (const area of this.built.areas) {
      if (!area.jam) continue;
      ctx.fillStyle = 'rgba(241, 196, 83, 0.10)';
      for (const [x0, y0, x1, y1] of area.rects) ctx.fillRect(ox + x0 * s, oy + y0 * s, (x1 - x0 + 1) * s, (y1 - y0 + 1) * s);
      const [x0, y0] = area.rects[0];
      // Room labels use their theme's ink on a 2 px halo of its own color, so they read on any floor.
      const theme = themeById(this.built.styleAt(x0, y0));
      ctx.font = `800 ${Math.round(11 * k)}px sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 2 * 2 * Math.max(1, k / 2);
      ctx.strokeStyle = theme.labelHalo;
      ctx.strokeText(`\u266A ${area.name}`, ox + x0 * s + 6 * k, oy + y0 * s + 4 * k);
      ctx.fillStyle = theme.labelInk;
      ctx.fillText(`\u266A ${area.name}`, ox + x0 * s + 6 * k, oy + y0 * s + 4 * k);
    }

    // Pointing Rooms: a soft cool tint and a diamond beside the name, whether or not you are inside.
    // The label sits at the room's top-left corner, like the Jam note; a private room's occupancy tag is drawn later, centred on its top edge.
    for (const area of this.built.areas) {
      if (!area.pointing) continue;
      ctx.fillStyle = 'rgba(110, 160, 230, 0.10)';
      for (const [x0, y0, x1, y1] of area.rects) ctx.fillRect(ox + x0 * s, oy + y0 * s, (x1 - x0 + 1) * s, (y1 - y0 + 1) * s);
      const [x0, y0] = area.rects[0];
      const theme = themeById(this.built.styleAt(x0, y0));
      ctx.font = `800 ${Math.round(11 * k)}px sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 2 * 2 * Math.max(1, k / 2);
      ctx.strokeStyle = theme.labelHalo;
      ctx.strokeText(`\u25C6 ${area.name}`, ox + x0 * s + 6 * k, oy + y0 * s + 4 * k);
      ctx.fillStyle = theme.labelInk;
      ctx.fillText(`\u25C6 ${area.name}`, ox + x0 * s + 6 * k, oy + y0 * s + 4 * k);
    }

    this.stepHearing(me, players, now);
    if (this.hear.ring > 0) this.drawHearingRing(ctx, ox + me.x * s, oy + me.y * s, s, dpr);

    drawMarks2D(ctx, ox, oy, s, k, now);

    const sorted = [...players].sort((a, b) => a.y - b.y);
    const clock = Date.now();
    // Pets and plants are painted in the same far-to-near order as people, so whoever is in front covers the other.
    const pets = [...this.companions].sort((a, b) => a.y - b.y);
    let pi = 0;
    const petsUpTo = (y: number) => {
      for (; pi < pets.length && pets[pi].y <= y; pi++) {
        const c = pets[pi];
        const fx = ox + c.x * s, fy = oy + c.y * s;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.2)';
        ctx.beginPath();
        ctx.ellipse(fx, fy, 7 * k, 3 * k, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.drawImage(c.canvas, Math.round(fx - (TILE / 2) * k), Math.round(fy - (TILE - 2) * k), TILE * k, TILE * k);
      }
    };
    for (const p of sorted) {
      petsUpTo(p.y);
      const at = drawnAt(p);
      const fx = ox + at.x * s, fy = oy + at.y * s;
      // Mid-jump the body rises up the screen and its shadow on the floor shrinks.
      const lift = hopHeight(p.jumpAt, clock) * s;
      const shrink = (1 - lift / (s * 1.4)) * (1 - (p.sit?.k ?? 0)); // a chair has its own shadow
      const ring = this.arena?.ring(p.id);
      if (ring) {
        ctx.strokeStyle = ring;
        ctx.lineWidth = Math.max(2, 1.5 * k);
        ctx.beginPath();
        ctx.ellipse(fx, fy, 13 * k, 6 * k, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
      ctx.beginPath();
      ctx.ellipse(fx, p.cart ? fy + 4 * k : fy, (p.cart ? 22 : 10) * k * shrink, (p.cart ? 7 : 4) * k * shrink, 0, 0, Math.PI * 2);
      ctx.fill();
      // A frame is TILE px square with the feet two art pixels below the position, centred.
      const dir = dirFromAngle((p.sit ?? p).a);
      // Someone away is drawn faded, so the room reads as "not here" at a glance.
      if (dims(p.status)) ctx.globalAlpha = DIM_ALPHA;
      if (p.cart) ctx.drawImage(cartPicture(p, dir).canvas, Math.round(fx - (CART_W / 2) * k), Math.round(fy - lift - (CART_H - CART_BELOW) * k), CART_W * k, CART_H * k);
      else ctx.drawImage(bodyCanvas(p, dir, walkFrame(p)), Math.round(fx - (TILE / 2) * k), Math.round(fy - lift - (TILE - 2) * k), TILE * k, TILE * k);
      ctx.globalAlpha = 1;
    }
    petsUpTo(Infinity);
    drawDust2D(ctx, ox, oy, s, k, now);

    if (this.arena) this.drawArenaFx(ctx, ox, oy, s, k);

    // Spotlight the private room you're in, like a meeting with the door closed.
    const zone = this.noSpotlight ? null : areaAt(me.x, me.y);
    // The rest of the map dims while someone is in the room with you, and fades back when they leave.
    const dimArea = this.hear.room > 0 ? (zone?.id === this.hear.areaId ? zone : this.built.areas.find((a) => a.id === this.hear.areaId)) : undefined;
    if (dimArea) {
      ctx.fillStyle = `rgba(14, 16, 30, ${0.5 * this.hear.room})`;
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      for (const [x0, y0, x1, y1] of dimArea.rects) ctx.rect(ox + (x1 + 1) * s, oy + y0 * s, -(x1 - x0 + 1) * s, (y1 - y0 + 1) * s);
      ctx.fill('evenodd');
    }
    if (zone?.private) {
      if (zone.highlight) {
        // A lit, marching outline so everyone inside can see where the room's walls of sound are.
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 240, 150, 0.95)';
        ctx.lineWidth = Math.max(2, 2 * k);
        ctx.setLineDash([k * 8, k * 6]);
        ctx.lineDashOffset = -(now / 40) % (k * 14);
        for (const [x0, y0, x1, y1] of zone.rects) {
          ctx.strokeRect(ox + x0 * s, oy + y0 * s, (x1 - x0 + 1) * s, (y1 - y0 + 1) * s);
        }
        ctx.restore();
      }
    }

    // Labels are laid out in CSS pixels, so they stay the same size at any pixel ratio.
    ctx.save();
    ctx.scale(dpr, dpr);
    if (zone?.private && this.areaLabel) {
      const [x0, y0, x1] = zone.rects[0];
      // Kept on the page, under the top bar and out from under the call panel.
      const { w: lw, h: lh } = nameTagBox(ctx, this.areaLabel, 22, false);
      const at = placeMapLabel({ cx: (ox + ((x0 + x1 + 1) / 2) * s) / dpr, bottom: (oy + y0 * s) / dpr + 30, w: lw, h: lh }, { w: w / dpr, h: h / dpr }, this.labelAvoid, 64, 8, this.labelAside);
      drawNameTag(ctx, this.areaLabel, at.cx, at.bottom, 22);
      this.mapLabelBox = { x: Math.round(at.cx - lw / 2), y: Math.round(at.bottom - lh), w: lw, h: lh };
    } else this.mapLabelBox = null;

    for (const tag of this.deskTags) {
      if (tag.show) drawNameTag(ctx, tag.text, (ox + tag.anchor.x * s) / dpr, (oy + (tag.anchor.y - 0.35) * s) / dpr, 16, tag.dot);
    }

    // Pets' names, mood marks, reactions, and the "Press X" chip.
    for (const c of pets) {
      const fx = (ox + c.x * s) / dpr, fy = (oy + c.y * s) / dpr, px = k / dpr;
      if (c.label) drawNameTag(ctx, c.label, fx, fy + 15, 13);
      if (c.mood) drawMoodMark(ctx, c.mood, now, fx, fy - 14 * px, px, c.seed);
      if (c.reaction) drawReaction(ctx, c.reaction.action, c.reaction.t, fx, fy, px, c.reaction.grew);
      if (c.chip || c.far) drawPressX(ctx, fx, fy - 18 * px, c.far ? 'Walk closer' : 'Press X');
    }

    for (const p of sorted) {
      const at = drawnAt(p);
      const fx = ox + at.x * s, fy = oy + at.y * s - hopHeight(p.jumpAt, clock) * s;
      const top = drawNameTag(ctx, p.name, fx / dpr, (fy - (TILE - 2) * k) / dpr - 2, 18, p.status);
      if (p.bubble && p.bubble.until > now) drawBubble(ctx, p.bubble.text, fx / dpr, top);
      const why = p === me ? null : whyNotText(me, p);
      if (why) drawWhyNot(ctx, why, fx / dpr, top + Math.max(14, Math.round(18 * 0.78)) + 8);
    }
    ctx.restore();
  }
}
