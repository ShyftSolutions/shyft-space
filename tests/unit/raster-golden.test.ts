// Golden test: fixed scenes through the 3D face path (visibleFaces, near-plane clipping, perspective fill, depth ties, fog and light)
// must keep producing exactly the same colour and depth buffers. The hashes were recorded on the code before the scratch-buffer
// change, so a refactor of fillFace / clipNear / toCamera / visibleFaces that moves one pixel fails here.
import { describe, expect, it } from 'vitest';
import type { Texture } from '../../src/art';
import { makeCam, visibleFaces, type Face } from '../../src/mesh3d';
import { fillFace, fillFloorCeiling, fog, isNeutral, NEUTRAL_LIGHT, shade, shadeRGB, type Light, type Target } from '../../src/raster';

const W = 96, H = 72, PLANE = 0.66, K = W / (2 * PLANE);

/** A fixed, patterned 32x32 texture (a small linear congruential generator, so no randomness). */
function texture(seed: number): Texture {
  const data = new Uint32Array(1024);
  let s = seed >>> 0;
  for (let i = 0; i < data.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    data[i] = (0xff000000 | (s & 0xffffff)) >>> 0;
  }
  return { w: 32, h: 32, data };
}
const TEX = [texture(1), texture(2), texture(3), texture(4)];

/** FNV-1a over the bytes of a typed array. */
function hash(a: Uint32Array | Float32Array): string {
  const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193) >>> 0;
  return h.toString(16);
}

const UV: Face['uv'] = [[0, 0], [1, 0], [1, 1], [0, 1]];

/** The six faces of a box (x0..x1, y0..y1, z0..z1), outward normals, corners in the order the mesh builder uses (top-left first). */
function box(x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, shade: number): Face[] {
  const f = (pts: Face['pts'], n: Face['n'], s: number): Face => ({ pts, uv: UV, mat: 'x', shade: s, n });
  return [
    f([{ x: x0, y: y1, z: z1 }, { x: x1, y: y1, z: z1 }, { x: x1, y: y1, z: z0 }, { x: x0, y: y1, z: z0 }], { x: 0, y: 1, z: 0 }, shade), // south
    f([{ x: x1, y: y0, z: z1 }, { x: x0, y: y0, z: z1 }, { x: x0, y: y0, z: z0 }, { x: x1, y: y0, z: z0 }], { x: 0, y: -1, z: 0 }, shade * 0.9), // north
    f([{ x: x1, y: y1, z: z1 }, { x: x1, y: y0, z: z1 }, { x: x1, y: y0, z: z0 }, { x: x1, y: y1, z: z0 }], { x: 1, y: 0, z: 0 }, shade * 0.8), // east
    f([{ x: x0, y: y0, z: z1 }, { x: x0, y: y1, z: z1 }, { x: x0, y: y1, z: z0 }, { x: x0, y: y0, z: z0 }], { x: -1, y: 0, z: 0 }, shade * 0.8), // west
    f([{ x: x0, y: y0, z: z1 }, { x: x1, y: y0, z: z1 }, { x: x1, y: y1, z: z1 }, { x: x0, y: y1, z: z1 }], { x: 0, y: 0, z: 1 }, shade * 1.1), // top
  ];
}

// A scene near "desks": boxes ahead, to the side, one overlapping another, one that reaches behind the camera (near-plane clip),
// two faces at exactly the same distance (a depth tie), and a thin tall panel.
const SCENE: { face: Face; tex: number }[] = [
  ...box(4, 3, 6, 4, 0, 0.5, 1).map((face) => ({ face, tex: 0 })),
  ...box(5.5, 3.5, 7.5, 5, 0, 0.7, 0.95).map((face) => ({ face, tex: 1 })), // overlaps the first box
  ...box(2, 6, 3, 7, 0, 0.4, 1).map((face) => ({ face, tex: 2 })),
  ...box(3.5, -4, 4.5, 14, 0, 0.3, 0.9).map((face) => ({ face, tex: 3 })), // long: crosses the near plane from most poses
  ...box(8, 2, 8.2, 8, 0, 1.1, 1).map((face) => ({ face, tex: 1 })),
  // Two coplanar copies at the same distance: the second must not replace the first (d >= depth keeps the earlier one).
  { face: box(4, 8, 5, 8.1, 0, 0.5, 1)[0], tex: 0 },
  { face: box(4, 8, 5, 8.1, 0, 0.5, 0.6)[0], tex: 2 },
];

const POSES = [
  { x: 4.5, y: 9.5, a: -Math.PI / 2, eye: 0.5 },
  { x: 6.2, y: 6, a: -Math.PI / 2 - 0.7, eye: 0.62 },
  { x: 4.4, y: 1.2, a: Math.PI / 2 + 0.2, eye: 0.5 }, // the long box is beside and behind: near-plane clipping
];
const TINT: Light = { r: 1.1, g: 0.95, b: 0.8, fr: 40, fg: 30, fb: 50 };

function render(pose: (typeof POSES)[number], light: Light, horizon: number) {
  const t: Target = { pix: new Uint32Array(W * H), depth: new Float32Array(W * H).fill(Infinity), w: W, h: H };
  const cam = makeCam(pose.x, pose.y, pose.a, PLANE);
  for (const { face, tex } of SCENE) {
    for (const f of visibleFaces([face], pose.x, pose.y, pose.eye)) fillFace(t, f, cam, K, horizon, TEX[tex], pose.eye, light);
  }
  return { pix: hash(t.pix), depth: hash(t.depth), drawn: t.depth.filter((d) => d !== Infinity).length };
}

// Recorded on the unchanged code.
const GOLDEN = {
  'pose 0, neutral light': { pix: '18c13211', depth: 'c98a0ab2', drawn: 2681 },
  'pose 1, neutral light, raised horizon': { pix: '67c8bc3c', depth: '89d0171b', drawn: 2921 },
  'pose 2, tinted light': { pix: 'c43f83c8', depth: '5ed2c359', drawn: 2520 },
  'pose 0, tinted light': { pix: '8508d0cd', depth: 'c98a0ab2', drawn: 2681 },
} as const;

describe('3D face path, golden buffers', () => {
  const runs: Record<keyof typeof GOLDEN, () => ReturnType<typeof render>> = {
    'pose 0, neutral light': () => render(POSES[0], NEUTRAL_LIGHT, H / 2),
    'pose 1, neutral light, raised horizon': () => render(POSES[1], NEUTRAL_LIGHT, H / 2 - 9),
    'pose 2, tinted light': () => render(POSES[2], TINT, H / 2 + 5),
    'pose 0, tinted light': () => render(POSES[0], TINT, H / 2),
  };
  for (const name of Object.keys(GOLDEN) as (keyof typeof GOLDEN)[]) {
    it(`${name} gives the recorded colour and depth hashes`, () => {
      const got = runs[name]();
      if (process.env.RECORD_GOLDEN) console.log('GOLDEN', JSON.stringify(name), JSON.stringify(got));
      expect(got.drawn).toBeGreaterThan(300); // the scene is really on screen
      expect(got).toEqual(GOLDEN[name]);
    });
  }
});

// ---- Floor and ceiling rows ---------------------------------------------------------------------------------------------------
// The first-person view paints the floor and the ceiling one horizontal span per row before the walls. `floorCeilingRef` is that pass
// exactly as the view first wrote it (a per-pixel `lit` closure, `fog` per row); the hashes below were recorded from it. The view's
// pass (`fillFloorCeiling`) must give these same pixels, and is also compared pixel by pixel with the reference.
const TILE = 32;
const MAP = { w: 12, h: 10 };
const FLOOR_CELLS = Array.from({ length: MAP.w * MAP.h }, (_, i) => texture(100 + (i % 7)));
const CEIL_CELLS = Array.from({ length: MAP.w * MAP.h }, (_, i) => texture(200 + (i % 5)));
const FLOOR_OUT = texture(300);
const CEIL_OUT = texture(301);
const CEILING_Z = 1.4;

interface FloorPose { x: number; y: number; a: number; eye: number; horizon: number }
const FLOOR_POSES: Record<string, FloorPose> = {
  level: { x: 6.3, y: 5.2, a: 0.4, eye: 0.5, horizon: H / 2 },
  'jump eye height': { x: 6.3, y: 5.2, a: 0.4, eye: 0.93, horizon: H / 2 },
  'looking up': { x: 2.1, y: 8.7, a: -2.2, eye: 0.5, horizon: H / 2 + 22 },
  'looking down, off the map edge': { x: 0.4, y: 0.6, a: Math.PI * 1.25, eye: 0.62, horizon: H / 2 - 20 },
  'far fog, horizon near the top': { x: 9.5, y: 2.5, a: 2.9, eye: 0.5, horizon: 6.5 },
};

function floorCeilingRef(pix: Uint32Array, pose: FloorPose, light: Light) {
  const w = W, h = H;
  const px = pose.x, py = pose.y, eye = pose.eye, horizon = pose.horizon;
  const dirX = Math.cos(pose.a), dirY = Math.sin(pose.a);
  const planeX = -dirY * PLANE, planeY = dirX * PLANE;
  const plain = isNeutral(light);
  const lit = (c: number, f: number) => (plain ? shade(c, f) : shadeRGB(c, f, light));
  const rdx0 = dirX - planeX, rdy0 = dirY - planeY;
  const rdx1 = dirX + planeX, rdy1 = dirY + planeY;
  const floorRow = (y: number, rowDist: number, cells: Texture[], fallback: Texture) => {
    const stepX = (rowDist * (rdx1 - rdx0)) / w, stepY = (rowDist * (rdy1 - rdy0)) / w;
    let fx = px + rowDist * rdx0, fy = py + rowDist * rdy0;
    const f = fog(rowDist);
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const cx = Math.floor(fx), cy = Math.floor(fy);
      const t = ((fy - cy) * TILE) & (TILE - 1), s = ((fx - cx) * TILE) & (TILE - 1);
      const inside = cx >= 0 && cy >= 0 && cx < MAP.w && cy < MAP.h;
      const tex = inside ? cells[cy * MAP.w + cx] : fallback;
      pix[row + x] = lit(tex.data[t * TILE + s], f);
      fx += stepX;
      fy += stepY;
    }
  };
  for (let y = 0; y < h; y++) {
    const dy = y + 0.5 - horizon;
    if (dy > 0) floorRow(y, (K * eye) / dy, FLOOR_CELLS, FLOOR_OUT);
    else if (dy < 0) floorRow(y, (K * (CEILING_Z - eye)) / -dy, CEIL_CELLS, CEIL_OUT);
  }
}

const FOG_TINT: Light = { r: 0.9, g: 1.05, b: 1.2, fr: 120, fg: 90, fb: 160 };
function floorCeilingNew(pose: FloorPose, light: Light): Uint32Array {
  const pix = new Uint32Array(W * H);
  const dirX = Math.cos(pose.a), dirY = Math.sin(pose.a);
  fillFloorCeiling({
    pix, w: W, h: H, px: pose.x, py: pose.y, dirX, dirY, planeX: -dirY * PLANE, planeY: dirX * PLANE, K, horizon: pose.horizon,
    eye: pose.eye, ceilingZ: CEILING_Z, mapW: MAP.w, mapH: MAP.h, floorCells: FLOOR_CELLS, ceilCells: CEIL_CELLS,
    floorFallback: FLOOR_OUT, ceilFallback: CEIL_OUT, light,
  });
  return pix;
}
function floorRun(pose: FloorPose, light: Light) {
  const ref = new Uint32Array(W * H);
  floorCeilingRef(ref, pose, light);
  const pix = floorCeilingNew(pose, light);
  return { pix: hash(pix), sameAsReference: pix.every((v, i) => v === ref[i]) };
}

const FLOOR_GOLDEN: Record<string, { pix: string; sameAsReference: boolean }> = {
  'level, neutral light': { pix: 'ed884105', sameAsReference: true },
  'level, tinted light': { pix: 'd42f4bd4', sameAsReference: true },
  'jump eye height, neutral light': { pix: '4b57a424', sameAsReference: true },
  'jump eye height, tinted light': { pix: '8e865c37', sameAsReference: true },
  'looking up, neutral light': { pix: '2bc4ac47', sameAsReference: true },
  'looking up, tinted light': { pix: 'f8b7196c', sameAsReference: true },
  'looking down, off the map edge, neutral light': { pix: '765a3bf7', sameAsReference: true },
  'looking down, off the map edge, tinted light': { pix: '50c98ac4', sameAsReference: true },
  'far fog, horizon near the top, neutral light': { pix: '219a0654', sameAsReference: true },
  'far fog, horizon near the top, tinted light': { pix: 'f8c90b2', sameAsReference: true },
  'level, tint with a fog colour': { pix: 'e665feaa', sameAsReference: true },
};

describe('floor and ceiling rows, golden pixels', () => {
  const cases: [string, FloorPose, Light][] = [];
  for (const [name, pose] of Object.entries(FLOOR_POSES)) {
    cases.push([`${name}, neutral light`, pose, NEUTRAL_LIGHT], [`${name}, tinted light`, pose, TINT]);
  }
  cases.push(['level, tint with a fog colour', FLOOR_POSES.level, FOG_TINT]);
  for (const [name, pose, light] of cases) {
    it(`${name} gives the recorded pixels`, () => {
      const got = floorRun(pose, light);
      if (process.env.RECORD_GOLDEN) console.log('FLOORGOLDEN', JSON.stringify(name), JSON.stringify(got));
      expect(got).toEqual(FLOOR_GOLDEN[name]);
    });
  }
});
