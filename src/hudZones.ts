// Reads the sizes of the page overlay's pieces and writes the layout values the style sheet uses (--hud-* on the root element, the
// pills, the call panel and the centre dialogs' places). The rules themselves are pure and live in src/hudLayout.ts
// (hudReserves, topRightColumn, topBand, centreZone); this file only measures, calls them and writes the answers.
//
// What this file never does: set `hidden` on a panel, or move a piece in the page. A panel is open or not because the panel manager
// (src/hudPanels.ts) says so, and the music card changes side only by a class (moving it would reload its player). The bar's height is the
// fixed BAR_H (one row of square buttons), so nothing about the bar is measured.
//
// No resize loop (review E8, N2). The full pass runs in ONE animation frame that is requested, never run, by an observer callback
// or an event, so it writes nothing inside a callback. The one exception is callPanelNow (below): it writes inside its own callback,
// and that cannot loop, because it writes only --hud-call-left, from the bounds the last pass found (which never come from the panel's
// own width), and writes only when the value differs; the pass it asks for finds the same value and the chain stops. The pass reads everything first, computes, then writes, and
// each value is written only when it differs from the last one written. The numbers read are widths and heights that the written
// values do not change (a person list's width, a pill's own size, a card's height), so the pass that a write provokes finds the same
// numbers, writes nothing and the chain stops. Watched, and why:
//   #placeChip       the place chip at the top left: its width and, with the open people list under it, the stack's height
//   #people          its width (the names) sets the room the call panel and the pills leave at the left
//   #viewToggle      the view switch's width (its words)
//   #chat            its height is the bottom-left reserve
//   #jamCard         its height is a reserve; its class (the side) and `hidden` are watched as attributes
//   bottom-centre    the health box sets the bottom reserve; the hint line under it is taken out again (the reserve always counts one line)
//   #notices         its content height pushes the side panels up
//   pills zone       its height (the pills are single-line, so it does not follow the width written to it) sets where row 2 starts;
//                    what the pills say is watched by a mutation observer that only asks for a pass when their text or visibility changed
//   #callPanel       its size follows --hud-call-max-w / --hud-call-max-h, which never come from its own size; its own size only
//                    moves --hud-call-left and --hud-centre-top. Its width changes (a share starts, a tile joins) are also seen by an
//                    observer of its own (callPanelNow), which writes --hud-call-left alone, from the bounds the last pass found, in the
//                    same frame as the change, so the panel is never drawn one frame off centre; it then asks for the full pass, which
//                    finds the same value and writes nothing more (--hud-centre-top still comes only from the pass)
//   centre dialogs   (#deskCard, #arenaShop, #arenaBoard) shown or hidden, and their size: read to centre them on the page; the shift
//                    written moves them without resizing them
//   bottom-centre zone   (the hint line and the arena health box) is moved sideways the same way (--hud-bc-dx on the zone, a relative `left`):
//                    its box is read after the property writes, with the shift last written taken off, and the shift written puts it on
//                    the page's middle when the room right of the chat column allows, else as near as it does. The column's width comes from
//                    the bottom band's resolved grid columns (the same open or closed chat), never from the zone; the zone's size does not
//                    follow its left, so the pass that a shift provokes reads the same numbers and writes nothing. An empty zone (0 wide) is skipped.
// Not watched, because its size follows what this file writes: the side slot. (The view switch is watched for its width; the small map's size comes from the world's size, which schedules a pass.) The window's size, the view (2D or first person) and a change of the open side panel also schedule a pass.
import { BAR_H, HUD_GAP, bottomCentreShift, callLeftNow, centreZone, hudReserves, jamMaxH, pieceShift, pillNaturalWidth, topBand } from './hudLayout';
import { hudPanels } from './hudPanels';

export interface HudZonesDeps {
  view(): '2d' | '3d';
  /** The world's size in tiles (the minimap's room is sized from it). */
  mapSize(): { w: number; h: number };
}

/** The values that changed since `last`, in `next`'s order; `last` is updated to match. Pure: this is what keeps a pass from writing twice. */
export function changedEntries(last: Map<string, string>, next: Record<string, string>): [string, string][] {
  const out: [string, string][] = [];
  for (const [k, v] of Object.entries(next)) {
    if (last.get(k) === v) continue;
    last.set(k, v);
    out.push([k, v]);
  }
  return out;
}

const written = new Map<string, string>();
let deps: HudZonesDeps | null = null;
let frame = 0;

/** Ask for one layout pass in the next animation frame (any number of asks before it share it). */
export function scheduleHudLayout() {
  if (!deps || frame) return;
  frame = requestAnimationFrame(pass);
}

const byId = (id: string) => document.getElementById(id);
const zone = (name: string) => document.querySelector<HTMLElement>(`[data-hud-zone="${name}"]`);
const px = (n: number) => `${Math.ceil(n)}px`;

/** A pill's full one-line width (see pillNaturalWidth): a row of parts (the score line, the arena banner) is the sum of its parts' own widths. */
function pillNatural(e: HTMLElement): number {
  const style = getComputedStyle(e);
  const border = e.offsetWidth - e.clientWidth;
  const row = style.display === 'flex' && style.flexDirection === 'row';
  const parts = row ? Array.from(e.children).filter((c): c is HTMLElement => c instanceof HTMLElement && !c.hidden).map((c) => Math.max(c.scrollWidth, c.offsetWidth)) : null;
  return pillNaturalWidth({
    scrollWidth: e.scrollWidth, border, parts,
    gap: parseFloat(style.columnGap) || 0, padding: (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0),
  });
}

/** The call panel's bounds and the page width from the last pass (null until one has run): what its own observer centres within. */
let callBounds: { left: number; right: number; viewW: number } | null = null;

/**
 * The call panel's own observer. The panel's left is written here, in the frame its width changed, from the last pass's bounds, so it
 * is not drawn off centre until the next pass; the pass then writes the same value (same width read, same rounding) and nothing more.
 * Does nothing before a first pass (the observer fires when it starts watching), for a hidden or 0-wide panel, or while the overlay is hidden.
 */
function callPanelNow() {
  const hud = byId('hud');
  const panel = byId('callPanel');
  if (!callBounds || !hud || hud.hidden || !panel || panel.hidden) return;
  const width = panel.getBoundingClientRect().width;
  if (!(width > 0)) return;
  const left = callLeftNow(width, callBounds, callBounds.viewW);
  for (const [k, v] of changedEntries(written, { '--hud-call-left': px(left) })) document.documentElement.style.setProperty(k, v);
  scheduleHudLayout();
}

/** The shift last written to each centre dialog (its left edge now minus this is where the style sheet's centring puts it). */
const dialogShift = new WeakMap<HTMLElement, number>();
/** The shift last written to the bottom-centre zone. */
const bottomShift = new WeakMap<HTMLElement, number>();

/** The chat column's right edge (page x): the bottom band's first resolved grid column, so it is the same whether the chat is open, closed or empty. */
function chatColumnRight(): number {
  const band = zone('bottom');
  if (!band) return 0;
  const first = parseFloat(getComputedStyle(band).gridTemplateColumns.split(' ')[0] ?? '');
  const left = band.getBoundingClientRect().left;
  return Number.isFinite(first) ? left + first : (byId('chat')?.getBoundingClientRect().right ?? left);
}

function pass() {
  frame = 0;
  const hud = byId('hud');
  if (!deps || !hud || hud.hidden) return;
  const root = document.documentElement;
  const size = (e: HTMLElement | null) => (e ? e.getBoundingClientRect() : { width: 0, height: 0 });

  // 1. Read. Nothing below changes the page until the writes.
  const viewW = root.clientWidth, viewH = root.clientHeight;
  // What stands at the top left is the chip, with the people list under it while that is open (a hidden list measures 0).
  const chipBox = size(byId('placeChip'));
  const listBox = size(byId('people'));
  const peopleW = Math.max(chipBox.width, listBox.width);
  const switchW = size(byId('viewToggle')).width;
  const jam = byId('jamCard');
  const jamBox = size(jam);
  // The Pointing room's cue sits in the music card's place (left, above the chat; a room is never both), so it is the card here while the music card is hidden.
  const cue = byId('pointingCue');
  const cueBox = size(cue);
  const card = jam && !jam.hidden
    ? { side: jam.classList.contains('right') ? ('right' as const) : ('left' as const), w: jamBox.width, h: jamBox.height }
    : cue && !cue.hidden ? { side: 'left' as const, w: cueBox.width, h: cueBox.height } : null;
  const notices = byId('notices');
  // The widest pill's natural width (what it would take on one line), not the width it has been given.
  let pillsNatural = 0;
  const pillsZone = zone('pills');
  for (const e of pillsZone ? Array.from(pillsZone.children) : []) {
    if (e instanceof HTMLElement && !e.hidden) pillsNatural = Math.max(pillsNatural, pillNatural(e));
  }
  const map = deps.mapSize();
  const hintH = size(byId('hintLine')).height;
  const measured = {
    chatH: size(byId('chat')).height,
    bottomRightH: 0, // the bottom-right column is gone (the Keys card is a side panel)
    // The cell without the hint line (the reserve counts that line itself, shown or not; its box is 0 high while no hint shows).
    bottomCentreH: Math.max(0, size(zone('bottom-centre')).height - (hintH > 0 ? hintH + HUD_GAP : 0)),
    noticesH: notices ? notices.scrollHeight : 0,
  };
  const peopleBox = { height: chipBox.height + (listBox.height > 0 ? HUD_GAP + listBox.height : 0) };
  const sideOwned = hudPanels.sideOwner() !== null;
  const callH = size(byId('callPanel')).height;

  // 2. Compute (pure).
  const r = hudReserves({
    viewW, viewH, view: deps.view(), mapW: map.w, mapH: map.h, peopleW, switchW, barH: BAR_H,
    card, sideOpen: sideOwned, ...measured,
  });
  // The side slot's left edge is the open panel's left edge (the slot is as wide as its one visible panel).
  const sides = {
    viewW, peopleW, peopleH: peopleBox.height,
    card,
    sidePanelLeft: sideOwned ? (zone('side')?.getBoundingClientRect().left ?? null) : null,
  };
  const band = topBand({
    ...sides, viewH, view: deps.view(), mapW: map.w, mapH: map.h, switchW, barH: BAR_H,
    pillsW: pillsNatural, pillsH: size(pillsZone).height, callW: size(byId('callPanel')).width,
    chatH: measured.chatH, bottomRightH: measured.bottomRightH, bottomCentreH: measured.bottomCentreH,
  });
  callBounds = { left: band.callBoundLeft, right: band.callBoundRight, viewW };
  const centre = centreZone({ ...sides, viewH, row2Top: band.row2Top, callTop: band.callTop, bottomReserve: band.bottomReserve, callH });

  // 3. Write, each value only when it changed.
  const props = changedEntries(written, {
    '--hud-bl-reserve': px(r.blReserve),
    '--hud-br-reserve': px(r.brReserve),
    '--hud-notice-bottom': px(r.noticeBottom),
    '--hud-bottom-reserve': px(band.bottomReserve),
    '--hud-pills-left': px(band.pillsLeft),
    '--hud-pills-w': px(band.pillsW),
    '--hud-row2-top': px(band.row2Top),
    '--hud-call-top': px(band.callTop),
    '--hud-call-left': px(band.callLeft),
    '--hud-call-max-w': px(band.callMaxW),
    '--hud-call-max-h': px(band.callMaxH),
    '--hud-centre-top': px(centre.top),
    '--hud-centre-left': px(centre.left),
    '--hud-centre-right': px(viewW - centre.right),
    '--hud-notices-max-h': px(r.noticesMaxH),
    '--hud-jam-max-h': px(jamMaxH(viewH, measured.chatH, BAR_H)),
  });
  for (const [k, v] of props) root.style.setProperty(k, v);
  // One flag for the style sheet: the dialog sits over the call panel (only while it does).
  const flags = document.body.dataset;
  if (centre.over) flags.centreOver = '';
  else delete flags.centreOver;
  // 4. Place the dialogs of the centre zone on the page's middle. This reads boxes, so it runs after the writes above (the zone's bounds
  // set the dialogs' widths). What it writes (a dialog's shift) moves a piece without resizing it: a dialog's width follows the zone it sits
  // in (min(300px, 100%)), not its left edge, so it is not watched for size here and the next pass reads the same widths and writes nothing.
  const centreZoneEl = zone('centre');
  for (const e of centreZoneEl ? Array.from(centreZoneEl.children) : []) {
    if (!(e instanceof HTMLElement) || e.hidden || e.hasAttribute('data-spans-window')) continue; // a dialog that spans the window is not centred in the zone
    const box = e.getBoundingClientRect();
    const was = dialogShift.get(e) ?? 0;
    const dx = pieceShift(box.width, viewW, centre.left, centre.right, box.left - was);
    if (dx !== was) {
      dialogShift.set(e, dx);
      e.style.setProperty('--hud-dx', `${dx}px`);
    }
  }
  // The hint line and the health box (the bottom-centre zone) go to the page's middle too: read after the writes, shift taken off.
  const bottomEl = zone('bottom-centre');
  if (bottomEl) {
    const box = bottomEl.getBoundingClientRect();
    if (box.width > 0) {
      const was = bottomShift.get(bottomEl) ?? 0;
      const dx = bottomCentreShift(box.width, viewW, chatColumnRight(), box.left - was);
      if (dx !== was) {
        bottomShift.set(bottomEl, dx);
        bottomEl.style.setProperty('--hud-bc-dx', `${dx}px`);
      }
    }
  }
  // Newest notice stays in view when the box is capped and scrolls.
  if (notices && notices.scrollHeight > notices.clientHeight && notices.scrollTop + notices.clientHeight < notices.scrollHeight) {
    notices.scrollTop = notices.scrollHeight;
  }
}

/** Starts watching the page. Call once, as soon as the overlay's markup exists. */
export function initHudZones(d: HudZonesDeps) {
  deps = d;
  const ro = new ResizeObserver(() => scheduleHudLayout());
  for (const e of [byId('placeChip'), byId('people'), byId('viewToggle'), byId('chat'), byId('jamCard'), byId('pointingCue'), zone('bottom-centre'), byId('notices')]) {
    if (e) ro.observe(e);
  }
  for (const e of [zone('pills'), byId('callPanel')]) {
    if (e) ro.observe(e);
  }
  const callEl = byId('callPanel');
  if (callEl) new ResizeObserver(callPanelNow).observe(callEl);
  // What the pills say and which of them show change their natural width without changing the zone's size (it is given a width).
  // The observer asks for a pass only when that signature differs, so text written again with the same words costs nothing.
  const pills = zone('pills');
  if (pills) {
    const signature = () => Array.from(pills.children).map((c) => (c instanceof HTMLElement && !c.hidden ? c.textContent : '')).join('|');
    let seen = signature();
    new MutationObserver(() => {
      const now = signature();
      if (now === seen) return;
      seen = now;
      scheduleHudLayout();
    }).observe(pills, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  }
  // The centre dialogs: one appears (or its content changes its width) and is moved to the page's middle. Their size does not depend on the
  // shift this file writes (see step 4 of the pass), so watching it cannot loop. `hidden` changes ask for a pass in the same frame.
  const centreEl = zone('centre');
  for (const e of centreEl ? Array.from(centreEl.children) : []) {
    if (!(e instanceof HTMLElement)) continue;
    ro.observe(e);
    new MutationObserver(() => scheduleHudLayout()).observe(e, { attributes: true, attributeFilter: ['hidden'] });
  }
  const box = byId('notices');
  // A capped notices box keeps its size when a notice arrives (it scrolls), so its content is watched as well.
  if (box) new MutationObserver(() => scheduleHudLayout()).observe(box, { childList: true });
  const cueEl = byId('pointingCue');
  if (cueEl) new MutationObserver(() => scheduleHudLayout()).observe(cueEl, { attributes: true, attributeFilter: ['hidden'] });
  const jam = byId('jamCard');
  if (jam) new MutationObserver(() => scheduleHudLayout()).observe(jam, { attributes: true, attributeFilter: ['class', 'hidden'] });
  window.addEventListener('resize', scheduleHudLayout);
  hudPanels.onSideChange(() => scheduleHudLayout());
  document.fonts?.addEventListener('loadingdone', () => scheduleHudLayout());
  scheduleHudLayout();
}
