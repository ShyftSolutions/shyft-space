// A raycaster for the walls over the same tile map as the 2D view, with solid furniture drawn into the same frame.
// It renders into a framebuffer a few hundred pixels tall that gets scaled up with no smoothing, so it stays crisp pixel art.
// Every pixel keeps its distance, so furniture hides people behind it and people in front of it hide the furniture.
import { MAP_H, MAP_W, getWorld, isWall, tileAt } from '../shared/map';
import type { World } from '../shared/world';
import {
  TEX, makeCanvas, makeMaterials,
  type Dir, type SpriteArt, type Texture,
} from './art';
import { viewTexture } from './custom-objects';
import { isStyleMat, materialFor } from './materials';
import { faceVisible, makeCam, meshRadius, outsideView, worldMeshes, type ObjectMesh } from './mesh3d';
import { bakedFloorCell } from './floorart';
import { FloorBaker } from './floor-bake';
import { WARM_FADE, fadesWarm, isLampTile, roomLightAt } from './light-bake';
import { TILE } from './scale';
import { ceilingTextures, floorCell, plainWallFace, wallFaceTexture } from './surfaces';
import { fadeShare, fillFace, fillFloorCeiling, fog, isNeutral, onlyFades, shadeFar, shadeLit, shadeRGB, type Light } from './raster';
import { themeById } from '../shared/themes';
import { withPalette } from './art';
import { paletteFor } from './palette';
import { hopHeight } from '../shared/jump';
import { dims } from '../shared/status';
import { drawBillboard, drawFloorOval, emptyBottomRows, ovalShrink, personSinkRows, type FloorView } from './billboard';
import { horizonRow } from './look';
import { hysteresisDir } from './remote-motion';
import { walkFrame, type Player } from './types';
import type { Companion } from './pets';
import { petTexture } from './pets-art';
import { bodyTexture, eyeDrop, inFront } from './seating';
import { CART_EYE_DROP, CART_H, CART_HEADROOM, CART_W, CART_TILT, cartDust, cartPicture, cartPlane, cartWide, drawCockpit, dustAt, dustSize, dustTexture, markStrength, tyreMarks } from './cart';

const FACE_INDEX = { n: 0, e: 1, s: 2, w: 3 } as const;
const PLANE = 0.66; // camera plane half-width -> ~67 degree field of view
const RENDER_H = 360;
const AVATAR_SIZE = 0.62;
/** Someone in a go-cart, drawn at the same scale as someone on foot (TILE art pixels are AVATAR_SIZE). */
const CART_SIZE = { w: (CART_W / TILE) * AVATAR_SIZE, h: (CART_H / TILE) * AVATAR_SIZE };
/** Tyre marks and dust further than this (tiles) are not drawn. */
const CART_FX_RANGE = 10;
/** Furniture further than this (in tiles) is not drawn; small decoration only as far as MINOR_RANGE. */
const FURNITURE_RANGE = 20;
const MINOR_RANGE = 12;
/** How high the eye is above the floor, in tiles (a person is 0.62 tall); a jump lifts it for a moment. */
const EYE_Z = 0.5;
/** How high the ceiling is, in tiles. Walls reach it; the part above a tile's height is plain wall. The top-down view is unchanged. */
export const CEILING_Z = 1.4;

interface Sprite {
  x: number;
  y: number;
  art: SpriteArt;
  player?: Player;
  /** How much nearer than its place a picture counts (someone seated, over their own chair). */
  near?: number;
  companion?: Companion;
  /** How far its bottom edge is above the floor (tiles). */
  z?: number;
}

export interface Label {
  x: number;
  y: number;
  player: Player;
}

/** How far past a border (radians) someone must turn before the picture switches sides: 8 degrees. */
const FACE_MARGIN = (8 * Math.PI) / 180;

/** Which side of a person or pet, standing at (x, y) and facing `a`, the camera sees; `face3d` remembers it for the next frame. */
function facingDir(p: { x: number; y: number; a: number; face3d?: Dir }, viewX: number, viewY: number): Dir {
  let rel = p.a - Math.atan2(viewY - p.y, viewX - p.x);
  rel = Math.atan2(Math.sin(rel), Math.cos(rel));
  p.face3d = hysteresisDir(rel, p.face3d, FACE_MARGIN);
  return p.face3d;
}

/** A floating text label anchored to a point on the map, such as a desk owner's name. */
export interface Marker {
  x: number;
  y: number;
  text: string;
  /** Colour of a small status square before the text. */
  dot?: string;
}

/** Office Arena tracers and tag-out puffs, as the first-person view draws them. `color` is a packed 0xAABBGGRR pixel. */
export interface Fx3D {
  tracers: { x0: number; y0: number; x1: number; y1: number; color: number }[];
  puffs: { x: number; y: number; t: number }[];
}

export class Raycaster {
  /** Set before each render: tracers and puffs to draw over the scene. */
  fx: Fx3D | null = null;
  /** Set before each render: map points that should get a floating label. */
  markers: Marker[] = [];
  /** Filled by each render: where on the (small) framebuffer each visible marker landed. */
  markerLabels: Marker[] = [];
  canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  w = 0;
  h = 0;
  private img!: ImageData;
  private pix!: Uint32Array;
  /** Distance of whatever was drawn at each pixel; Infinity where nothing solid was. */
  private depth!: Float32Array;

  /** Per map cell, the four faces of a wall (north, east, south, west) as seen from the floor in front, and the plain wall above a tall one. */
  private wallFaces: Texture[] = [];
  private plainFaces: Texture[] = [];
  private ceil = ceilingTextures('warm-studio');
  /** What a wall outside the map looks like. */
  private defaultWall: Texture = plainWallFace(getWorld(), 0, 0, 's');
  private floorCells: Texture[] = [];
  private ceilCells: Texture[] = [];
  private meshes: ObjectMesh[] = [];
  /** The radius of the circle (on the floor plan, around the mesh centre) that holds each mesh, for the view-cone test. */
  private meshRadii: number[] = [];
  /** Solid-furniture surfaces per theme, made the first time a theme is seen. */
  private matCache = new Map<string, Record<string, Texture>>();
  private meshTheme: string[] = [];
  /** Extra tint multiplied onto the theme's light: time of day and season. Set by the caller before each render. */
  extraLight = { r: 1, g: 1, b: 1 };
  /** Less motion wanted: the cockpit neither trembles nor leans. */
  still = false;
  /** Pets and plants to draw this frame (feature 014). */
  companions: Companion[] = [];
  /** Filled by each render: where each visible pet or plant landed on the (small) framebuffer, and how far it is. */
  companionLabels: { x: number; y: number; bottom: number; unit: number; d: number; companion: Companion }[] = [];

  /** Room light and contact shadows baked into copies of the floor and ceiling cells, once per world change, first person only. */
  private readonly baker: FloorBaker;

  /** `bake: false` (the desk-look thumbnail) draws the plain cells and never bakes. */
  constructor(opts: { bake?: boolean } = {}) {
    [this.canvas, this.ctx] = makeCanvas(1, 1);
    this.baker = new FloorBaker({ enabled: opts.bake ?? true }); // the office itself is read by `rebuild`, or by the first picture
  }

  private matsFor(themeId: string): Record<string, Texture> {
    let m = this.matCache.get(themeId);
    if (!m) this.matCache.set(themeId, (m = withPalette(paletteFor(themeById(themeId)), makeMaterials)));
    return m;
  }

  /** The light at the camera: the theme there, blended over about a tile with what lies beside it, times the extra tint. */
  private lightAt(px: number, py: number): Light {
    const world = this.world;
    const pts: [number, number, number][] = [[0, 0, 0.6], [0.5, 0, 0.1], [-0.5, 0, 0.1], [0, 0.5, 0.1], [0, -0.5, 0.1]];
    let r = 0, g = 0, b = 0, fr = 0, fg = 0, fb = 0, warm = 0;
    for (const [dx, dy, wt] of pts) {
      const t = themeById(world.styleAt(Math.floor(px + dx), Math.floor(py + dy))).light;
      r += t.r * wt;
      g += t.g * wt;
      b += t.b * wt;
      const n = parseInt(t.fog.slice(1), 16);
      fr += ((n >> 16) & 255) * wt;
      fg += ((n >> 8) & 255) * wt;
      fb += (n & 255) * wt;
      if (this.baker.enabled && fadesWarm(t.fog)) warm += wt;
    }
    const e = this.extraLight;
    return { r: r * e.r, g: g * e.g, b: b * e.b, fr, fg, fb, ...(warm ? { far: { r: WARM_FADE.r * warm, g: WARM_FADE.g * warm, b: WARM_FADE.b * warm } } : {}) };
  }

  /** The world this view draws; the office's own unless a caller handed in another (the desk preview). */
  private world: World = getWorld();
  private read = false;

  /** Reads the current office again, or `world` when given (walls still come from the office). Call it after the world changes. */
  rebuild(world: World = getWorld()) {
    this.world = world;
    this.read = true;
    this.floorCells = [];
    this.ceilCells = [];
    this.wallFaces = [];
    this.plainFaces = [];
    this.ceil = ceilingTextures(world.theme);
    this.meshes = worldMeshes(world);
    this.meshRadii = this.meshes.map(meshRadius);
    this.meshTheme = this.meshes.map((m) => world.styleAt(Math.floor(m.cx), Math.floor(m.cy)));
    // Jam Rooms get the same soft gold floor as in the top-down view.
    const jamTiles = new Set<number>();
    for (const a of world.areas) {
      if (!a.jam) continue;
      for (const [x0, y0, x1, y1] of a.rects) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) jamTiles.add(y * MAP_W + x);
    }
    // Pointing Rooms get the same soft cool floor as in the top-down view.
    const pointingTiles = new Set<number>();
    for (const a of world.areas) {
      if (!a.pointing) continue;
      for (const [x0, y0, x1, y1] of a.rects) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) pointingTiles.add(y * MAP_W + x);
    }
    for (let y = 0; y < MAP_H; y++) {
      for (let x = 0; x < MAP_W; x++) {
        const cell = bakedFloorCell(world, x, y, floorCell(world, x, y));
        const lit = jamTiles.has(y * MAP_W + x) ? jamTint(cell) : cell;
        this.floorCells.push(pointingTiles.has(y * MAP_W + x) ? pointingTint(lit) : lit);
        const ceil = ceilingTextures(world.styleAt(x, y));
        this.ceilCells.push(isLampTile(x, y) ? ceil.light : ceil.plain);
        if (isWall(world.grid[y][x])) {
          for (const face of ['n', 'e', 's', 'w'] as const) {
            this.wallFaces[(y * MAP_W + x) * 4 + FACE_INDEX[face]] = wallFaceTexture(world, x, y, face);
            this.plainFaces[(y * MAP_W + x) * 4 + FACE_INDEX[face]] = plainWallFace(world, x, y, face);
          }
        }
      }
    }
    this.baker.invalidate(world, this.floorCells, this.ceilCells); // baked at the next first-person render, not here
  }

  resize(viewW: number, viewH: number) {
    const h = RENDER_H;
    const w = Math.max(240, Math.min(720, Math.round((h * viewW) / Math.max(1, viewH))));
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.img = this.ctx.createImageData(w, h);
    this.pix = new Uint32Array(this.img.data.buffer);
    this.depth = new Float32Array(w * h);
  }

  /**
   * Renders the view from `me` and returns where to draw name tags (framebuffer coords). `now` is the wall clock (jumps, moving
   * pictures), `frameNow` the frame's steady one (tyre marks and dust; none without it, as in the desk preview).
   */
  render(me: Player, others: Player[], now = 0, pitch = 0, frameNow = 0): Label[] {
    if (!this.read) this.rebuild();
    const { w, h, pix, depth } = this;
    const eye = EYE_Z + hopHeight(me.jumpAt, now) - eyeDrop(me) - (me.cart ? CART_EYE_DROP : 0);
    depth.fill(Infinity);
    // In a cart you sit low and look over the nose: the resting view is tilted down a little and the field of view opens with speed.
    const plane = me.cart ? cartPlane(PLANE, cartWide(me)) : PLANE;
    const K = w / (2 * plane); // projection scale: pixels per world unit at distance 1
    const horizon = horizonRow(h, K, me.cart ? pitch - CART_TILT : pitch); // the row where floor meets ceiling; the middle of the picture when level
    const px = me.x, py = me.y;
    const dirX = Math.cos(me.a), dirY = Math.sin(me.a);
    const planeX = -dirY * plane, planeY = dirX * plane;

    const light = this.lightAt(px, py);
    const far = light.far;
    const lit: (c: number, f: number, away: number) => number = isNeutral(light) ? shadeLit
      : far && onlyFades(light) ? (c, f, away) => shadeFar(c, f, far.r * away, far.g * away, far.b * away)
      : (c, f, away) => shadeRGB(c, f, light, away);

    // Floor and ceiling, one horizontal span per row. The floor is `eye` below the eye and the ceiling `CEILING_Z - eye` above it,
    // so each half has its own row distances.
    const cells = this.baker.get();
    const roomLight = cells.light;
    const room = (x: number, y: number) => (roomLight ? roomLightAt(roomLight, x, y) : 1);
    fillFloorCeiling({
      pix, w, h, px, py, dirX, dirY, planeX, planeY, K, horizon, eye, ceilingZ: CEILING_Z, mapW: MAP_W, mapH: MAP_H,
      floorCells: cells.floor, ceilCells: cells.ceil, floorFallback: this.floorCells[0], ceilFallback: this.ceil.plain, light,
    });

    // Walls: one DDA ray per column.
    for (let x = 0; x < w; x++) {
      const camX = (2 * x) / w - 1;
      const rdx = dirX + planeX * camX, rdy = dirY + planeY * camX;
      let mx = Math.floor(px), my = Math.floor(py);
      const ddx = Math.abs(1 / rdx), ddy = Math.abs(1 / rdy);
      const sx = rdx < 0 ? -1 : 1, sy = rdy < 0 ? -1 : 1;
      let sdx = (rdx < 0 ? px - mx : mx + 1 - px) * ddx;
      let sdy = (rdy < 0 ? py - my : my + 1 - py) * ddy;
      let side = 0;
      let tile = '#';
      for (let i = 0; i < 128; i++) {
        if (sdx < sdy) {
          sdx += ddx;
          mx += sx;
          side = 0;
        } else {
          sdy += ddy;
          my += sy;
          side = 1;
        }
        tile = tileAt(mx, my);
        if (isWall(tile)) break;
      }
      const dist = Math.max(0.0001, side === 0 ? sdx - ddx : sdy - ddy);
      const dist32 = dist;
      const unit = K / dist; // pixels per tile of height at this distance
      const top = horizon - (CEILING_Z - eye) * unit, bottom = horizon + eye * unit;
      const y0 = Math.max(0, Math.floor(top)), y1 = Math.min(h, Math.ceil(bottom));

      const hitX = px + dist * rdx, hitY = py + dist * rdy;
      let wallX = side === 0 ? hitY : hitX;
      wallX -= Math.floor(wallX);
      let tx = Math.floor(wallX * TEX);
      if ((side === 0 && rdx > 0) || (side === 1 && rdy < 0)) tx = TEX - 1 - tx;

      // The wall's own picture covers its first tile of height; above that, up to the ceiling, it is plain wall.
      // The ray hit the west face of a tile when it was moving east, the north face when moving south, and so on.
      const face = side === 0 ? (rdx > 0 ? 3 : 1) : rdy > 0 ? 0 : 2;
      const onMap = mx >= 0 && my >= 0 && mx < MAP_W && my < MAP_H;
      const cellAt = (my * MAP_W + mx) * 4 + face;
      const tex = (onMap && this.wallFaces[cellAt]) || this.defaultWall;
      const plain = (onMap && this.plainFaces[cellAt]) || this.defaultWall;
      const clear = fog(dist), away = fadeShare(clear);
      const f = clear * (side === 1 ? 0.82 : 1) * room(hitX, hitY);
      for (let y = y0; y < y1; y++) {
        const z = eye + (horizon - (y + 0.5)) / unit; // height on the wall at this pixel
        const t = z <= 1 ? tex : plain;
        const v = z <= 1 ? 1 - z : 1 - (z - 1 - Math.floor(z - 1));
        const ty = Math.min(TEX - 1, Math.max(0, (v * TEX) | 0));
        pix[y * w + x] = lit(t.data[ty * TEX + tx], f, away);
        depth[y * w + x] = dist32;
      }
    }

    // Furniture: solid boxes, drawn face by face into the same depth buffer as the walls.
    const cam = makeCam(px, py, me.a, plane);
    const target = { pix, depth, w, h };
    for (let mi = 0; mi < this.meshes.length; mi++) {
      const m = this.meshes[mi];
      const dx = m.cx - px, dy = m.cy - py;
      const range = m.minor ? MINOR_RANGE : FURNITURE_RANGE;
      if (dx * dx + dy * dy > range * range) continue;
      if (cam.invDet * (-cam.planeY * dx + cam.planeX * dy) < -2) continue; // well behind us
      if (outsideView(cam, m.cx, m.cy, this.meshRadii[mi])) continue; // wholly outside the field of view: nothing of it can be on screen
      const here = room(m.litAt?.x ?? m.cx, m.litAt?.y ?? m.cy); // one light for the whole piece, so its boxes never differ where they meet
      const mats = this.matsFor(this.meshTheme[mi] ?? 'warm-studio');
      for (const face of m.faces) {
        if (!faceVisible(face, px, py, eye)) continue;
        const tex = mats[face.mat] ?? viewTexture(face.mat, now) ?? (isStyleMat(face.mat) ? materialFor(face.mat) : null);
        if (tex) fillFace(target, face, cam, K, horizon, tex, eye, light, here); // a custom sheet that is still loading has no texture yet
      }
    }

    // People: flat pictures that face the camera, painted far to near and hidden by anything solid in front of them.
    const sprites: (Sprite & { d: number })[] = [];
    for (const p of others) {
      const at = p.sit ?? p; // someone at a chair is drawn on it
      const dir = facingDir(at, px, py);
      const art = p.cart ? { tex: cartPicture(p, dir).tex, ...CART_SIZE } : { tex: bodyTexture(p, dir, walkFrame(p)), w: AVATAR_SIZE, h: AVATAR_SIZE };
      sprites.push({ x: at.x, y: at.y, art, player: p, near: inFront(p, dir), d: (at.x - px) ** 2 + (at.y - py) ** 2 });
    }
    for (const c of this.companions) {
      const tex = c.pet ? petTexture(c.pet.kind, c.pet.color, facingDir({ x: c.x, y: c.y, a: c.pet.a }, px, py), c.pet.pose, c.pet.step) : c.tex;
      if (!tex) continue;
      sprites.push({ x: c.x, y: c.y, art: { tex, w: c.size, h: c.size }, companion: c, d: (c.x - px) ** 2 + (c.y - py) ** 2 });
    }
    for (const bit of frameNow ? cartDust() : []) {
      const at = dustAt(bit, frameNow), d = (at.x - px) ** 2 + (at.y - py) ** 2;
      if (d > CART_FX_RANGE ** 2 || d < 0.25) continue;
      sprites.push({ x: at.x, y: at.y, z: at.z, art: { tex: dustTexture(at.t), w: dustSize(at.t), h: dustSize(at.t) }, d });
    }
    sprites.sort((a, b) => b.d - a.d);
    this.companionLabels = [];

    const labels: Label[] = [];
    const invDet = 1 / (planeX * dirY - dirX * planeY);
    // Soft ovals on the floor under people and pets (not plants), before any picture so none is darkened by one.
    const floorView: FloorView = { px, py, dirX, dirY, planeX, planeY, K, horizon, eye };
    for (const m of frameNow ? tyreMarks() : []) {
      const x = (m.x0 + m.x1) / 2, y = (m.y0 + m.y1) / 2;
      if ((x - px) ** 2 + (y - py) ** 2 > CART_FX_RANGE ** 2) continue;
      drawFloorOval(pix, depth, w, h, floorView, x, y, 0.09, 0.09, 0.45 * markStrength(m, frameNow));
    }
    for (const s of sprites) {
      if (s.z !== undefined || s.player?.sit?.seated || (s.companion && !('pet' in s.companion.target))) continue;
      const k = ovalShrink(hopHeight(s.player?.jumpAt, now));
      drawFloorOval(pix, depth, w, h, floorView, s.x, s.y, (s.art.w / 2) * k, (s.art.w / 4) * k);
    }
    for (const s of sprites) {
      const dx = s.x - px, dy = s.y - py;
      const tX = invDet * (dirY * dx - dirX * dy);
      const tY = invDet * (-planeY * dx + planeX * dy);
      if (tY <= 0.15 || (s.companion && tY < 0.5)) continue; // a pet at your feet is seen through, not as a wall of fur
      const screenX = (w / 2) * (1 + tX / tY);
      const unit = K / tY;
      const sw = s.art.w * unit, sh = s.art.h * unit;
      const bottom = horizon + unit * (eye - hopHeight(s.player?.jumpAt, now) - (s.player?.sit?.z ?? 0) - (s.z ?? 0)); // feet on the floor, or in the air mid-jump
      const top = bottom - sh;
      const left = screenX - sw / 2;
      // Feet on the floor: the empty rows under a frame's feet go below the floor line (people by their standing frame, so a step does not bob; pets measured; plants none).
      const sink = s.player?.sit?.seated || s.player?.cart ? 0 : s.player ? personSinkRows(s.player.avatar.tex[facingDir(s.player, px, py)][0]) : s.companion && 'pet' in s.companion.target ? emptyBottomRows(s.art.tex) : 0;
      const clear = fog(tY), away = fadeShare(clear);
      drawBillboard(pix, depth, w, h, left, bottom, sw, sh, tY - (s.near ?? 0), s.art.tex, clear * room(s.x, s.y), !!s.player && dims(s.player.status), (c, f) => lit(c, f, away), sink);
      if (s.companion) {
        const cx = Math.round(screenX);
        const mid = Math.min(h - 1, Math.max(0, Math.round(bottom - sh / 4)));
        if (cx >= 0 && cx < w && tY < depth[mid * w + cx] + 0.3 && tY < 12) {
          this.companionLabels.push({ x: screenX, y: bottom - sh / 2, bottom, unit, d: tY, companion: s.companion });
        }
      }
      if (s.player) {
        const cx = Math.round(screenX);
        const mid = Math.min(h - 1, Math.max(0, Math.round((top + bottom) / 2)));
        if (cx >= 0 && cx < w && tY < depth[mid * w + cx] + (s.player.sit ? 0.6 : 0.3) && tY < 18) labels.push({ x: screenX, y: s.player.cart ? top + (CART_HEADROOM / CART_H) * sh : top, player: s.player });
      }
    }

    this.markerLabels = [];
    for (const m of this.markers) {
      const dx = m.x - px, dy = m.y - py;
      const tX = invDet * (dirY * dx - dirX * dy);
      const tY = invDet * (-planeY * dx + planeX * dy);
      if (tY <= 0.3 || tY > 12) continue;
      const screenX = (w / 2) * (1 + tX / tY);
      const cx = Math.round(screenX);
      // Float just above the desk top: x is the screen column, y the height above the floor point.
      const ly = horizon + (K / tY) * (eye - 0.9);
      const row = Math.min(h - 1, Math.max(0, Math.round(ly)));
      // Off screen, or hidden behind a wall (the desk's own faces are within half a tile of its marker).
      if (cx < 0 || cx >= w || tY > depth[row * w + cx] + 0.6) continue;
      this.markerLabels.push({ x: screenX, y: ly, text: m.text, dot: m.dot });
    }

    if (this.fx) this.drawFx(this.fx, { px, py, invDet, dirX, dirY, planeX, planeY, K, horizon, eye });

    this.ctx.putImageData(this.img, 0, 0);
    if (me.cart) drawCockpit(this.ctx, w, h, horizonRow(h, w / (2 * PLANE), pitch) - h / 2, me, frameNow, this.still); // where you look, not the tilt: the cockpit stays put
    return labels;
  }

  /** Tracers as lines of pixels and puffs as a few dots, each hidden by anything solid in front of it. */
  private drawFx(
    fx: Fx3D,
    v: { px: number; py: number; invDet: number; dirX: number; dirY: number; planeX: number; planeY: number; K: number; horizon: number; eye: number },
  ) {
    const { w, h, pix, depth } = this;
    const project = (x: number, y: number, z: number) => {
      const dx = x - v.px, dy = y - v.py;
      const tX = v.invDet * (v.dirY * dx - v.dirX * dy);
      const tY = v.invDet * (-v.planeY * dx + v.planeX * dy);
      return tY <= 0.1 ? null : { sx: (w / 2) * (1 + tX / tY), sy: v.horizon + (v.K / tY) * (v.eye - z), d: tY };
    };
    const plot = (sx: number, sy: number, d: number, color: number, size: number) => {
      for (let yy = Math.round(sy) - size; yy <= Math.round(sy) + size; yy++) {
        for (let xx = Math.round(sx) - size; xx <= Math.round(sx) + size; xx++) {
          if (xx >= 0 && yy >= 0 && xx < w && yy < h && d < depth[yy * w + xx]) pix[yy * w + xx] = color;
        }
      }
    };
    for (const t of fx.tracers) {
      const steps = Math.max(8, Math.ceil(Math.hypot(t.x1 - t.x0, t.y1 - t.y0) * 6));
      for (let i = 0; i <= steps; i++) {
        const f = i / steps;
        const p = project(t.x0 + (t.x1 - t.x0) * f, t.y0 + (t.y1 - t.y0) * f, 0.4);
        if (p) plot(p.sx, p.sy, p.d, t.color, p.d < 6 ? 1 : 0);
      }
    }
    for (const puff of fx.puffs) {
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const r = 0.1 + puff.t * 0.35;
        const p = project(puff.x + Math.cos(a) * r, puff.y + Math.sin(a) * r, 0.3 + puff.t * 0.3);
        if (p) plot(p.sx, p.sy, p.d, 0xfff7f5f5, Math.max(0, Math.round((v.K / p.d) * 0.03 * (1 - puff.t))));
      }
    }
  }
}

/** The floor texture with a flat colour mixed in at 10%. */
function tintedAt10(tex: Texture, tr: number, tg: number, tb: number): Texture {
  const data = new Uint32Array(tex.data.length);
  for (let i = 0; i < data.length; i++) {
    const c = tex.data[i];
    const r = (c & 255) + (tr - (c & 255)) * 0.1;
    const g = ((c >>> 8) & 255) + (tg - ((c >>> 8) & 255)) * 0.1;
    const b = ((c >>> 16) & 255) + (tb - ((c >>> 16) & 255)) * 0.1;
    data[i] = ((c >>> 24) << 24 | Math.round(b) << 16 | Math.round(g) << 8 | Math.round(r)) >>> 0;
  }
  return { w: tex.w, h: tex.h, data };
}

/** The floor texture with the Jam Room tint (rgb 241,196,83 at 10%, as in render2d) mixed in. */
const jamTint = (tex: Texture): Texture => tintedAt10(tex, 241, 196, 83);

/** The floor texture with the Pointing Room tint (rgb 110,160,230 at 10%, as in render2d) mixed in. */
const pointingTint = (tex: Texture): Texture => tintedAt10(tex, 110, 160, 230);
