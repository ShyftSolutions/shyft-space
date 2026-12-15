// Compares two PNGs of the same size and reports where they differ, to check a renderer change touched only the
// pixels it meant to: `node tools/e2e/png-diff.mjs <a.png> <b.png> [--mask out.png] [--json]`
// Prints the changed-pixel count, the share of the picture changed, the largest channel difference and the boxes of
// changed regions (4-connected, boxes closer than 4 px merged). `--mask` writes a PNG with changed pixels in red over a
// faded copy of `a`; `--json` prints one JSON object instead of text. Exit 0 = compared (changed or not), 2 = bad input.
import fs from 'node:fs';
import { PNG } from 'pngjs';

const MERGE_PX = 4;

function fail(message) {
  console.error(`png-diff: ${message}`);
  process.exit(2);
}

const args = process.argv.slice(2);
const files = [];
let maskPath = null;
let json = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--mask') maskPath = args[++i] ?? fail('--mask needs a file name');
  else if (args[i] === '--json') json = true;
  else files.push(args[i]);
}
if (files.length !== 2) fail('usage: png-diff.mjs <a.png> <b.png> [--mask out.png] [--json]');

const read = (file) => {
  try {
    return PNG.sync.read(fs.readFileSync(file));
  } catch (err) {
    return fail(`cannot read ${file}: ${err.message}`);
  }
};
const a = read(files[0]);
const b = read(files[1]);
if (a.width !== b.width || a.height !== b.height) {
  fail(`sizes differ: ${a.width}x${a.height} against ${b.width}x${b.height}`);
}

const { width: w, height: h } = a;
const changed = new Uint8Array(w * h);
let count = 0;
let maxDelta = 0;
for (let i = 0; i < w * h; i++) {
  let d = 0;
  for (let c = 0; c < 4; c++) d = Math.max(d, Math.abs(a.data[i * 4 + c] - b.data[i * 4 + c]));
  if (d > 0) {
    changed[i] = 1;
    count++;
    if (d > maxDelta) maxDelta = d;
  }
}

// Regions: flood fill over 4-neighbours, one box per region.
const seen = new Uint8Array(w * h);
let boxes = [];
const stack = [];
for (let start = 0; start < w * h; start++) {
  if (!changed[start] || seen[start]) continue;
  const box = { x0: w, y0: h, x1: -1, y1: -1 };
  seen[start] = 1;
  stack.push(start);
  while (stack.length) {
    const i = stack.pop();
    const x = i % w;
    const y = (i - x) / w;
    if (x < box.x0) box.x0 = x;
    if (y < box.y0) box.y0 = y;
    if (x > box.x1) box.x1 = x;
    if (y > box.y1) box.y1 = y;
    const next = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
    for (const n of next) {
      if (n >= 0 && changed[n] && !seen[n]) {
        seen[n] = 1;
        stack.push(n);
      }
    }
  }
  boxes.push(box);
}

// Merge boxes whose gap is under MERGE_PX on both axes, until nothing merges.
const near = (p, q) =>
  p.x0 - q.x1 <= MERGE_PX && q.x0 - p.x1 <= MERGE_PX && p.y0 - q.y1 <= MERGE_PX && q.y0 - p.y1 <= MERGE_PX;
for (let merged = true; merged; ) {
  merged = false;
  const out = [];
  for (const box of boxes) {
    const hit = out.find((o) => near(o, box));
    if (hit) {
      hit.x0 = Math.min(hit.x0, box.x0);
      hit.y0 = Math.min(hit.y0, box.y0);
      hit.x1 = Math.max(hit.x1, box.x1);
      hit.y1 = Math.max(hit.y1, box.y1);
      merged = true;
    } else {
      out.push({ ...box });
    }
  }
  boxes = out;
}
boxes.sort((p, q) => p.y0 - q.y0 || p.x0 - q.x0);
const rects = boxes.map((r) => ({ x: r.x0, y: r.y0, w: r.x1 - r.x0 + 1, h: r.y1 - r.y0 + 1 }));

if (maskPath) {
  const mask = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    if (changed[i]) {
      mask.data[o] = 255;
      mask.data[o + 1] = 0;
      mask.data[o + 2] = 0;
    } else {
      const grey = Math.round((a.data[o] + a.data[o + 1] + a.data[o + 2]) / 3);
      const faded = Math.round(255 - (255 - grey) * 0.3);
      mask.data[o] = mask.data[o + 1] = mask.data[o + 2] = faded;
    }
    mask.data[o + 3] = 255;
  }
  fs.writeFileSync(maskPath, PNG.sync.write(mask));
}

const percent = (count / (w * h)) * 100;
if (json) {
  console.log(JSON.stringify({ width: w, height: h, changed: count, percent, maxDelta, boxes: rects }));
} else {
  console.log(`${count} changed (${percent.toFixed(4)}% of ${w}x${h}), max channel delta ${maxDelta}`);
  for (const r of rects) console.log(`box x=${r.x} y=${r.y} w=${r.w} h=${r.h}`);
}
