// The rules of the UI sweep as pure functions: boxes in, findings out. No browser here, so the unit tests can check them.
// A "piece" is one visible block of the page overlay (a panel, a pill, a notice); a "control" is a button, field or link inside one.

export const LEVELS = ['BLOCKER', 'MAJOR', 'MINOR', 'NOTE'];
const rank = (l) => LEVELS.indexOf(l);
/** The worse of two levels. */
export const worse = (a, b) => (rank(a) <= rank(b) ? a : b);
/** Levels that fail a run when they are new. */
export const FAILING = ['BLOCKER', 'MAJOR'];

/** Pieces closer than this (CSS pixels) are a MINOR finding. */
export const MIN_GAP = 8;
/** An overlap of at least this share of the smaller piece is a MAJOR finding. */
export const MAJOR_SHARE = 0.1;
/** Rounding room (CSS pixels): pieces over a page edge, or short of MIN_GAP, by no more than this are not findings. */
export const TOLERANCE = 0.5;
/** Controls smaller than this (CSS pixels) in either direction are a NOTE. */
export const MIN_TARGET = 24;

export const area = (b) => Math.max(0, b.w) * Math.max(0, b.h);

/** The overlap of two boxes, or null. */
export function intersect(a, b) {
  const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** Overlap area as a share of the smaller box (0 to 1). */
export function overlapShare(a, b) {
  const i = intersect(a, b);
  const smaller = Math.min(area(a), area(b));
  return i && smaller > 0 ? area(i) / smaller : 0;
}

/** The empty distance between two boxes (0 when they touch or overlap). */
export function gapBetween(a, b) {
  const dx = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w));
  const dy = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h));
  return Math.hypot(dx, dy);
}

/** How much of a box lies outside the page: 0 (inside), up to 1 (all outside), and whether its middle is outside. */
export function offscreen(b, vw, vh) {
  const inside = intersect(b, { x: 0, y: 0, w: vw, h: vh });
  const total = area(b);
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  return { share: total > 0 ? 1 - (inside ? area(inside) : 0) / total : 0, centre: cx < 0 || cy < 0 || cx > vw || cy > vh };
}

/** How far (CSS pixels) a box reaches past any edge of the page; 0 when it is inside. */
export function overhang(b, vw, vh) {
  return Math.max(0, -b.x, -b.y, b.x + b.w - vw, b.y + b.h - vh);
}

const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** An id in the intended list, or a pattern: `notice#*` stands for any notice (`notice#1`, `notice#2`, ...). */
const sameId = (pattern, id) => pattern === id || (pattern.endsWith('#*') && id.startsWith(pattern.slice(0, -1)) && /^\d+$/.test(id.slice(pattern.length - 1)));

/**
 * True when the pair is listed as an intended overlap (order does not matter). `intended` is `[a, b, reason, { when? }?][]`; an id may end in `#*`.
 * An entry with `{ when: '<selector>' }` applies only when that selector is in `matched` (the selectors that matched in this state; none by default).
 */
export function isIntended(intended, a, b, matched = []) {
  const on = new Set(matched ?? []);
  return (intended ?? []).some(([x, y, , opts]) => (!opts?.when || on.has(opts.when)) && ((sameId(x, a) && sameId(y, b)) || (sameId(x, b) && sameId(y, a))));
}

const px = (n) => `${Math.round(n)} px`;

/**
 * Findings for one measured state.
 * `state`: `{ viewport: {w, h}, pieces: [{id, box, fullScreen?, beneath?}], pairTop?: {"a|b": id}, controls: [{id, piece, box, centreCovered?, coveredBy?, partCovered?}],
 *  errors?: string[], cut?: {id, piece}[], unknownFixed?: string[] }`; `intended`: `[a, b, reason][]`.
 * `matched`: the `when` selectors of `intended` that matched in this state (default none, so a `when` entry never applies without it).
 * An intended pair is skipped for piece overlaps and for controls one covers of the other.
 * A finding is `{ level, rule, a, b?, px?, text }`.
 */
export function judge(state, intended = [], matched = []) {
  const out = [];
  const { w: vw, h: vh } = state.viewport;
  const add = (level, rule, a, b, text, size) => out.push({ level, rule, a, ...(b ? { b } : {}), ...(size === undefined ? {} : { px: Math.round(size) }), text });
  // What a person sees: pieces that a full-screen screen (Character, studio) hides underneath are not part of the picture.
  const pieces = state.pieces.filter((p) => !p.beneath);

  for (let i = 0; i < pieces.length; i++) {
    for (let j = i + 1; j < pieces.length; j++) {
      const p = pieces[i], q = pieces[j];
      if (isIntended(intended, p.id, q.id, matched)) continue;
      const k = pairKey(p.id, q.id);
      const top = state.pairTop?.[k];
      if (p.fullScreen || q.fullScreen) {
        // A full-screen screen with something drawn over it.
        const screen = p.fullScreen ? p : q, other = p.fullScreen ? q : p;
        const inter = intersect(screen.box, other.box);
        if (inter && top !== screen.id) add('MAJOR', 'over-fullscreen', other.id, screen.id, `${other.id} is drawn over the full-screen ${screen.id}`, Math.sqrt(area(inter)));
        continue;
      }
      const inter = intersect(p.box, q.box);
      const over = top === q.id ? q : p, under = over === p ? q : p;
      if (inter) {
        const share = overlapShare(p.box, q.box);
        const level = share >= MAJOR_SHARE ? 'MAJOR' : 'MINOR';
        add(level, 'overlap', over.id, under.id, `${over.id} covers ${under.id} (${Math.round(share * 100)}% of the smaller)`, Math.sqrt(area(inter)));
      } else {
        const gap = gapBetween(p.box, q.box);
        if (gap < MIN_GAP - TOLERANCE) add('MINOR', 'close', p.id, q.id, `${p.id} and ${q.id} are ${px(gap)} apart`, gap);
      }
    }
  }

  for (const p of pieces) {
    if (p.fullScreen) continue;
    if (overhang(p.box, vw, vh) <= TOLERANCE) continue;
    const off = offscreen(p.box, vw, vh);
    if (off.share >= MAJOR_SHARE) add('MAJOR', 'offscreen-piece', p.id, undefined, `${p.id} is ${Math.round(off.share * 100)}% off the page`, off.share * area(p.box));
    else if (off.share > 0) add('MINOR', 'offscreen-piece', p.id, undefined, `${p.id} sticks out of the page a little`, off.share * area(p.box));
  }

  // Controls: one finding per (rule, piece, what covers it), however many controls it touches.
  const byControl = new Map();
  const tally = (level, rule, a, b, c, size) => {
    const key = `${rule}|${a}|${b ?? ''}`;
    const t = byControl.get(key);
    const label = c.id.includes(' > ') ? c.id.slice(c.id.indexOf(' > ') + 3) : c.id;
    if (t) { t.n++; t.size = Math.max(t.size, size ?? 0); }
    else byControl.set(key, { level, rule, a, b, n: 1, first: label, size: size ?? 0 });
  };
  for (const c of state.controls ?? []) {
    if (!pieces.some((p) => p.id === c.piece)) continue; // its piece is hidden under a full-screen screen
    const off = offscreen(c.box, vw, vh);
    const by = c.coveredBy && c.coveredBy !== c.piece ? c.coveredBy : null; // something inside the same piece is its own layout, not a clash between pieces
    const onPurpose = by && isIntended(intended, by, c.piece, matched);
    if (off.centre) tally('BLOCKER', 'offscreen-center', c.piece, undefined, c);
    else if (c.centreCovered && by && !onPurpose) tally('BLOCKER', 'covered-center', by, c.piece, c, Math.min(c.box.w, c.box.h));
    else if (off.share > 0.02) tally('MAJOR', 'offscreen-part', c.piece, undefined, c, off.share * area(c.box));
    else if (c.partCovered && by && !onPurpose) tally('MAJOR', 'covered-part', by, c.piece, c, Math.min(c.box.w, c.box.h));
    if (c.box.w < MIN_TARGET || c.box.h < MIN_TARGET) tally('NOTE', 'small-target', c.piece, undefined, c);
  }
  const plural = (n, one, many) => (n === 1 ? one : many);
  for (const t of byControl.values()) {
    const what = `${t.n} ${plural(t.n, 'control', 'controls')} in ${t.b ?? t.a} (for example "${t.first}")`;
    const text = {
      'offscreen-center': `${what} ${plural(t.n, 'is', 'are')} off the page`,
      'covered-center': `${t.a} covers the middle of ${t.n} ${plural(t.n, 'control', 'controls')} in ${t.b} (for example "${t.first}")`,
      'offscreen-part': `${what} ${plural(t.n, 'is', 'are')} partly off the page`,
      'covered-part': `${t.a} covers part of ${t.n} ${plural(t.n, 'control', 'controls')} in ${t.b} (for example "${t.first}")`,
      'small-target': `${what} ${plural(t.n, 'is', 'are')} smaller than ${MIN_TARGET} px`,
    }[t.rule];
    add(t.level, t.rule, t.a, t.b, text, t.size);
  }

  for (const c of state.cut ?? []) add('NOTE', 'cut-text', c.id, undefined, `text in ${c.id} is cut off`);
  for (const id of state.unknownFixed ?? []) add('NOTE', 'unknown-fixed', id, undefined, `${id} is a fixed element the state table does not know`);
  for (const e of state.errors ?? []) add('BLOCKER', 'page-error', String(e).slice(0, 80), undefined, `page error: ${String(e).slice(0, 160)}`);
  return out;
}

/** The identity of a finding for the known list: the rule, the window, and the two pieces (the pair in a fixed order). */
export function findingKey(f, windowName) {
  const [a, b] = f.b ? [f.a, f.b].sort() : [f.a, ''];
  return `${f.rule}|${windowName}|${a}|${b}`;
}

/**
 * Groups the findings of many states by their key: one entry per (rule, window, pieces), with the worst level, the largest
 * size and every state it appeared in.
 */
export function groupFindings(list) {
  const groups = new Map();
  for (const f of list) {
    const key = findingKey(f, f.window);
    const g = groups.get(key);
    if (!g) groups.set(key, { key, ...f, states: [f.state], pictures: f.picture ? [f.picture] : [] });
    else {
      g.level = worse(g.level, f.level);
      if ((f.px ?? 0) > (g.px ?? 0)) { g.px = f.px; g.text = f.text; }
      g.states.push(f.state);
      if (f.picture) g.pictures.push(f.picture);
    }
  }
  return [...groups.values()].sort((x, y) => rank(x.level) - rank(y.level) || x.key.localeCompare(y.key));
}

/**
 * A known-list file's contents as a Map from key to the level recorded with it (null for a plain key: any level counts as known).
 * The file is an array or `{ keys: [...] }` whose entries are keys (strings) or `{ key, level }`.
 */
export function parseKnown(text) {
  const data = JSON.parse(text);
  const list = Array.isArray(data) ? data : data?.keys;
  const bad = () => new Error('the known list must be a JSON array of finding keys or { "key": ..., "level": ... } entries (or { "keys": [...] })');
  if (!Array.isArray(list)) throw bad();
  const known = new Map();
  for (const e of list) {
    if (typeof e === 'string') known.set(e, null);
    else if (e && typeof e.key === 'string' && (e.level === undefined || LEVELS.includes(e.level))) known.set(e.key, e.level ?? null);
    else throw bad();
  }
  return known;
}

/** True when the group is on the known list and not worse than the level recorded there. `known` is a Map from `parseKnown` (or a Set of keys). */
export function isKnown(group, known) {
  if (!known.has(group.key)) return false;
  const recorded = known instanceof Map ? known.get(group.key) : null;
  return !recorded || rank(group.level) >= rank(recorded);
}

/** Splits groups into new ones and known ones (a known one that got worse is new). */
export function splitKnown(groups, known) {
  return { fresh: groups.filter((g) => !isKnown(g, known)), known: groups.filter((g) => isKnown(g, known)) };
}

/** What a run writes as its known-keys file: every group's key with its level. */
export const knownEntries = (groups) => groups.map((g) => ({ key: g.key, level: g.level }));

/** True when any group fails a run (BLOCKER or MAJOR). */
export const failsRun = (groups) => groups.some((g) => FAILING.includes(g.level));

/** The unordered pairs of `ids` (in order, never an id with itself). */
export function pairsOf(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) out.push([ids[i], ids[j]]);
  return out;
}

/** How many times a timed place is entered again after its phase ended without anything new being measured. */
export const MAX_REENTRIES = 3;

/**
 * Bookkeeping after a timed phase ended: `strikes` counts the re-entries in a row that added no state; `added` is what the entry
 * that just ended measured. Gives the new count and whether to stop trying (what is still missing was not looked at).
 */
export function afterPhaseEnd(strikes, added, max = MAX_REENTRIES) {
  const next = added > 0 ? 0 : strikes + 1;
  return { strikes: next, giveUp: next >= max };
}

/**
 * The overlay's pieces as `[element, id]`, from `#hud`'s children. A `[data-hud-zone]` wrapper is not a piece: its children are
 * (zones may nest), and neither is `#hintLine` (the one-line wrapper of the hints: each hint is a piece with its own id). Pieces keep
 * their element ids (`#bar`, `#placeChip`, `#people`, `#viewToggle`, `#minimap`, ...); an element without one is named by its first class
 * inside a zone, else by its tag. `.sr` elements (screen-reader-only text, a 1 px box) are not pieces. `isFlash(el)` drops the arena's
 * full-screen flash layers. Self-contained on purpose: the sweep sends its source into the page (`hudPieces.toString()`).
 */
export function hudPieces(children, isFlash) {
  const out = [];
  const walk = (kids, inZone) => {
    for (const c of kids) {
      if (c.dataset && c.dataset.hudZone !== undefined) { walk(c.children, true); continue; }
      if (c.id === 'hintLine') { walk(c.children, true); continue; }
      if (String(c.className).split(' ').includes('sr')) continue;
      if (c.id === 'notices') { let i = 0; for (const k of c.children) out.push([k, 'notice#' + (++i)]); }
      else if (c.id === 'arenaHud') {
        for (const k of c.children) {
          if (isFlash && isFlash(k)) continue;
          out.push([k, '#arenaHud>' + (k.id ? '#' + k.id : '.' + String(k.className).split(' ')[0])]);
        }
      } else if (c.id) out.push([c, '#' + c.id]);
      else if (inZone) out.push([c, '.' + String(c.className).split(' ')[0]]);
      else out.push([c, c.tagName.toLowerCase()]);
    }
  };
  walk(children, false);
  return out;
}

/** Whether the point is inside any of the `[x0, y0, x1, y1]` rects (end edges excluded). */
export function inRects(rects, p) {
  return rects.some(([x0, y0, x1, y1]) => p.x >= x0 && p.x < x1 && p.y >= y0 && p.y < y1);
}

/**
 * The tiles of `rects` that can be walked (`world.block`, the world's own rule: 0 = free), as tile centres, nearest to `target`
 * first (ties: smaller y, then x). Self-contained data in, data out; the sweep picks the first one it can reach.
 */
export function walkableTilesNear(world, rects, target) {
  const out = [];
  for (const [x0, y0, x1, y1] of rects) {
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        if (x < 0 || y < 0 || x >= world.w || y >= world.h || world.block[y * world.w + x]) continue;
        out.push({ x: x + 0.5, y: y + 0.5 });
      }
    }
  }
  const d = (t) => Math.hypot(t.x - target.x, t.y - target.y);
  return out.sort((p, q) => d(p) - d(q) || p.y - q.y || p.x - q.x);
}

/**
 * Adds what is drawn on the canvas as pieces (always under the page): `boxes` are the page's own (`window.__shyftUi.canvasBoxes()`
 * with `?uicheck`), today only the top-down room label (`mapLabel`). The first-person small map is a page element (`#minimap`), measured
 * as any piece. Changes `state`.
 */
export function addCanvasPieces(state, boxes) {
  const add = (id, box) => {
    state.pieces.push({ id, box, fullScreen: false, beneath: false, source: 'uicheck' });
    state.pairTop = state.pairTop ?? {};
    for (const p of state.pieces) {
      if (p.id === id || p.beneath || p.source) continue;
      if (intersect(p.box, box)) state.pairTop[pairKey(p.id, id)] = p.id; // drawn on the canvas: always under the page
    }
  };
  if (Array.isArray(boxes)) for (const b of boxes) add(b.id, { x: b.x, y: b.y, w: b.w, h: b.h });
  return state;
}
