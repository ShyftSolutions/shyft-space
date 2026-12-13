// Reads the sizes of the page overlay's pieces and writes the layout values the style sheet uses (--hud-* on the root element, the
// minimap room's height, the pills, the call panel and the centre dialogs' places). The rules themselves are pure and live in
// src/hudLayout.ts (hudReserves, barLayout, topBand, centreZone); this file only measures, calls them and writes the answers.
//
// What this file never does: set `hidden` on a panel, or move a piece in the page. A panel is open or not because the panel manager
// (src/hudPanels.ts) says so, and the music card changes side only by a class (moving it would reload its player). The top bar's two
// rows below BAR_SPLIT_BELOW come from the style sheet (the groups inside #modes become pills); this file only measures them.
//
// No resize loop (review E8, N2). Everything here runs in ONE animation frame that is requested, never run, by an observer callback
// or an event, so nothing is written inside a callback. In that frame the pass reads everything first, computes, then writes, and
// each value is written only when it differs from the last one written. The numbers read are widths and heights that the written
// values do not change (a person list's width, a pill's own size, a card's height), so the pass that a write provokes finds the same
// numbers, writes nothing and the chain stops. Watched, and why:
//   #people          its width (the names) sets the bar's room
//   #modes and its two groups (#meGroup, #placesGroup)   their buttons change width with the Status label and when Admin shows
//                    (Mutation observer on the same bar); the groups are boxes only below BAR_SPLIT_BELOW, #modes only from it
//   #chat            its height is the bottom-left reserve
//   #jamCard         its height is a reserve; its class (the side) and `hidden` are watched as attributes
//   bottom-centre    the desk hint and the health box set the bottom reserve
//   bottom-right     the Build button and the help set the notices' floor
//   #notices         its content height pushes the side panels up
//   pills zone       its height (the pills are single-line, so it does not follow the width written to it) sets where row 2 starts;
//                    what the pills say is watched by a mutation observer that only asks for a pass when their text or visibility changed
//   #callPanel       its size follows --hud-call-max-w / --hud-call-max-h, which never come from its own size; its own size only
//                    moves --hud-call-left and --hud-centre-top
//   #lockHint        shown or hidden: its one line is reserved either way (never its measured box, so the form it is drawn in
//                    does not feed back); its width is read only to place it (pieceLeft), after the pass has written its form
//   centre dialogs   (#deskCard, #arenaShop, #arenaBoard) shown or hidden, and their size: read to centre them on the page; the shift
//                    written moves them without resizing them
// Not watched, because its size follows what this file writes: #minimapRoom (its height is computed, not measured), #topright and
// the side slot. The window's size, the view (2D or first person) and a change of the open side panel also schedule a pass.
import { HUD_GAP, barLayout, barMaxWidth, centreZone, hudReserves, jamMaxH, pieceLeft, pieceShift, pillNaturalWidth, topBand } from './hudLayout';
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

/** The shift last written to each centre dialog (its left edge now minus this is where the style sheet's centring puts it). */
const dialogShift = new WeakMap<HTMLElement, number>();

function pass() {
  frame = 0;
  const hud = byId('hud');
  if (!deps || !hud || hud.hidden) return;
  const root = document.documentElement;
  const size = (e: HTMLElement | null) => (e ? e.getBoundingClientRect() : { width: 0, height: 0 });

  // 1. Read. Nothing below changes the page until the writes.
  const viewW = root.clientWidth, viewH = root.clientHeight;
  const peopleW = size(byId('people')).width;
  // A group that is not a box (display: contents) reads 0 by 0: from BAR_SPLIT_BELOW the pill is #modes, below it the two groups are.
  const modes = size(byId('modes'));
  const me = size(byId('meGroup'));
  const places = size(byId('placesGroup'));
  const toggle = size(byId('viewToggle'));
  const jam = byId('jamCard');
  const jamBox = size(jam);
  const card = jam && !jam.hidden ? { side: jam.classList.contains('right') ? ('right' as const) : ('left' as const), h: jamBox.height } : null;
  const notices = byId('notices');
  const hint = byId('lockHint');
  const hintShows = !!hint && !hint.hidden;
  // The widest pill's natural width (what it would take on one line), not the width it has been given.
  let pillsNatural = 0;
  const pillsZone = zone('pills');
  for (const e of pillsZone ? Array.from(pillsZone.children) : []) {
    if (e instanceof HTMLElement && !e.hidden) pillsNatural = Math.max(pillsNatural, pillNatural(e));
  }
  const cue = byId('deskCue');
  const cueShows = !!cue && !cue.hidden;
  const map = deps.mapSize();
  const measured = {
    chatH: size(byId('chat')).height,
    bottomRightH: size(zone('bottom-right')).height,
    bottomCentreH: size(zone('bottom-centre')).height,
    noticesH: notices ? notices.scrollHeight : 0,
  };
  const peopleBox = size(byId('people'));
  const sideOwned = hudPanels.sideOwner() !== null;
  const callH = size(byId('callPanel')).height;

  // 2. Compute (pure).
  const r = hudReserves({
    viewW, viewH, view: deps.view(), mapW: map.w, mapH: map.h, peopleW,
    modesW: modes.width, meW: me.width, placesW: places.width, viewToggleW: toggle.width,
    barRowH: Math.max(modes.height, me.height, places.height, toggle.height),
    card, sideOpen: sideOwned, hintShows, ...measured,
  });
  // The side slot's left edge is the open panel's left edge (the slot is as wide as its one visible panel).
  const sides = {
    viewW, peopleW, peopleH: peopleBox.height,
    card: card ? { side: card.side, w: jamBox.width, h: card.h } : null,
    sidePanelLeft: sideOwned ? (zone('side')?.getBoundingClientRect().left ?? null) : null,
  };
  const barRowH = Math.max(modes.height, me.height, places.height, toggle.height);
  const barW = barLayout({ barMaxW: barMaxWidth(viewW, peopleW), rowH: barRowH, modesW: modes.width, meW: me.width, placesW: places.width, toggleW: toggle.width }).width;
  const band = topBand({
    ...sides, viewH, view: deps.view(), mapW: map.w, mapH: map.h,
    modesW: modes.width, meW: me.width, placesW: places.width, viewToggleW: toggle.width, barRowH, barW,
    pillsW: pillsNatural, pillsH: size(pillsZone).height, cueH: cueShows ? size(cue).height : 0, callW: size(byId('callPanel')).width,
    chatH: measured.chatH, bottomRightH: measured.bottomRightH, bottomCentreH: measured.bottomCentreH, hintShows,
  });
  const centre = centreZone({ ...sides, viewH, row2Top: band.row2Top, bottomReserve: band.bottomReserve, chatH: measured.chatH, bottomCentreH: measured.bottomCentreH, bottomRightH: measured.bottomRightH, callH });

  // 3. Write, each value only when it changed.
  const props = changedEntries(written, {
    '--hud-bar-max-w': px(r.barMaxW),
    '--hud-bl-reserve': px(r.blReserve),
    '--hud-br-reserve': px(r.brReserve),
    '--hud-notice-bottom': px(r.noticeBottom),
    '--hud-bottom-reserve': px(band.bottomReserve),
    '--hud-pills-left': px(band.pillsLeft),
    '--hud-pills-w': px(band.pillsW),
    '--hud-row2-top': px(band.row2Top),
    '--hud-call-left': px(band.callLeft),
    '--hud-call-max-w': px(band.callMaxW),
    '--hud-call-max-h': px(band.callMaxH),
    '--hud-centre-top': px(centre.top),
    '--hud-centre-left': px(centre.left),
    '--hud-centre-right': px(viewW - centre.right),
    '--hud-hint-top': px(centre.hintTop),
    '--hud-notices-max-h': px(r.noticesMaxH),
    '--hud-minimap-h': px(r.minimapRoomH),
    '--hud-minimap-gap': px(r.minimapRoomH > 0 ? HUD_GAP : 0),
    '--hud-jam-max-h': px(jamMaxH(viewH, measured.chatH)),
  });
  for (const [k, v] of props) root.style.setProperty(k, v);
  // Two flags for the style sheet: the dialog sits over the call panel (only while it does), and where the lock hint is drawn.
  const flags = document.body.dataset;
  if (centre.over) flags.centreOver = '';
  else delete flags.centreOver;
  if (flags.hintIn !== centre.hintIn) flags.hintIn = centre.hintIn;
  // 4. Place the pieces of the centre zone on the page's middle. This reads boxes, so it runs after the writes above (the zone's bounds
  // set the dialogs' widths and the hint's width and form). What it writes (a dialog's shift, the hint's left edge) moves a piece without
  // resizing it: a dialog's width follows the zone it sits in (min(300px, 100%)) and the hint's width its text and its max width, none
  // of them its left edge, so neither is watched for size here and the next pass reads the same widths and writes nothing.
  const centreZoneEl = zone('centre');
  for (const e of centreZoneEl ? Array.from(centreZoneEl.children) : []) {
    if (!(e instanceof HTMLElement) || e.hidden) continue;
    const box = e.getBoundingClientRect();
    if (e.id === 'lockHint') {
      const left = pieceLeft(box.width, viewW, centre.left, centre.right);
      if (root.style.getPropertyValue('--hud-hint-left') !== px(left)) root.style.setProperty('--hud-hint-left', px(left));
    } else {
      const was = dialogShift.get(e) ?? 0;
      const dx = pieceShift(box.width, viewW, centre.left, centre.right, box.left - was);
      if (dx !== was) {
        dialogShift.set(e, dx);
        e.style.setProperty('--hud-dx', `${dx}px`);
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
  for (const e of [byId('people'), byId('modes'), byId('meGroup'), byId('placesGroup'), byId('chat'), byId('jamCard'), zone('bottom-centre'), zone('bottom-right'), byId('notices')]) {
    if (e) ro.observe(e);
  }
  for (const e of [zone('pills'), byId('callPanel')]) {
    if (e) ro.observe(e);
  }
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
    if (!(e instanceof HTMLElement) || e.id === 'lockHint') continue;
    ro.observe(e);
    new MutationObserver(() => scheduleHudLayout()).observe(e, { attributes: true, attributeFilter: ['hidden'] });
  }
  const hint = byId('lockHint');
  // The one-line form ends its text in an ellipsis when the zone is narrow: the whole sentence is in its title.
  const hintText = hint?.firstElementChild;
  if (hintText instanceof HTMLElement && !hintText.title) hintText.title = hintText.textContent?.trim() ?? '';
  if (hint) {
    let shown = !hint.hidden;
    new MutationObserver(() => {
      if (shown === !hint.hidden) return;
      shown = !hint.hidden;
      scheduleHudLayout();
    }).observe(hint, { attributes: true, attributeFilter: ['hidden'] });
  }
  const modes = byId('modes');
  if (modes) new MutationObserver(() => scheduleHudLayout()).observe(modes, { childList: true, characterData: true, subtree: true, attributeFilter: ['hidden'] });
  const box = byId('notices');
  // A capped notices box keeps its size when a notice arrives (it scrolls), so its content is watched as well.
  if (box) new MutationObserver(() => scheduleHudLayout()).observe(box, { childList: true });
  const jam = byId('jamCard');
  if (jam) new MutationObserver(() => scheduleHudLayout()).observe(jam, { attributes: true, attributeFilter: ['class', 'hidden'] });
  window.addEventListener('resize', scheduleHudLayout);
  hudPanels.onSideChange(() => scheduleHudLayout());
  document.fonts?.addEventListener('loadingdone', () => scheduleHudLayout());
  scheduleHudLayout();
}
