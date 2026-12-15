// Hashes the canvas-built art (plants, plant-facing materials, pet frames) inside a real browser, to check that a change
// left the plants alone and changed pets only where it meant to. Runs against a Vite dev server of the checkout (client
// modules only, no game server): `npx vite --port 33NN --strictPort` in the checkout, then
//   node tools/e2e/art-hash.mjs dump <url> <out.json> [--raw pets]
//   node tools/e2e/art-hash.mjs compare <a.json> <b.json> [--equal plant,plantTex,mat] [--outline-only pet]
// Keys: plant|<kind>|<stage>|<droop> (plantCanvas), plantTex|… (plantTexture), mat|<theme>|<leaf|leafDark|pot>
// (makeMaterials under the theme's palette, as the first-person view builds it), pet|<kind>|<color>|<dir>|<pose>|<frame>
// (petCanvas). `--raw pets` also stores each pet frame's RGBA, which `--outline-only pet` needs.
// compare: exit 1 listing every key of `a` in an `--equal` group that is missing or different in `b`; with
// `--outline-only pet`, every pet frame of `b` may differ from `a` only by outline pixels (pixels transparent in `a`,
// next to an opaque pixel of `a`, all painted in one outline colour). A recorded file is tied to the browser build that
// recorded it: compare dumps made in the same run.
import fs from 'node:fs';
import { launch } from './cdp.mjs';

function usage(message) {
  if (message) console.error(`art-hash: ${message}`);
  console.error('usage: art-hash.mjs dump <url> <out.json> [--raw pets] | compare <a.json> <b.json> [--equal g1,g2] [--outline-only pet]');
  process.exit(2);
}

// Runs in the page. Dir and pose names are TypeScript types with no runtime list, so they are spelled out here.
const PAGE_DUMP = (raw) => `(async () => {
  const petsArt = await import('/src/pets-art.ts');
  const art = await import('/src/art.ts');
  const palette = await import('/src/palette.ts');
  const pets = await import('/shared/pets.ts');
  const themes = await import('/shared/themes.ts');
  const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
  const canvasPixels = (c) => new Uint8Array(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.buffer);
  const texPixels = (t) => new Uint8Array(t.data.buffer, t.data.byteOffset, t.data.byteLength);
  const out = {};
  const put = async (key, w, h, u8, keepRaw) => {
    const digest = await crypto.subtle.digest('SHA-1', u8);
    const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    out[key] = keepRaw ? { hash, w, h, rgba: b64(u8) } : { hash, w, h };
  };
  for (const kind of Object.keys(pets.PLANT_KINDS)) {
    for (const stage of [0, 1, 2, 3]) {
      for (const droop of [false, true]) {
        const c = petsArt.plantCanvas(kind, stage, droop);
        await put('plant|' + kind + '|' + stage + '|' + droop, c.width, c.height, canvasPixels(c), false);
        const t = petsArt.plantTexture(kind, stage, droop);
        await put('plantTex|' + kind + '|' + stage + '|' + droop, t.w, t.h, texPixels(t), false);
      }
    }
  }
  for (const theme of themes.THEMES) {
    const mats = art.withPalette(palette.paletteFor(theme), art.makeMaterials);
    for (const name of ['leaf', 'leafDark', 'pot']) {
      const t = mats[name];
      if (t) await put('mat|' + theme.id + '|' + name, t.w, t.h, texPixels(t), false);
    }
  }
  for (const kind of Object.keys(pets.PET_KINDS)) {
    for (const color of [0, 1, 2]) {
      for (const dir of ['down', 'up', 'left', 'right']) {
        for (const pose of ['walk', 'sit', 'look', 'sleep']) {
          for (const frame of [0, 1]) {
            const c = petsArt.petCanvas(kind, color, dir, pose, frame);
            await put('pet|' + kind + '|' + color + '|' + dir + '|' + pose + '|' + frame, c.width, c.height, canvasPixels(c), ${raw});
          }
        }
      }
    }
  }
  return JSON.stringify(out);
})()`;

async function dump(url, file, raw) {
  const b = await launch({ port: 9362, args: ['--no-sandbox'] }); // a container has no Chrome sandbox; the page is our own dev server
  try {
    const page = await b.page(url);
    const text = await page.eval(PAGE_DUMP(raw));
    if (typeof text !== 'string') throw new Error(`the page returned no dump (${JSON.stringify(text)})`);
    const keys = JSON.parse(text);
    fs.writeFileSync(file, JSON.stringify(keys, null, 1) + '\n');
    const groups = {};
    for (const k of Object.keys(keys)) groups[k.split('|')[0]] = (groups[k.split('|')[0]] ?? 0) + 1;
    console.log(`dumped ${Object.keys(keys).length} keys to ${file}: ${JSON.stringify(groups)}`);
  } finally {
    b.close();
  }
}

// Pixels of b may differ from a only where a is transparent, next to an opaque pixel of a, in one shared colour.
function outlineOnly(key, ea, eb, outlineColour) {
  if (!ea?.rgba || !eb?.rgba) return `${key}: no raw pixels (dump both with --raw pets)`;
  if (ea.w !== eb.w || ea.h !== eb.h) return `${key}: size ${ea.w}x${ea.h} became ${eb.w}x${eb.h}`;
  const a = Buffer.from(ea.rgba, 'base64');
  const b = Buffer.from(eb.rgba, 'base64');
  const { w, h } = ea;
  const opaque = (x, y) => x >= 0 && y >= 0 && x < w && y < h && a[(y * w + x) * 4 + 3] > 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (a.readUInt32LE(o) === b.readUInt32LE(o)) continue;
      if (a[o + 3] > 0) return `${key}: opaque pixel (${x},${y}) changed`;
      if (!(opaque(x - 1, y) || opaque(x + 1, y) || opaque(x, y - 1) || opaque(x, y + 1))) {
        return `${key}: pixel (${x},${y}) changed away from the picture's edge`;
      }
      const colour = b.readUInt32LE(o);
      if (outlineColour.value === null) outlineColour.value = colour;
      else if (colour !== outlineColour.value) return `${key}: pixel (${x},${y}) is not the outline colour`;
    }
  }
  return null;
}

function compare(fileA, fileB, equal, outline) {
  const a = JSON.parse(fs.readFileSync(fileA, 'utf8'));
  const b = JSON.parse(fs.readFileSync(fileB, 'utf8'));
  const problems = [];
  const checked = {};
  for (const [key, ea] of Object.entries(a)) {
    const group = key.split('|')[0];
    if (equal.includes(group)) {
      checked[group] = (checked[group] ?? 0) + 1;
      if (!(key in b)) problems.push(`${key}: missing`);
      else if (b[key].hash !== ea.hash) problems.push(`${key}: differs`);
    }
  }
  const outlineColour = { value: null };
  for (const [key, ea] of Object.entries(a)) {
    const group = key.split('|')[0];
    if (!outline.includes(group)) continue;
    checked[`${group} (outline)`] = (checked[`${group} (outline)`] ?? 0) + 1;
    if (!(key in b)) {
      problems.push(`${key}: missing`);
      continue;
    }
    const why = outlineOnly(key, ea, b[key], outlineColour);
    if (why) problems.push(why);
  }
  for (const g of [...equal, ...outline]) {
    if (!Object.keys(checked).some((c) => c.split(' ')[0] === g)) problems.push(`group ${g}: no keys in ${fileA}`);
  }
  for (const p of problems) console.log(p);
  console.log(`${problems.length ? 'DIFFERENT' : 'equal'}: checked ${JSON.stringify(checked)}`);
  process.exit(problems.length ? 1 : 0);
}

const [mode, ...rest] = process.argv.slice(2);
const flag = (name) => {
  const i = rest.indexOf(name);
  if (i < 0) return null;
  const v = rest[i + 1];
  rest.splice(i, 2);
  return v ?? usage(`${name} needs a value`);
};
if (mode === 'dump') {
  const raw = flag('--raw') === 'pets';
  const [url, out] = rest;
  if (!url || !out) usage();
  await dump(url, out, raw);
} else if (mode === 'compare') {
  const equal = (flag('--equal') ?? '').split(',').filter(Boolean);
  const outline = (flag('--outline-only') ?? '').split(',').filter(Boolean);
  const [fa, fb] = rest;
  if (!fa || !fb) usage();
  if (!equal.length && !outline.length) usage('give --equal and/or --outline-only');
  compare(fa, fb, equal, outline);
} else {
  usage();
}
