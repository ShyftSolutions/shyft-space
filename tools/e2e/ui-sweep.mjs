#!/usr/bin/env node
// The UI sweep: walks the office through every "where you are" crossed with every "what is open", at several window sizes, and
// reports pieces that cover each other, controls that are covered or off the page, and page errors.
//
//   node tools/e2e/ui-sweep.mjs --url http://localhost:33NN --admin <token> [--quick | --full] [--only arena,status] [--out DIR] [--known FILE]
//
// Two real browsers join the office: A is measured (an admin, so Admin and Build exist), B only helps (stands next to A for a call,
// rings, chats, joins the match). Everything is reached with real clicks and keys. Always point it at a try port that runs a copy
// of the app with throwaway data: the sweep claims a desk, queues songs and starts a match. It refuses the dev ports.
// Needs Chrome or Chromium (see cdp.mjs). Exit code 1 when a BLOCKER or MAJOR that is not in the known list turns up (or got worse than the level recorded there), or when a place could not be entered, a state of a timed place could not be reached, or nothing was measured (the reason is the last line); 2 on bad use.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { FAKE_MEDIA_ARGS, api, launch, sleep } from './cdp.mjs';
import { LEVELS, MAX_REENTRIES, addCanvasPieces, afterPhaseEnd, failsRun, groupFindings, hudPieces, inRects, isKnown, judge, knownEntries, parseKnown, splitKnown, walkableTilesNear } from './ui-rules.mjs';
import { FULL_SIZES, INTENDED, OPENS, OPEN_ORDER, PHONE_SIZE, QUICK_SIZES, WHERES, inSameTalk, refusedOpens, reset, selectWheres, sizesFor, spotsNear, statesFor } from './ui-states.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const WALK_SPEED = 3.6;
const DEV_PORTS = new Set(['5173', '3001']);
const DEBUG = !!process.env.SWEEP_DEBUG;

// ------------------------------------------------------------------------------------------------ command line

function usage(msg) {
  if (msg) console.error(msg);
  console.error('usage: node tools/e2e/ui-sweep.mjs --url http://localhost:33NN --admin <token> [--quick|--full] [--only a,b] [--out DIR] [--known FILE]');
  console.error('  --quick (default): the core places, 1280x720 and 1024x768.   --full: every place, six window sizes (1280x720, 1024x768, 1440x900, 1920x1080, 900x700, 1280x600), plus 390x844 for the Character screen (long: run it as an e2e job).');
  console.error('  --only: place ids (office, desk, private, music, fp-office, fp-private, build, studio, character, match, share-large), or open ids (status, arena, call, ...).');
  console.error('  --known FILE: a JSON list of finding keys (or {key, level}) already on a card; only new or worse findings are reported.');
  process.exit(2);
}

function parseArgs(argv) {
  const o = { full: false, only: [], out: path.join(ROOT, 'ui-sweep-out') };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i] ?? usage(`${a} needs a value`);
    if (a === '--url') o.url = next();
    else if (a === '--admin') o.admin = next();
    else if (a === '--quick') o.full = false;
    else if (a === '--full') o.full = true;
    else if (a === '--only') o.only = next().split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--out') o.out = path.resolve(next());
    else if (a === '--known') o.known = path.resolve(next());
    else if (a === '--help' || a === '-h') usage();
    else usage(`unknown option ${a}`);
  }
  if (!o.url) usage('--url is required');
  let u;
  try { u = new URL(o.url); } catch { usage(`not a URL: ${o.url}`); }
  if (DEV_PORTS.has(u.port)) usage(`refusing ${u.host}: that is a dev server port. Use a try port that runs a copy with throwaway data.`);
  o.url = u.origin;
  const valid = new Set([...WHERES.flatMap((w) => [w.id, w.group].filter(Boolean)), ...Object.keys(OPENS)]);
  const bad = o.only.filter((t) => !valid.has(t));
  if (bad.length) usage(`--only does not know: ${bad.join(', ')}. Known: ${[...valid].join(', ')}`);
  return o;
}

// ------------------------------------------------------------------------------------------------ the page side

const SHOWN = (sel, text) => `(() => {
  const t = ${JSON.stringify(text ?? null)};
  for (const e of document.querySelectorAll(${JSON.stringify(sel)})) {
    const s = getComputedStyle(e), r = e.getBoundingClientRect();
    if (s.display === 'none' || s.visibility === 'hidden' || r.width <= 0 || r.height <= 0) continue;
    if (t && !(e.textContent.includes(t) || (e.title || '').includes(t) || (e.getAttribute('aria-label') || '').includes(t))) continue;
    return true;
  }
  return false;
})()`;

const CENTRE = (sel, text) => `(() => {
  const t = ${JSON.stringify(text ?? null)};
  const all = [...document.querySelectorAll(${JSON.stringify(sel)})].filter((e) => {
    if (!t) return true;
    return e.textContent.includes(t) || (e.title || '').includes(t) || (e.getAttribute('aria-label') || '').includes(t);
  });
  for (const e of all) {
    const s = getComputedStyle(e);
    if (s.display === 'none' || s.visibility === 'hidden') continue;
    e.scrollIntoView({ block: 'nearest' });
    const r = e.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const top = document.elementFromPoint(x, y);
    // Something else is on top of it: a person's click would land there, so the sweep does not click (it could press the wrong button).
    if (top && !(e.contains(top) || top.contains(e))) { const p = top.closest('[id]'); return { covered: p ? '#' + p.id : top.tagName.toLowerCase() }; }
    return { x, y };
  }
  return null;
})()`;

/** Measures every piece of the overlay and the controls in them. See ui-rules.mjs for what is done with it. */
const MEASURE = `(() => {
  const hudPieces = ${hudPieces.toString()};
  const vw = innerWidth, vh = innerHeight;
  const cs = (el) => getComputedStyle(el);
  const shown = (el) => { const s = cs(el); if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const R = (r) => ({ x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) });
  const list = [];
  const add = (el, id, extra) => { if (el && shown(el)) list.push({ el, id, ...extra }); };
  const hud = document.getElementById('hud');
  if (hud && !hud.hidden) {
    // a full-screen flash layer of the arena is not a piece; zones are not pieces, their children are
    const flash = (k) => { const r = k.getBoundingClientRect(); return r.width * r.height >= 0.9 * vw * vh; };
    for (const [el, id] of hudPieces(hud.children, flash)) add(el, id);
  }
  // #notices sits outside #hud in newer builds (shown even while the HUD is hidden); inside #hud, hudPieces already has it
  const notices = document.getElementById('notices');
  if (notices && !(hud && hud.contains(notices))) { let n = 0; for (const k of notices.children) add(k, 'notice#' + (++n)); }
  add(document.getElementById('studio'), '#studio', { fullScreen: true });
  add(document.getElementById('join'), '#join', { fullScreen: true });
  const pieceOf = (el) => { for (const p of list) if (p.el.contains(el)) return p; return null; };
  const orderOf = (p) => { const z = Number(cs(p.el).zIndex); return Number.isFinite(z) ? z : 0; };
  const above = (p, q) => orderOf(p) !== orderOf(q) ? orderOf(p) > orderOf(q) : !!(p.el.compareDocumentPosition(q.el) & Node.DOCUMENT_POSITION_PRECEDING);
  const topAt = (x, y) => { const e = document.elementFromPoint(x, y); return e ? pieceOf(e) : null; };

  const fulls = list.filter((p) => p.fullScreen);
  for (const p of list) {
    if (p.fullScreen) continue;
    const r = p.el.getBoundingClientRect();
    const top = topAt(r.left + r.width / 2, r.top + r.height / 2);
    p.beneath = !!top && top.fullScreen && fulls.length > 0;
  }
  const live = list.filter((p) => !p.beneath);
  const pairTop = {};
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const a = live[i], b = live[j];
    const ra = a.el.getBoundingClientRect(), rb = b.el.getBoundingClientRect();
    const x0 = Math.max(ra.left, rb.left), x1 = Math.min(ra.right, rb.right), y0 = Math.max(ra.top, rb.top), y1 = Math.min(ra.bottom, rb.bottom);
    if (x1 <= x0 || y1 <= y0) continue;
    const t = topAt((x0 + x1) / 2, (y0 + y1) / 2);
    const key = a.id < b.id ? a.id + '|' + b.id : b.id + '|' + a.id;
    pairTop[key] = t === a || t === b ? t.id : above(a, b) ? a.id : b.id;
  }

  const SEL = 'button, input, select, textarea, a[href], summary, [role="button"]';
  const controls = [], cut = [];
  for (const p of live) {
    for (const c of p.el.querySelectorAll(SEL)) {
      if (c.disabled || !shown(c)) continue;
      const r0 = c.getBoundingClientRect();
      let l = r0.left, t = r0.top, rr = r0.right, b = r0.bottom;
      for (let a = c.parentElement; a; a = a.parentElement) {
        const s = cs(a);
        if (/(auto|scroll|hidden|clip)/.test(s.overflow + s.overflowX + s.overflowY)) { const ar = a.getBoundingClientRect(); l = Math.max(l, ar.left); t = Math.max(t, ar.top); rr = Math.min(rr, ar.right); b = Math.min(b, ar.bottom); }
        if (a === p.el) break;
      }
      if (rr <= l || b <= t) continue; // scrolled out of its panel
      const w = rr - l, h = b - t;
      const pts = [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]].map(([fx, fy]) => [l + w * fx, t + h * fy]);
      let centreCovered = false, partCovered = false, coveredBy;
      pts.forEach(([x, y], i) => {
        if (x < 0 || y < 0 || x >= vw || y >= vh) return;
        const e = document.elementFromPoint(x, y);
        if (!e || c.contains(e) || e.contains(c)) return;
        partCovered = true; if (i === 0) centreCovered = true;
        coveredBy = coveredBy || (pieceOf(e)?.id ?? (e.id ? '#' + e.id : e.tagName.toLowerCase()));
      });
      const label = (c.getAttribute('aria-label') || c.title || c.textContent.trim() || c.placeholder || c.id || c.tagName).replace(/\\s+/g, ' ').slice(0, 24);
      controls.push({ id: p.id + ' > ' + label, piece: p.id, box: R({ left: l, top: t, width: w, height: h }), centreCovered, partCovered, coveredBy });
    }
    let n = 0;
    for (const e of p.el.querySelectorAll('*')) {
      if (n >= 12) break;
      const s = cs(e);
      if (e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1 && (s.textOverflow === 'ellipsis' || /(hidden|clip)/.test(s.overflowX)) && e.textContent.trim()) { cut.push({ id: p.id + ' ' + e.tagName.toLowerCase() + (e.className ? '.' + String(e.className).split(' ')[0] : ''), piece: p.id }); n++; }
    }
  }

  const known = new Set(['hud', 'notices', 'arenaHud', 'game']);
  const unknownFixed = [];
  for (const e of document.querySelectorAll('body *')) {
    if (known.has(e.id) || e.tagName === 'SCRIPT' || e.tagName === 'CANVAS') continue;
    const s = cs(e);
    if ((s.position !== 'fixed' && s.position !== 'sticky') || !shown(e)) continue;
    if (list.some((p) => p.el.contains(e))) continue;
    unknownFixed.push(e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className ? '.' + String(e.className).split(' ')[0] : ''));
  }
  return { viewport: { w: vw, h: vh }, pieces: list.map((p) => ({ id: p.id, box: R(p.el.getBoundingClientRect()), fullScreen: !!p.fullScreen, beneath: !!p.beneath })), pairTop, controls, cut, unknownFixed };
})()`;

// ------------------------------------------------------------------------------------------------ small helpers

async function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

const slug = (s) => s.replace(/[^a-z0-9+_-]+/gi, '-');
const fmt = (ms) => `${Math.floor(ms / 60000)}m${String(Math.round((ms % 60000) / 1000)).padStart(2, '0')}s`;

/** The newest position a player's moves have given another page. */
function posOf(observer, id) {
  for (let i = observer.frames.length - 1; i >= 0; i--) {
    const f = observer.frames[i];
    if (f.t === 'state' && f.id === id) return { x: f.x, y: f.y };
    if (f.t === 'join' && f.player.id === id) return { x: f.player.x, y: f.player.y };
  }
  const p = observer.frames.find((f) => f.t === 'welcome')?.players.find((q) => q.id === id);
  return p ? { x: p.x, y: p.y } : null;
}

/** Shortest walk over the tiles that can be walked (4 directions), as a list of tiles; null when there is none. */
function bfs(world, from, to) {
  const key = (t) => t.y * world.w + t.x;
  const seen = new Map([[key(from), null]]);
  const queue = [from];
  for (let h = 0; h < queue.length; h++) {
    const c = queue[h];
    if (c.x === to.x && c.y === to.y) {
      const path = [];
      for (let k = key(c); k !== null; k = seen.get(k) === null ? null : key(seen.get(k))) path.push({ x: k % world.w, y: Math.floor(k / world.w) });
      return path.reverse();
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = { x: c.x + dx, y: c.y + dy };
      if (n.x < 0 || n.y < 0 || n.x >= world.w || n.y >= world.h || world.block[key(n)] || seen.has(key(n))) continue;
      seen.set(key(n), c);
      queue.push(n);
    }
  }
  return null;
}

/** Writes a PNG crop of `shotFile` around the boxes, with a red frame on each. */
function writeCrop(shotFile, outFile, boxes) {
  const src = PNG.sync.read(fs.readFileSync(shotFile));
  const pad = 30;
  const x0 = Math.max(0, Math.floor(Math.min(...boxes.map((b) => b.x)) - pad)), y0 = Math.max(0, Math.floor(Math.min(...boxes.map((b) => b.y)) - pad));
  const x1 = Math.min(src.width, Math.ceil(Math.max(...boxes.map((b) => b.x + b.w)) + pad)), y1 = Math.min(src.height, Math.ceil(Math.max(...boxes.map((b) => b.y + b.h)) + pad));
  const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
  const out = new PNG({ width: w, height: h });
  PNG.bitblt(src, out, x0, y0, w, h, 0, 0);
  const put = (x, y) => { if (x < 0 || y < 0 || x >= w || y >= h) return; const i = (y * w + x) * 4; out.data[i] = 255; out.data[i + 1] = 30; out.data[i + 2] = 30; out.data[i + 3] = 255; };
  for (const b of boxes) {
    const bx0 = Math.round(b.x - x0), by0 = Math.round(b.y - y0), bx1 = Math.round(b.x + b.w - x0), by1 = Math.round(b.y + b.h - y0);
    for (let t = 0; t < 2; t++) {
      for (let x = bx0 - t; x <= bx1 + t; x++) { put(x, by0 - t); put(x, by1 + t); }
      for (let y = by0 - t; y <= by1 + t; y++) { put(bx0 - t, y); put(bx1 + t, y); }
    }
  }
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, PNG.sync.write(out));
}

// ------------------------------------------------------------------------------------------------ the run

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const started = Date.now();
  const sizes = opts.full ? FULL_SIZES : QUICK_SIZES;
  const known = opts.known ? parseKnown(fs.readFileSync(opts.known, 'utf8')) : null;
  fs.mkdirSync(opts.out, { recursive: true });

  // The shared rules (walls, rooms, desks) come from the repo itself, so walking and clicking use the real map.
  const { register } = await import('tsx/esm/api');
  register();
  const { compileWorld } = await import(path.join(ROOT, 'shared', 'world.ts'));
  const { builtInCatalog } = await import(path.join(ROOT, 'shared', 'catalog.ts'));

  const browsers = [];
  const closeAll = () => { for (const b of browsers.splice(0)) { try { b.close(); } catch { /* already gone */ } } };
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { closeAll(); process.exit(130); });
  process.on('exit', closeAll);

  const stateRecords = [];
  const rawFindings = [];
  const unreachable = [];
  const exclusive = [];
  const cropped = new Set();

  try {
    const A = await launch({ port: await freePort(), width: sizes[0][0], height: sizes[0][1], args: ['--no-sandbox', ...FAKE_MEDIA_ARGS] });
    browsers.push(A);
    const B = await launch({ port: await freePort(), width: 1280, height: 720, args: ['--no-sandbox', ...FAKE_MEDIA_ARGS] });
    browsers.push(B);
    const a = await A.page(`${opts.url}/?admin=${encodeURIComponent(opts.admin ?? '')}&uicheck`); // ?uicheck: the page publishes the canvas's room label box
    const b = await B.page(`${opts.url}/`);
    a.dialogs = []; b.dialogs = [];
    await a.join('Sweep A');
    await b.join('Sweep B');
    const wa = a.frames.find((f) => f.t === 'welcome'), wb = b.frames.find((f) => f.t === 'welcome');
    if (!wa || !wb) throw new Error('A or B did not get a welcome from the server: is the URL right and the server running?');
    a.myId = wa.id; b.myId = wb.id;
    if (!wa.isAdmin) console.error('note: A is not an admin (is --admin the server\'s token?); Admin and Build states will be unreachable');
    const layoutRes = await api(opts.url, wa.session, 'GET', '/api/layout');
    if (layoutRes.status !== 200) throw new Error(`could not read the layout (HTTP ${layoutRes.status})`);
    const world = compileWorld(layoutRes.body.layout, builtInCatalog());
    const tile = (p) => ({ x: Math.floor(p.x), y: Math.floor(p.y) });

    // ---------------------------------------------------------------------------- the helper object the state table uses
    const g = {
      A: a, B: b, sleep, world,
      /** A finding a state's own set-up has (not from a measurement): it lands in FINDINGS.md like the others. */
      flag: (f) => { rawFindings.push({ ...f, window: 'set-up', state: `${curWhere?.id ?? 'sweep'}--enter` }); },
      eval: (p, js) => (typeof js === 'function' ? p.eval(`(${js})()`) : p.eval(js)),
      shown: (p, sel, text) => p.eval(SHOWN(sel, text)),
      async click(p, sel, text) {
        const c = await p.eval(CENTRE(sel, text));
        g.cover = c?.covered ?? null;
        if (!c || c.covered) return false;
        await p.mouse('mouseMoved', c.x, c.y); await p.mouse('mousePressed', c.x, c.y); await p.mouse('mouseReleased', c.x, c.y);
        await sleep(35);
        return true;
      },
      async waitFor(p, what, ms = 1800) {
        const js = typeof what === 'function' ? `(${what})()` : SHOWN(what);
        for (const t0 = Date.now(); Date.now() - t0 < ms;) { if (await p.eval(js)) return true; await sleep(40); }
        return false;
      },
      async waitGone(p, what, ms = 1500) {
        const js = typeof what === 'function' ? `(${what})()` : SHOWN(what);
        for (const t0 = Date.now(); Date.now() - t0 < ms;) { if (!(await p.eval(js))) return true; await sleep(40); }
        return false;
      },
      /** Moves the pointer to the page's bottom-right corner, so no hover card or hover panel stays open. */
      away: (p) => p.mouse('mouseMoved', p.width - 2, p.height - 2),
      modeOf: () => a.eval(`document.querySelector('#viewToggle [aria-pressed="true"]')?.dataset.mode ?? '2d'`),
      async setMode(mode) {
        if ((await g.modeOf()) === mode) return;
        await g.click(a, `#viewToggle [data-mode="${mode}"]`);
        await sleep(350);
        await g.away(a);
      },
      /**
       * Where to stand in a room: the walkable tile (the world's own `block` grid, from `compileWorld`) nearest to the middle of the
       * room's first rect that a path leads to from the spawn point. The middle itself can be furniture (a meeting table).
       */
      roomCentre(id) {
        const r = world.areas.find((x) => x.id === id);
        if (!r) return null;
        const [x0, y0, x1, y1] = r.rects[0];
        const mid = { x: Math.floor((x0 + x1) / 2) + 0.5, y: Math.floor((y0 + y1) / 2) + 0.5 };
        const from = tile(world.spawn);
        const tiles = walkableTilesNear(world, r.rects, mid);
        return tiles.find((t) => bfs(world, from, tile(t))) ?? tiles[0] ?? mid;
      },
      /** If A stands in a private room, walks A out to the open floor, so the next place does not start with that room's call panel. */
      async leaveRoom() {
        const at = g.posA();
        if (!at || !world.areas.some((r) => r.private && inRects(r.rects, at))) return;
        const t = g.openFloor();
        await g.parkB(t);
        await g.goA(t.x, t.y);
      },
      /** A place on the open floor where desks are on the screen: the corridor between the first two desk pods. */
      openFloor() {
        const pods = world.pods.slice(0, 2);
        const open = world.areas.find((x) => x.id === 'open') ?? world.areas[0];
        const x = pods.length === 2 ? Math.floor((pods[0].rects[0][2] + pods[1].rects[0][0]) / 2) : Math.floor(world.spawn.x);
        const y = pods.length ? Math.floor((pods[0].rects[0][1] + pods[0].rects[0][3]) / 2) : Math.floor((open.rects.at(-1)[1] + open.rects.at(-1)[3]) / 2);
        return { x: x + 0.5, y: y + 0.5 };
      },
      posA: () => posOf(b, wa.id),
      posB: () => posOf(a, wb.id),
      bIsNear() { const p = g.posA(), q = g.posB(); return !!p && !!q && inSameTalk(world, p, q); },
      async walk(mover, observer, id, to) {
        for (let attempt = 0; attempt < 14; attempt++) {
          const at = posOf(observer, id);
          if (!at) { await sleep(300); continue; }
          if (Math.hypot(at.x - to.x, at.y - to.y) < 0.45) return true;
          const path = bfs(world, tile(at), tile(to)) ?? [tile(at), tile(to)];
          // the first straight run of the path
          let k = 1;
          if (path.length < 2) { path.push(tile(to)); }
          const dx = Math.sign(path[1].x - path[0].x), dy = Math.sign(path[1].y - path[0].y);
          while (k + 1 < path.length && Math.sign(path[k + 1].x - path[k].x) === dx && Math.sign(path[k + 1].y - path[k].y) === dy) k++;
          const last = path[k];
          const goal = last.x === tile(to).x && last.y === tile(to).y && k === path.length - 1 ? to : { x: last.x + 0.5, y: last.y + 0.5 };
          // line up across the run first, then walk along it
          const moves = dx !== 0 ? [['y', goal.y - at.y], ['x', goal.x - at.x]] : [['x', goal.x - at.x], ['y', goal.y - at.y]];
          for (const [axis, d] of moves) {
            if (Math.abs(d) < 0.08) continue;
            const key = axis === 'x' ? (d > 0 ? ['KeyD', 'd'] : ['KeyA', 'a']) : (d > 0 ? ['KeyS', 's'] : ['KeyW', 'w']);
            await mover.keyDown(...key);
            await sleep((Math.abs(d) / WALK_SPEED) * 1000);
            await mover.keyUp(...key);
          }
          await sleep(230);
        }
        const at = posOf(observer, id);
        return !!at && Math.hypot(at.x - to.x, at.y - to.y) < 0.8;
      },
      async goA(x, y) { if (!(await g.walk(a, b, wa.id, { x, y }))) throw new Error(`A could not walk to ${x},${y}`); },
      async goB(x, y) { if (!(await g.walk(b, a, wb.id, { x, y }))) throw new Error(`B could not walk to ${x},${y}`); },
      /** B next to A, where the server puts both in one conversation (at a desk: not seated in A's pod, or at A's own desk in a cubicle pod). */
      async nearB() {
        const p = g.posA();
        if (g.bIsNear()) return;
        for (const s of spotsNear(world, p).slice(0, 6)) { if (await g.walk(b, a, wb.id, { x: s.x, y: s.y }) && g.bIsNear()) return; }
        throw new Error('B could not get next to A');
      },
      /** B far from A (more than 9 tiles, and not in a private room A is in). Optional `keepOut`: a spot B must stay away from too. */
      async parkB(keepOut) {
        const p = g.posA();
        const q = g.posB();
        const priv = (t) => world.areas.find((r) => r.private && r.rects.some(([x0, y0, x1, y1]) => t.x >= x0 && t.x <= x1 + 1 && t.y >= y0 && t.y <= y1 + 1));
        const far = (t) => Math.hypot(t.x - (keepOut ?? p).x, t.y - (keepOut ?? p).y) > 9 && Math.hypot(t.x - p.x, t.y - p.y) > 9;
        if (q && far(q) && !priv(q)) return;
        const cands = [[34.5, 22.5], [4.5, 22.5], [34.5, 12.5], [20.5, 22.5], [4.5, 12.5], [34.5, 4.5]]
          .map(([x, y]) => ({ x, y }))
          .filter((t) => far(t) && !priv(t) && !world.block[Math.floor(t.y) * world.w + Math.floor(t.x)])
          .sort((m, n) => Math.hypot(m.x - (q?.x ?? 0), m.y - (q?.y ?? 0)) - Math.hypot(n.x - (q?.x ?? 0), n.y - (q?.y ?? 0)));
        if (!cands.length) throw new Error('no parking place for B');
        await g.goB(cands[0].x, cands[0].y);
      },
      /** The screen position of a free desk tile that nothing is drawn over, or null. */
      async deskOnScreen() {
        const p = g.posA();
        if (!p) return null;
        for (const d of [...world.desks].sort((m, n) => Math.hypot(m.seat.x - p.x, m.seat.y - p.y) - Math.hypot(n.seat.x - p.x, n.seat.y - p.y))) {
          const t = d.tiles.find((s) => world.grid[s.y]?.[s.x] === 'd') ?? d.seat;
          const [sx, sy] = a.tileXY(t.x, t.y, p.x, p.y, world.w, world.h, 2);
          if (sx < 4 || sy < 4 || sx > a.width - 4 || sy > a.height - 4) continue;
          if (await a.eval(`document.elementFromPoint(${sx}, ${sy})?.id === 'game'`)) return { x: sx, y: sy };
        }
        return null;
      },
    };

    // ---------------------------------------------------------------------------- measuring
    // The `when` selectors of the intended list: an entry applies in a state only when its selector matches in the page.
    const WHEN_SELECTORS = [...new Set(INTENDED.map((e) => e[3]?.when).filter(Boolean))];
    let errorsSeen = 0;
    // The page settles on its own clock (the area name is re-placed on a quarter-second tick), so a reading right after a resize or an
    // open/close can show a position that is gone a moment later. `changedAt` is stamped by every resize and open/close; a state is
    // measured once at least SETTLE_MIN ms have passed since then and two readings in a row give the same boxes (at most SETTLE_CAP).
    const SETTLE_MIN = 300, SETTLE_CAP = 1000;
    let changedAt = Date.now();
    const boxesOf = (s) => JSON.stringify([s.pieces.map((p) => [p.id, p.box]), s.controls.map((c) => [c.id, c.box])]);
    async function settled() {
      let prev = null, state;
      for (;;) {
        state = await a.eval(MEASURE);
        const sig = boxesOf(state), since = Date.now() - changedAt;
        if (since >= SETTLE_CAP || (since >= SETTLE_MIN && sig === prev)) return state;
        prev = sig;
        await sleep(100);
      }
    }
    async function measure(whereId, stateId, size, mode) {
      const label = `${size[0]}x${size[1]}`;
      const state = await settled();
      // What the canvas draws (the 2D room label) comes from the page with ?uicheck. The first-person small map is the page's own #minimap, measured with the pieces.
      const boxes = await a.eval(`(() => { const u = window.__shyftUi; return u && typeof u.canvasBoxes === 'function' ? u.canvasBoxes() : null; })()`);
      addCanvasPieces(state, boxes);
      state.errors = a.consoleLines.slice(errorsSeen).filter((l) => l.startsWith('exception:')).map((l) => l.slice(11).trim().split('\n')[0]);
      errorsSeen = a.consoleLines.length;
      const matched = [];
      for (const sel of WHEN_SELECTORS) if (await a.eval(`!!document.querySelector(${JSON.stringify(sel)})`)) matched.push(sel);
      const findings = judge(state, INTENDED, matched).map((f) => ({ ...f, window: label, state: `${whereId}--${stateId}` }));
      return { state, findings, label };
    }

    async function record(whereId, stateId, size, mode, takeShot) {
      const { state, findings, label } = await measure(whereId, stateId, size, mode);
      const name = `${whereId}--${slug(stateId)}`;
      const shotRel = path.join('shots', label, `${name}.png`);
      const worth = findings.filter((f) => f.level !== 'NOTE' && !cropped.has(`${f.rule}|${label}|${f.a}|${f.b ?? ''}`));
      let shotTaken = false;
      if (takeShot || worth.length) {
        fs.mkdirSync(path.join(opts.out, 'shots', label), { recursive: true });
        await a.shot(path.join(opts.out, shotRel));
        shotTaken = true;
      }
      let n = 0;
      for (const f of findings) {
        const ck = `${f.rule}|${label}|${f.a}|${f.b ?? ''}`;
        if (f.level === 'NOTE' || cropped.has(ck) || !shotTaken) continue;
        const boxes = [f.a, f.b].filter(Boolean).map((id) => state.pieces.find((p) => p.id === id)?.box ?? state.controls.find((c) => c.id === id)?.box).filter(Boolean);
        if (!boxes.length) continue;
        cropped.add(ck);
        const cropRel = path.join('crops', label, `${name}--${f.rule}-${++n}.png`);
        try { writeCrop(path.join(opts.out, shotRel), path.join(opts.out, cropRel), boxes); f.picture = cropRel; } catch { f.picture = shotRel; }
      }
      for (const f of findings) { f.picture ??= shotTaken ? shotRel : undefined; rawFindings.push(f); }
      stateRecords.push({ window: label, where: whereId, state: stateId, picture: shotTaken ? shotRel : null, pieces: state.pieces.map((p) => ({ id: p.id, ...p.box })), controls: state.controls.length, findings: findings.map((f) => ({ level: f.level, rule: f.rule, a: f.a, b: f.b, px: f.px })) });
    }

    // ---------------------------------------------------------------------------- opening and closing
    const closure = (ids) => { const out = new Set(ids); for (const id of ids) for (const n of OPENS[id].needs ?? []) out.add(n); return OPEN_ORDER.filter((id) => out.has(id)); };
    // What is open is read from the page each time (a notice times out, a hover panel closes itself), never remembered.
    const PROBES = OPEN_ORDER.map((id) => [id, OPENS[id].probe.sel, OPENS[id].probe.min ?? 1]);
    const PROBE_JS = `(() => { const out = []; for (const [id, sel, min] of ${JSON.stringify(PROBES)}) { let n = 0; for (const e of document.querySelectorAll(sel)) { const s = getComputedStyle(e), r = e.getBoundingClientRect(); if (s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0) n++; } if (n >= min) out.push(id); } return out; })()`;
    const openNow = () => a.eval(PROBE_JS);
    let curSize = null;
    let curWhere = { opens: [] };
    async function sizeTo(size) {
      if (curSize && curSize[0] === size[0] && curSize[1] === size[1]) return;
      await a.resize(size[0], size[1]);
      curSize = size;
      changedAt = Date.now();
      await sleep(100);
    }
    /** Opens what `target` names (and what those need), closes everything else, and says which wanted ones would not stay open. */
    async function goto(target) {
      await sizeTo(sizes[0]); // states are opened at the first size, then measured at each
      const refused = refusedOpens(curWhere, closure(target));
      const want = closure(target).filter((id) => !refused.includes(id));
      let open = await openNow();
      for (const id of [...OPEN_ORDER].reverse()) if (!want.includes(id) && open.includes(id)) await OPENS[id].close(g);
      for (const id of want) if (!open.includes(id)) await OPENS[id].open(g);
      open = await openNow();
      const stray = open.filter((id) => !want.includes(id));
      if (stray.length) { for (const id of stray.reverse()) await OPENS[id].close(g); open = await openNow(); }
      await sleep(40);
      changedAt = Date.now();
      return [...refused, ...want.filter((id) => !open.includes(id))];
    }

    /** Closes every panel the last place left open (an open Pets panel covers the Arena button the next place needs). */
    const closeAllOpen = () => goto([]).catch(() => { /* the place's own enter() starts from a clean page anyway */ });
    /** Notes a state that could not be reached, with a picture of the page as it was left. */
    async function fail(where, state, e) {
      const rel = path.join('shots', 'unreachable', `${where}--${slug(state)}.png`);
      try { fs.mkdirSync(path.join(opts.out, 'shots', 'unreachable'), { recursive: true }); await a.shot(path.join(opts.out, rel)); } catch { /* no picture */ }
      unreachable.push({ where, state, window: '*', reason: e.message, picture: rel });
    }

    // ---------------------------------------------------------------------------- the walk
    const wheres = selectWheres(opts.only, opts.full);
    const runSizes = opts.full && wheres.some((w) => w.phone) ? [...sizes, PHONE_SIZE] : sizes;
    console.log(`sweep: ${wheres.map((w) => w.id).join(', ')} · ${runSizes.map((s) => s.join('x')).join(', ')} · ${opts.url}`);
    for (const where of wheres) {
      const t0 = Date.now();
      curSize = null;
      await closeAllOpen();
      curWhere = where;
      try { await where.enter(g); } catch (e) {
        await fail(where.id, 'enter', e);
        console.log(`  ${where.id}: cannot get there: ${e.message}`);
        continue;
      }
      await sleep(250);
      const mode = await g.modeOf();
      let todo = statesFor(where, opts.only);
      const dead = new Set();
      let count = 0, strikes = 0, entries = 1;
      while (todo.length) {
        // A timed place (a match phase) ends on its own clock. When it ends, it is entered again (the next round) and the states
        // still to do are carried on with; after MAX_REENTRIES entries in a row that add no state, the rest was not looked at.
        let ended = false, added = 0;
        for (const st of [...todo]) {
          if (where.live && !(await where.live(g))) { ended = true; break; }
          if (st.opens.some((o) => dead.has(o))) { todo = todo.filter((x) => x !== st); continue; }
          const ts = Date.now(), nStates = stateRecords.length, nRaw = rawFindings.length;
          try {
            const missing = await goto(st.opens);
            if (missing.length && where.live && !(await where.live(g))) { ended = true; break; } // the phase ended while opening: not "cannot be open together"
            if (missing.length) { exclusive.push({ where: where.id, state: st.id, missing }); todo = todo.filter((x) => x !== st); continue; }
            for (const size of sizesFor(where, opts.full)) {
              await sizeTo(size);
              await record(where.id, st.id, size, mode, st.opens.length <= 1);
            }
            if (where.live && !(await where.live(g))) { stateRecords.length = nStates; rawFindings.length = nRaw; ended = true; break; } // the phase ended during this state: its readings are not the state
            count++; added++;
            todo = todo.filter((x) => x !== st);
          } catch (e) {
            if (where.live && !(await where.live(g))) { stateRecords.length = nStates; rawFindings.length = nRaw; ended = true; break; }
            await fail(where.id, st.id, e);
            if (st.opens.length === 1) dead.add(st.opens[0]);
            todo = todo.filter((x) => x !== st);
          }
          if (DEBUG) console.log(`    ${where.id}--${st.id}: ${Date.now() - ts} ms`);
        }
        if (!ended) break;
        const next = afterPhaseEnd(strikes, added);
        strikes = next.strikes;
        const lose = (why) => { for (const st of todo) unreachable.push({ where: where.id, state: st.id, window: '*', reason: why, lost: true }); todo = []; };
        if (next.giveUp) { lose(`the phase ended and ${MAX_REENTRIES} entries in a row measured nothing new`); break; }
        console.log(`  ${where.id}: the phase ended; entering again for the ${todo.length} states left`);
        try { curSize = null; await closeAllOpen(); await where.enter(g); entries++; await sleep(250); } catch (e) {
          await fail(where.id, 'enter', e);
          lose(`the phase ended and the place could not be entered again: ${e.message}`);
          break;
        }
      }
      console.log(`  ${where.id}: ${count} states in ${fmt(Date.now() - t0)}${entries > 1 ? ` (${entries} entries)` : ''}`);
    }
    try { await reset(g); } catch { /* the browsers are closed next anyway */ }

    // ---------------------------------------------------------------------------- outputs
    const groups = groupFindings(rawFindings);
    const split = known ? splitKnown(groups, known) : { fresh: groups, known: [] };
    const count = (list) => Object.fromEntries(LEVELS.map((l) => [l, list.filter((x) => x.level === l).length]));
    const elapsed = Date.now() - started;
    const header = `# UI sweep findings\n\nRun: ${new Date().toISOString()} · ${opts.url} · ${opts.full ? 'full' : 'quick'} · windows ${runSizes.map((s) => s.join('x')).join(', ')} · ${stateRecords.length} measurements · took ${fmt(elapsed)}\n\n`
      + `New: ${LEVELS.map((l) => `${count(split.fresh)[l]} ${l}`).join(', ')}${known ? ` · known (not shown): ${split.known.length}` : ''}\n\n`;
    const line = (x) => `- **${x.level}** ${x.window} · \`${x.states[0]}\` · ${x.text}${x.px === undefined ? '' : ` · ${x.px} px`}${x.states.length > 1 ? ` · in ${x.states.length} states` : ''}${x.pictures[0] ? ` · ${x.pictures[0]}` : ''}`;
    let md = header;
    for (const level of LEVELS) {
      const list = split.fresh.filter((x) => x.level === level);
      if (list.length) md += `## ${level} (${list.length})\n\n${list.map(line).join('\n')}\n\n`;
    }
    if (!split.fresh.length) md += 'Nothing new.\n\n';
    if (unreachable.length) md += `## Could not be reached (${unreachable.length})\n\n${unreachable.map((u) => `- ${u.where} / ${u.state}: ${u.reason}${u.picture ? ` · ${u.picture}` : ''}`).join('\n')}\n\n`;
    if (exclusive.length) md += `## Cannot be open together (${exclusive.length})\n\n${exclusive.map((u) => { const held = refusedOpens(WHERES.find((w) => w.id === u.where) ?? {}, u.missing); return `- ${u.where} / ${u.state}: ${held.length ? `${held.join(', ')} refuses to open here (build mode holds the side slot)` : `${u.missing.join(', ')} closed when the other opened`}`; }).join('\n')}\n\n`;
    fs.writeFileSync(path.join(opts.out, 'FINDINGS.md'), md);
    fs.writeFileSync(path.join(opts.out, 'report.json'), JSON.stringify({
      run: { url: opts.url, mode: opts.full ? 'full' : 'quick', windows: runSizes.map((s) => s.join('x')), only: opts.only, ms: elapsed, at: new Date().toISOString() },
      counts: { new: count(split.fresh), known: count(split.known) },
      keys: groups.map((x) => x.key),
      groups: groups.map(({ key, level, rule, a: pa, b: pb, text, px, window, states, pictures }) => ({ key, level, rule, a: pa, b: pb, text, px, window, states, pictures, known: known ? isKnown({ key, level }, known) : false })),
      unreachable, exclusive, states: stateRecords,
    }, null, 1));
    // Every key of this run, ready to be used as a known list for the next one.
    fs.writeFileSync(path.join(opts.out, 'known-keys.json'), JSON.stringify(knownEntries(groups), null, 1));

    console.log(`done in ${fmt(elapsed)}: new ${LEVELS.map((l) => `${count(split.fresh)[l]} ${l}`).join(', ')}${known ? `; known ${split.known.length}` : ''}; unreachable ${unreachable.length}; findings in ${path.join(opts.out, 'FINDINGS.md')}`);
    // A run that could not look must not pass: a place that could not be entered, or nothing measured at all, is a failure (exit 1).
    // A state skipped because a timed phase kept ending (lost) fails the run too.
    const notEntered = [...new Set(unreachable.filter((u) => u.state === 'enter').map((u) => u.where))];
    const lost = unreachable.filter((u) => u.lost);
    const problem = notEntered.length ? `could not enter ${notEntered.join(', ')}: those places were not checked`
      : lost.length ? `${lost.length} states of ${[...new Set(lost.map((u) => u.where))].join(', ')} were not checked (the phase kept ending): ${lost.slice(0, 6).map((u) => u.state).join(', ')}${lost.length > 6 ? ', ...' : ''}`
      : stateRecords.length === 0 ? 'nothing was measured' : null;
    process.exitCode = problem || failsRun(split.fresh) ? 1 : 0;
    if (problem) console.log(`FAILED: ${problem}`);
  } finally {
    closeAll();
  }
}

main().catch((e) => { console.error(e?.stack ?? e); process.exitCode = 2; });
