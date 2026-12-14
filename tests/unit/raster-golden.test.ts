// Golden test: fixed scenes through the 3D face path (visibleFaces, near-plane clipping, perspective fill, depth ties, fog and light)
// must keep producing exactly the same colour and depth buffers. The hashes were recorded on the code before the scratch-buffer
// change, so a refactor of fillFace / clipNear / toCamera / visibleFaces that moves one pixel fails here.
import { describe, expect, it } from 'vitest';
import type { Texture } from '../../src/art';
import { makeCam, visibleFaces, type Face } from '../../src/mesh3d';
import { fillFace, NEUTRAL_LIGHT, type Light, type Target } from '../../src/raster';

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
