// Small pure layout rules for the page overlay, so the boxes they compute can be tested without a browser.

export interface Box { x: number; y: number; w: number; h: number }

/** The gap kept between two overlay pieces. */
export const HUD_GAP = 8;

/**
 * Where a piece of `width` goes (its left edge, in CSS pixels): in the middle of the page when that fits between `minLeft` and
 * `maxRight`, else as near the middle as the gap allows; if it cannot fit at all it keeps `minLeft` (the people list stays clear).
 * Used for the area-name pills, the call panel and the centre dialogs.
 */
export function centreWithin(width: number, pageWidth: number, minLeft: number, maxRight: number): number {
  const ideal = (pageWidth - width) / 2;
  const fitted = Math.min(ideal, maxRight - width);
  return Math.max(fitted, minLeft);
}

/**
 * The left edge, in whole CSS pixels, of a piece that is `width` wide and sits between `minLeft` and `maxRight`: centred on the page when that fits,
 * as near the middle as the bounds allow otherwise (centreWithin), never wider than the bounds and never left of the first whole pixel inside them.
 * Used for the centre dialogs and the lock hint (the call panel and the pills use centreWithin directly).
 */
export function pieceLeft(width: number, pageWidth: number, minLeft: number, maxRight: number): number {
  const w = Math.min(Math.max(0, width), Math.max(0, maxRight - minLeft));
  return Math.max(Math.ceil(minLeft), Math.floor(centreWithin(w, pageWidth, minLeft, maxRight)));
}

/** How far to move a piece that now sits with its left edge at `naturalLeft` so that its left edge is `pieceLeft(...)`. */
export function pieceShift(width: number, pageWidth: number, minLeft: number, maxRight: number, naturalLeft: number): number {
  return pieceLeft(width, pageWidth, minLeft, maxRight) - Math.round(naturalLeft);
}

/** What one pill measures like, for pillNaturalWidth. */
export interface PillMeasure {
  /** The pill's own scroll width (the full text of a pill that clips with an ellipsis) and the width of its borders. */
  scrollWidth: number;
  border: number;
  /** A pill that is a flex row of parts: each part's scroll width, the gap between parts and the pill's horizontal padding. Null for a plain pill. */
  parts: readonly number[] | null;
  gap: number;
  padding: number;
}

/**
 * The width a pill takes on one line with nothing clipped, rounded up with a pixel of slack (the box is fractional and scroll widths are
 * whole numbers: a zone one fraction too narrow would end the last item in an ellipsis). A row of parts adds its parts' own full widths,
 * because a part that has given way (its text ends in an ellipsis) hides its overflow from the row's own scroll width; the slack is one
 * pixel per part. Reads nothing the zone's width changes (a part's full text does not follow its box), so the zone never ratchets narrower.
 */
export function pillNaturalWidth(m: PillMeasure): number {
  const kids = m.parts && m.parts.length > 0 ? m.parts : null;
  const inner = kids ? kids.reduce((a, b) => a + Math.max(0, b), 0) + Math.max(0, m.gap) * (kids.length - 1) + Math.max(0, m.padding) : Math.max(0, m.scrollWidth);
  return Math.ceil(inner + Math.max(0, m.border)) + 1 + (kids ? kids.length : 0);
}

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Where a map label (centered on `cx`, sitting on `bottom`) is drawn so it stays on the page, under the top bar and clear of
 * the boxes in `avoid` (the call panel): it goes above such a box when there is room, otherwise below it.
 */
export function placeMapLabel(
  label: { cx: number; bottom: number; w: number; h: number },
  page: { w: number; h: number },
  avoid: readonly Box[],
  top: number,
  margin = 8,
): { cx: number; bottom: number } {
  const { w, h } = label;
  const minBottom = top + h, maxBottom = page.h - margin;
  const cx = Math.max(margin + w / 2, Math.min(label.cx, page.w - margin - w / 2));
  let bottom = Math.max(minBottom, Math.min(label.bottom, maxBottom));
  for (const box of avoid) {
    if (!overlaps({ x: cx - w / 2, y: bottom - h, w, h }, box)) continue;
    const above = box.y - 4;
    bottom = above >= minBottom ? above : Math.min(box.y + box.h + 4 + h, maxBottom);
  }
  return { cx, bottom };
}

/**
 * Which side of the page the music card sits on: it only changes sides when the side it is on hides more desks than the other.
 * `rightBlocked`: a panel is open on the right, so the card is on the left. `held`: the pointer or focus is on the card, so it stays.
 */
export function jamCardSide(
  current: 'left' | 'right',
  desksUnderLeft: number,
  desksUnderRight: number,
  opts: { rightBlocked?: boolean; held?: boolean } = {},
): 'left' | 'right' {
  if (opts.rightBlocked) return 'left';
  if (opts.held) return current;
  const here = current === 'left' ? desksUnderLeft : desksUnderRight;
  const there = current === 'left' ? desksUnderRight : desksUnderLeft;
  if (here > there) return current === 'left' ? 'right' : 'left';
  return current;
}

// ---- The right column, the bottom band and the narrow top bar (ui-quality step 2a) -------------------------------
// Pure sizes only: src/hudZones.ts measures the page, calls these and writes the results as --hud-* custom properties.

/** The distance kept between the overlay and the page edge. */
export const HUD_INSET = 16;
/** Room kept free between the people list and the bar for the area-name pills. */
export const PILLS_MIN_W = 200;
/** The side panels' slot keeps at least this much height; the notices give way first. */
export const SIDE_SLOT_MIN_H = 200;
/**
 * The least height the notices box always gets (about one notice with its two buttons: a knock, a ring, a wave). When the notice and
 * an open side panel cannot both fit, the notice wins and the panel scrolls in what is left.
 */
export const NOTICE_MIN_H = 96;
/**
 * Below this page width the top bar is two rows sorted by meaning: Desk, Character, Status, Pets, Arena and Admin on top
 * (the wide row first, so it clears the centred call panel); mic, camera and the 2D/3D switch below. From it the bar looks as it always did (one actions pill, then the 2D/3D switch). src/style.css has the
 * same number in its media query (tests/unit/hud-css.test.ts checks they agree).
 */
export const BAR_SPLIT_BELOW = 1150;
/** The Status button gives way first: its width (border box, in CSS pixels) never goes past this, the label ends in an ellipsis. Same number in src/style.css. */
export const STATUS_BTN_MAX_W = 120;
/** ...but only on windows narrower than this, where the bar is tight; from it a long status shows whole. Same number (minus one) in src/style.css. */
export const STATUS_CAP_BELOW = 1440;

/** The page-edge box of the first-person minimap, exactly what drawMinimap paints (frame included): x4 scale, 16 px from the right and top, 3 px frame. */
export function minimapBox(viewW: number, mapW: number, mapH: number): Box {
  const s = 4, frame = 3;
  const mw = mapW * s, mh = mapH * s;
  return { x: viewW - mw - HUD_INSET - frame, y: HUD_INSET - frame, w: mw + frame * 2, h: mh + frame * 2 };
}

/** What the canvas draws that the page's pieces can cover, by name: the first-person minimap, or the room label in top-down. */
export interface CanvasBox extends Box { id: 'minimap' | 'mapLabel' }

/** The boxes `?uicheck` publishes (`window.__shyftUi.canvasBoxes()`); the UI sweep adds them as pieces under the page. */
export function canvasBoxes(view: '2d' | '3d', viewW: number, mapW: number, mapH: number, mapLabel: Box | null): CanvasBox[] {
  if (view === '3d') return [{ id: 'minimap', ...minimapBox(viewW, mapW, mapH) }];
  return mapLabel ? [{ id: 'mapLabel', ...mapLabel }] : [];
}

/** How the items of the bar wrap, as a flex row with `gap` would: groups of item indexes, one group per row. An item wider than `maxW` gets its own row. */
export function barRows(itemWidths: readonly number[], maxW: number, gap: number): number[][] {
  const rows: number[][] = [];
  let used = 0;
  itemWidths.forEach((w, i) => {
    const row = rows[rows.length - 1];
    if (row && used + gap + w <= maxW) {
      row.push(i);
      used += gap + w;
    } else {
      rows.push([i]);
      used = w;
    }
  });
  return rows;
}

/** The width the top bar may take: the page, minus both insets, the people list, two gaps and the room kept for the area pills. Never negative. */
export function barMaxWidth(viewW: number, peopleW: number): number {
  return Math.max(0, viewW - 2 * HUD_INSET - peopleW - 2 * HUD_GAP - PILLS_MIN_W);
}

export interface BarLayoutInput {
  /** --hud-bar-max-w. */
  barMaxW: number;
  /** One bar row's height. */
  rowH: number;
  /**
   * The measured widths. From BAR_SPLIT_BELOW the one actions pill is `modesW` (the two groups are not boxes then: `meW` and `placesW`
   * read 0); below it the two groups are the pills `meW` (mic, camera) and `placesW` (Desk ... Admin) and `modesW` reads 0.
   */
  modesW: number;
  meW: number;
  placesW: number;
  /** The 2D/3D switch. */
  toggleW: number;
}
export interface BarLayout {
  /** The two groups are two pills (below BAR_SPLIT_BELOW), known from the measured groups. */
  split: boolean;
  rows: number;
  /** The bar's height: the rows and the gaps between them. */
  height: number;
  /** Whether every row is within the bar's max width. */
  fits: boolean;
  /** The bar's own width: its widest row (what the pills zone must stay clear of). */
  width: number;
}

/**
 * The narrow-bar rule, the one place that decides how the top bar is arranged. Below BAR_SPLIT_BELOW it is two rows by meaning (row 1:
 * the places and panels; row 2: mic, camera and the 2D/3D switch), the second always starting a new line; from it, one actions pill
 * and the 2D/3D switch that wrap only when they do not fit. Nothing is hidden. Swap this function (and the media query) to change it.
 */
export function barLayout(input: BarLayoutInput): BarLayout {
  const pos = (n: number) => Math.max(0, n);
  const room = pos(input.barMaxW);
  // From what is measured, not from the page width: the style sheet's media query decides which boxes exist, so the script and the
  // query can never disagree (at fractional widths in browser zoom). The two groups are boxes (width > 0) only when the bar is split.
  const split = input.meW > 0 || input.placesW > 0;
  const items = split ? [pos(input.meW), pos(input.toggleW)] : [pos(input.modesW), pos(input.toggleW)];
  const rows = barRows(items, room, HUD_GAP);
  const widths = rows.map((r) => r.reduce((sum, i) => sum + items[i], 0) + (r.length - 1) * HUD_GAP);
  if (split) widths.push(pos(input.placesW));
  const count = widths.length;
  return {
    split,
    rows: count,
    height: count * pos(input.rowH) + Math.max(0, count - 1) * HUD_GAP,
    fits: widths.every((w) => w <= room),
    width: Math.max(0, ...widths),
  };
}

/** The one-line form of the lock hint (the text and the "Invert mouse up/down" checkbox on one row). The style sheet sizes the bottom form to this. */
export const LOCK_HINT_LINE_H = 40;
/** The room the bottom reserve keeps for the lock hint while it shows, the same for both forms: one line and a gap, counted once. */
export const LOCK_HINT_RESERVE_H = LOCK_HINT_LINE_H + HUD_GAP;
/** The centred form (two lines: the text, then the checkbox). */
export const LOCK_HINT_CENTRE_H = 72;
/** A centre dialog (desk card, shop, board) is given at least this much height; under it the dialog sits over the call panel instead. */
export const CENTRE_MIN = 300;
/** The notices column's widest: `min(320px, 100vw - 32px)` in src/style.css. */
export const NOTICES_MAX_W = 320;
/** The notices column's width (the centre zone always keeps clear of it, whether a notice shows or not). */
export const noticesWidth = (viewW: number) => Math.max(0, Math.min(NOTICES_MAX_W, viewW - 2 * HUD_INSET));
/**
 * N1: the people list narrows a zone only where its box reaches the zone's top. One flip: set this to false and the list always counts
 * (the call then never changes width when the list grows past row 2's top).
 */
const PEOPLE_COUNT_ONLY_WHERE_IT_REACHES_TOP = true;

/** The tallest of the three bottom cells: chat, the bottom-centre column (without the lock hint) and the bottom-right column. */
export function bottomBandH(i: { chatH: number; bottomCentreH: number; bottomRightH: number }): number {
  return Math.max(0, i.chatH, i.bottomCentreH, i.bottomRightH);
}

/**
 * --hud-bottom-reserve: the tallest bottom cell, plus the hint's line (LOCK_HINT_RESERVE_H) above the whole band while the hint shows,
 * whichever form is drawn. The music card and the notices are not in it.
 */
export function bottomReserveOf(i: { chatH: number; bottomCentreH: number; bottomRightH: number; hintShows?: boolean }): number {
  return HUD_INSET + bottomBandH(i) + HUD_GAP + (i.hintShows ? LOCK_HINT_RESERVE_H : 0);
}

/** The bar and the space it takes: shared by hudReserves (where the side slot starts) and topBand (where row 2 starts). */
function barBand(i: { viewW: number; view: '2d' | '3d'; mapW: number; mapH: number; peopleW: number; modesW: number; meW: number; placesW: number; viewToggleW: number; barRowH: number }) {
  const barMaxW = barMaxWidth(i.viewW, i.peopleW);
  const minimapRoomH = i.view === '3d' ? Math.max(0, (() => { const b = minimapBox(i.viewW, i.mapW, i.mapH); return b.y + b.h - HUD_INSET; })()) : 0;
  const bar = barLayout({ barMaxW, rowH: i.barRowH, modesW: i.modesW, meW: i.meW, placesW: i.placesW, toggleW: i.viewToggleW });
  const slotTop = HUD_INSET + (minimapRoomH > 0 ? minimapRoomH + HUD_GAP : 0) + bar.height + HUD_GAP;
  return { barMaxW, minimapRoomH, bar, slotTop };
}

export interface HudReservesInput {
  viewW: number;
  viewH: number;
  view: '2d' | '3d';
  /** The world's size in tiles (for the minimap). */
  mapW: number;
  mapH: number;
  /** Measured width of the people list (capped at 240 by the style sheet). */
  peopleW: number;
  /** The top bar's measured widths (see BarLayoutInput) and one bar row's height. */
  modesW: number;
  meW: number;
  placesW: number;
  viewToggleW: number;
  barRowH: number;
  chatH: number;
  /** The music card: which side it sits on and its height, or null when it is not shown. */
  card: { side: 'left' | 'right'; h: number } | null;
  /** The bottom-right column (Build button over the help) and the bottom-centre column (desk hint, arena health), measured WITHOUT the lock hint. */
  bottomRightH: number;
  bottomCentreH: number;
  /** The lock hint shows (first person, mouse not captured): its one line is reserved whichever form it is drawn in. */
  hintShows?: boolean;
  /** The notices stack as measured (it may already be clipped at the last max height). */
  noticesH: number;
  /** A side panel is open (hudPanels.sideOwner() !== null): only then the side slot keeps SIDE_SLOT_MIN_H. */
  sideOpen: boolean;
}
export interface HudReserves {
  /** --hud-bar-max-w */
  barMaxW: number;
  /** The minimap room's height: 0 in 2D. */
  minimapRoomH: number;
  barRows: number;
  /** Where the side slot starts (CSS pixels from the top) and how tall it is. */
  slotTop: number;
  slotH: number;
  /** --hud-bl-reserve, --hud-br-reserve, --hud-notice-bottom, --hud-bottom-reserve */
  blReserve: number;
  brReserve: number;
  noticeBottom: number;
  bottomReserve: number;
  /** The notices box's max height (it scrolls past it) and the height of notices it actually takes. */
  noticesMaxH: number;
  noticesH: number;
}

/**
 * The sizes the right column and the bottom band take from each other. A notice pushes the side panel up instead of covering or
 * being covered. While a side panel is open its slot keeps SIDE_SLOT_MIN_H and the notices box is capped (and scrolls) before the
 * panel gets smaller; with no panel open nothing is kept. One notice always fits: the box is never smaller than NOTICE_MIN_H, and
 * when that does not fit above the music card (on the right) the notices stop counting the card and draw over it.
 */
export function hudReserves(input: HudReservesInput): HudReserves {
  const gap = HUD_GAP;
  const pos = (n: number) => Math.max(0, n);
  const band = barBand(input);
  const { barMaxW, minimapRoomH } = band;
  const rows = band.bar.rows;
  const slotTop = band.slotTop;

  const cardH = input.card ? pos(input.card.h) : 0;
  const cardLeft = input.card?.side === 'left' && cardH > 0;
  const cardRight = input.card?.side === 'right' && cardH > 0;
  const blReserve = HUD_INSET + pos(input.chatH) + (cardLeft ? gap + cardH : 0) + gap;
  // What the side panel keeps (and the gap under it) before the notices get anything.
  const kept = input.sideOpen ? SIDE_SLOT_MIN_H + gap : 0;
  const roomAbove = (bottom: number) => pos(input.viewH - bottom - slotTop - kept);
  const noticeBottomBase = HUD_INSET + pos(input.bottomRightH) + gap;
  const noticeBottomCard = noticeBottomBase + gap + cardH;
  const noticeBottom = cardRight && roomAbove(noticeBottomCard) >= NOTICE_MIN_H ? noticeBottomCard : noticeBottomBase;
  const bottomReserve = bottomReserveOf(input);

  const noticesMaxH = Math.max(NOTICE_MIN_H, roomAbove(noticeBottom));
  const noticesH = Math.min(pos(input.noticesH), noticesMaxH);
  const brReserve = noticeBottom + (noticesH > 0 ? noticesH + gap : 0);
  const slotH = pos(input.viewH - brReserve - slotTop);

  return { barMaxW, minimapRoomH, barRows: rows, slotTop, slotH, blReserve, brReserve, noticeBottom, bottomReserve, noticesMaxH, noticesH };
}

/**
 * The people list keeps at least two rows above the music card. Measured in src/style.css terms: the panel's 1 px borders and 10 px
 * padding (22), the heading (12 px x 1.4 + 6 px margin = 22.8) and two rows of about 20 px (the Wave/Ring buttons set the row height)
 * make 85.2; rounded up with 4 px for fractional row heights.
 */
export const JAM_PEOPLE_MIN_H = 90;

/**
 * The tallest the music card may be: the page minus the top and bottom insets, the chat, the people list's minimum, and the two gaps
 * the left column's reserve puts around the card. Inputs are the page and the chat only, never the card's own size (so a pass that
 * writes this finds the same numbers next time). Never negative; the card scrolls inside it.
 */
export function jamMaxH(viewH: number, chatH: number, peopleMinH = JAM_PEOPLE_MIN_H): number {
  return Math.max(0, viewH - 2 * HUD_INSET - Math.max(0, chatH) - 2 * HUD_GAP - Math.max(0, peopleMinH));
}

// ---- Step 2b: the pills, the call panel and the centre dialogs ---------------------------------------------------
// topBand and centreZone share one pair of bounds: left = the people list's right edge (only where it reaches the zone's top) or the
// music card's right edge while it shows on the left, plus a gap; right = the open side panel's left edge or the music card's left
// edge while it shows on the right (the page's right inset when neither), minus a gap.

/** What bounds a zone sideways. Measured by src/hudZones.ts, never from what the zone itself writes. */
export interface HudSides {
  viewW: number;
  /** The people list's box (it starts at the top-left inset). */
  peopleW: number;
  peopleH: number;
  /** The music card when it shows: its side and box size (it counts whenever it shows, so the bounds never depend on the call's height). */
  card: { side: 'left' | 'right'; w: number; h: number } | null;
  /** The open side panel's left edge (page x), or null when none is open. */
  sidePanelLeft: number | null;
}

/** The zone's left and right bounds (page x, gaps included) for a zone starting at `zoneTop`; `withCard` false leaves the music card out (the pills sit above it). */
function sideBounds(s: HudSides, zoneTop: number, withCard = true) {
  const pos = (n: number) => Math.max(0, n);
  const peopleReaches = !PEOPLE_COUNT_ONLY_WHERE_IT_REACHES_TOP || HUD_INSET + pos(s.peopleH) > zoneTop;
  const peopleRight = s.peopleW > 0 && peopleReaches ? HUD_INSET + pos(s.peopleW) : HUD_INSET;
  const cardShows = withCard && s.card !== null && s.card.h > 0 && s.card.w > 0;
  const cardLeftRight = cardShows && s.card?.side === 'left' ? HUD_INSET + s.card.w : HUD_INSET;
  const left = Math.max(peopleRight, cardLeftRight) + HUD_GAP;
  let rightEdge = s.viewW - HUD_INSET;
  if (cardShows && s.card?.side === 'right') rightEdge = Math.min(rightEdge, s.viewW - HUD_INSET - s.card.w);
  if (s.sidePanelLeft !== null) rightEdge = Math.min(rightEdge, s.sidePanelLeft);
  return { left, right: Math.max(left, rightEdge - HUD_GAP) };
}

export interface TopBandInput extends HudSides {
  viewH: number;
  view: '2d' | '3d';
  mapW: number;
  mapH: number;
  /** The bar's measured widths (see BarLayoutInput) and one row's height; `barW` is the bar's own width (its widest row). */
  modesW: number;
  meW: number;
  placesW: number;
  viewToggleW: number;
  barRowH: number;
  barW: number;
  /** The pills zone: the widest pill on one line (its natural width) and the zone's height (single-line pills). */
  pillsW: number;
  pillsH: number;
  /** The desk cue's measured height while it shows (it is one of the pills, so it is in `pillsH`, and is taken out again); 0 or absent while it is hidden. Row 2 counts only DESK_CUE_LINE_H, never this. */
  cueH?: number;
  /** The call panel's own width (it follows callMaxW). */
  callW: number;
  /** The bottom cells (see HudReservesInput); the bottom-centre column is measured without the lock hint. */
  chatH: number;
  bottomRightH: number;
  bottomCentreH: number;
  hintShows: boolean;
}
export interface TopBand {
  /** --hud-pills-left, --hud-pills-w */
  pillsLeft: number;
  pillsW: number;
  /** --hud-row2-top: under the whole bar (and the minimap room in first person), and under the pills when they are taller. */
  row2Top: number;
  /** The call panel's bounds (page x) and the width between them: --hud-call-max-w. */
  callBoundLeft: number;
  callBoundRight: number;
  callMaxW: number;
  /** --hud-call-max-h */
  callMaxH: number;
  /** --hud-call-left: centred on the page when it fits. */
  callLeft: number;
  /** The share stage's width: min(960, callMaxW - 20). */
  shareStageW: number;
  /** --hud-bottom-reserve */
  bottomReserve: number;
}

/**
 * The height of the desk cue pill: fixed in src/style.css (`#deskCue { height: 34px; box-sizing: border-box }`, tests/unit/hud-css.test.ts checks
 * they agree). 34 is what it measured with its Customize desk button (20 px) inside a 6 px padding and a 1 px border. In top-down row 2 always
 * leaves room for this line under the other pills, whether the cue shows or not, so the call panel never moves when the cue comes and goes
 * (ui-quality 2b review N2). First person does not count it.
 */
export const DESK_CUE_LINE_H = 34;

/** Row 2 of the top band and everything that hangs from it: the pills, the call panel's room, the shared bottom reserve. Pure; no measurement here. */
export function topBand(i: TopBandInput): TopBand {
  const pos = (n: number) => Math.max(0, n);
  const band = barBand(i);
  const pillsBottom = HUD_INSET + pos(i.pillsH);
  // Top-down: the cue's line is always counted (the pills without the cue, a gap and the cue line), so row 2 is the same with and without it.
  const cueH = pos(i.cueH ?? 0);
  const pillsWithoutCue = pos(i.pillsH - (cueH > 0 ? cueH + HUD_GAP : 0));
  const row2PillsBottom = i.view === '2d' ? HUD_INSET + pillsWithoutCue + HUD_GAP + DESK_CUE_LINE_H : pillsBottom;
  const row2Top = Math.max(band.slotTop, i.view === '2d' || i.pillsH > 0 ? row2PillsBottom + HUD_GAP : 0);

  // The pills sit at the top inset, between the people list and the right column (the minimap in first person, the bar, which is beside them in
  // top-down and, in first person, only when they are tall enough to reach it).
  const pillsLeftBound = sideBounds(i, HUD_INSET, false).left;
  const barBeside = i.view === '2d' || pillsBottom > HUD_INSET + band.minimapRoomH + HUD_GAP;
  let pillsRightEdge = i.viewW - HUD_INSET - (barBeside ? pos(i.barW) : 0);
  if (i.view === '3d') pillsRightEdge = Math.min(pillsRightEdge, minimapBox(i.viewW, i.mapW, i.mapH).x);
  const pillsRight = Math.max(pillsLeftBound, pillsRightEdge - HUD_GAP);
  const pillsW = Math.min(pos(i.pillsW), pillsRight - pillsLeftBound);
  const pillsLeft = centreWithin(pillsW, i.viewW, pillsLeftBound, pillsRight);

  const bottomReserve = bottomReserveOf(i);
  const b = sideBounds(i, row2Top);
  const callMaxW = b.right - b.left;
  const callW = Math.min(pos(i.callW), callMaxW);
  return {
    pillsLeft, pillsW, row2Top,
    callBoundLeft: b.left, callBoundRight: b.right, callMaxW,
    callMaxH: pos(i.viewH - row2Top - bottomReserve - HUD_GAP),
    callLeft: centreWithin(callW, i.viewW, b.left, b.right),
    shareStageW: pos(Math.min(960, callMaxW - 20)),
    bottomReserve,
  };
}

export interface CentreZoneInput extends HudSides {
  viewH: number;
  /** From topBand. */
  row2Top: number;
  bottomReserve: number;
  /** The three bottom cells' heights (the lock hint is not in the bottom-centre column): the one-line hint sits above the tallest. */
  chatH: number;
  bottomCentreH: number;
  bottomRightH: number;
  /** The call panel's height; 0 when it is not shown. */
  callH: number;
}
export interface CentreZone {
  /** --hud-centre-top: under the call panel when that leaves CENTRE_MIN, else over it (never above row 2, never negative). */
  top: number;
  /** The zone's page x bounds (right clears the open side panel, the music card and the notices column, notice or no notice) and the width between. */
  left: number;
  right: number;
  width: number;
  /** The zone's height: to the bottom reserve. */
  height: number;
  /** The dialog sits over the call panel (body[data-centre-over]). */
  over: boolean;
  /** Where the lock hint is drawn: centred in the free area under the call, or as one line above the whole bottom band (the tallest of chat, bottom-centre, bottom-right) when that area is too short. Follows the call's height only. */
  hintIn: 'centre' | 'bottom';
  /** The hint's top edge in either form. */
  hintTop: number;
}

/** The centre zone of the dialogs (desk card, shop, board) and the lock hint. Notices are not an input: the zone clears their column always. */
export function centreZone(i: CentreZoneInput): CentreZone {
  const pos = (n: number) => Math.max(0, n);
  const floor = pos(i.viewH - i.bottomReserve);
  const callShows = i.callH > 0;
  const underCall = callShows ? i.row2Top + i.callH + HUD_GAP : i.row2Top;
  const fits = floor - underCall >= CENTRE_MIN;
  const over = callShows && !fits;
  const top = pos(fits || !callShows ? underCall : Math.max(i.row2Top, floor - CENTRE_MIN));

  const b = sideBounds(i, top);
  const noticesLeft = i.viewW - HUD_INSET - noticesWidth(i.viewW);
  const right = Math.max(b.left, Math.min(b.right, noticesLeft - HUD_GAP));

  const free = floor - underCall;
  const hintIn = free >= LOCK_HINT_CENTRE_H + 2 * HUD_INSET ? 'centre' : 'bottom';
  const hintTop = hintIn === 'centre'
    ? underCall + (free - LOCK_HINT_CENTRE_H) / 2
    : pos(i.viewH - HUD_INSET - bottomBandH(i) - HUD_GAP - LOCK_HINT_LINE_H);
  return { top, left: b.left, right, width: right - b.left, height: pos(floor - top), over, hintIn, hintTop };
}

/**
 * Says whether the overlay must be measured again. Measuring (getBoundingClientRect) forces the page to lay itself out, so it
 * runs only when the cheap `key` (text, what is shown, window size, mode, camera) differs from the last measured one, or after
 * `invalidate()` (a box changed size). The first call always measures.
 */
export function createMeasureGate(): { shouldMeasure(key: string): boolean; invalidate(): void } {
  let last: string | null = null;
  let dirty = false;
  return {
    shouldMeasure(key) {
      if (!dirty && key === last) return false;
      dirty = false;
      last = key;
      return true;
    },
    invalidate() {
      dirty = true;
    },
  };
}

/**
 * The map camera's part of the overlay layout key. Only the music card's desk check reads the camera, so it counts only while
 * the card is shown in top-down; otherwise walking would change the key every frame and force a measure.
 */
export function cameraKey(mode: '2d' | '3d', jamHidden: boolean, cam: { x: number; y: number } | null, zoom: number): string {
  if (mode !== '2d' || jamHidden || !cam) return '';
  return `${Math.round(cam.x * 2)},${Math.round(cam.y * 2)},${Math.round(zoom * 100)}`;
}
