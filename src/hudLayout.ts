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
 * Used for the centre dialogs (the call panel and the pills use centreWithin directly).
 */
export function pieceLeft(width: number, pageWidth: number, minLeft: number, maxRight: number): number {
  const w = Math.min(Math.max(0, width), Math.max(0, maxRight - minLeft));
  return Math.max(Math.ceil(minLeft), Math.floor(centreWithin(w, pageWidth, minLeft, maxRight)));
}

/** How far to move a piece that now sits with its left edge at `naturalLeft` so that its left edge is `pieceLeft(...)`. */
export function pieceShift(width: number, pageWidth: number, minLeft: number, maxRight: number, naturalLeft: number): number {
  return pieceLeft(width, pageWidth, minLeft, maxRight) - Math.round(naturalLeft);
}

/** The room the bottom-centre zone (hint line, health box) may stand in: from the chat column's right edge plus the gap to the page inset. Same with the chat open or closed. */
export function bottomCentreBounds(viewW: number, chatColumnRight: number): { left: number; right: number } {
  return { left: chatColumnRight + HUD_GAP, right: viewW - HUD_INSET };
}

/** How far to move the bottom-centre zone (`width` wide, its left edge at `naturalLeft` with no shift) so it is centred on the page when the bounds allow, else as near as they do. */
export function bottomCentreShift(width: number, viewW: number, chatColumnRight: number, naturalLeft: number): number {
  const b = bottomCentreBounds(viewW, chatColumnRight);
  return pieceShift(width, viewW, b.left, b.right, naturalLeft);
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
 * Where a map label (centered on `cx`, sitting on `bottom`) is drawn so it stays on the page, under the top row and clear of
 * the boxes in `avoid` (the call panel): it goes above such a box when there is room, otherwise below it.
 * `aside` holds the boxes it may only step sideways around (a side panel, the chat): when the up/down result still overlaps
 * one of those (or an `avoid` box), it moves to the side of that box, keeping its bottom. When neither side is free (a side panel
 * on the right and the call panel next to it), it goes on the row under the call panel, at its own `cx` or beside a box on that row
 * (the lowest row that has a spot wins; never under an `aside` box). When no spot is free anywhere it stays as the up/down pass left it.
 * Every gap is HUD_GAP. Pure and cheap: the extra rows are only looked at when the first three steps found nothing.
 */
export function placeMapLabel(
  label: { cx: number; bottom: number; w: number; h: number },
  page: { w: number; h: number },
  avoid: readonly Box[],
  top: number,
  margin = 8,
  aside: readonly Box[] = [],
): { cx: number; bottom: number } {
  const { w, h } = label;
  const minBottom = top + h, maxBottom = page.h - margin;
  const cx = Math.max(margin + w / 2, Math.min(label.cx, page.w - margin - w / 2));
  let bottom = Math.max(minBottom, Math.min(label.bottom, maxBottom));
  for (const box of avoid) {
    if (!overlaps({ x: cx - w / 2, y: bottom - h, w, h }, box)) continue;
    const above = box.y - HUD_GAP;
    bottom = above >= minBottom ? above : Math.min(box.y + box.h + HUD_GAP + h, maxBottom);
  }
  const all = [...avoid, ...aside];
  const at = (x: number, bt: number): Box => ({ x: x - w / 2, y: bt - h, w, h });
  const clearAt = (x: number, bt: number) => all.every((b) => !overlaps(at(x, bt), b));
  if (clearAt(cx, bottom)) return { cx, bottom };
  const inPage = (x: number) => x - w / 2 >= margin && x + w / 2 <= page.w - margin;
  /** The in-page spots beside the boxes that the label at (cx, bt) overlaps, clear of every box, nearest to cx first. */
  const sideSpots = (bt: number) => {
    const spots: number[] = [];
    for (const b of all) {
      if (!overlaps(at(cx, bt), b)) continue;
      spots.push(b.x - HUD_GAP - w / 2, b.x + b.w + HUD_GAP + w / 2);
    }
    return spots.filter(inPage);
  };
  const side = sideSpots(bottom);
  const best = side.filter((x) => clearAt(x, bottom)).sort((p, q) => Math.abs(p - cx) - Math.abs(q - cx))[0];
  if (best !== undefined) return { cx: best, bottom };
  // Step 4: the call panel is what stops the side spots; try the row under each call-panel box a side spot ran into.
  const rows = avoid
    .filter((b) => side.some((x) => overlaps(at(x, bottom), b)))
    .map((b) => b.y + b.h + HUD_GAP + h)
    .filter((bt) => bt <= maxBottom)
    .sort((p, q) => p - q);
  for (const bt of rows) {
    if (clearAt(cx, bt)) return { cx, bottom: bt };
    const spot = sideSpots(bt).filter((x) => clearAt(x, bt)).sort((p, q) => Math.abs(p - cx) - Math.abs(q - cx))[0];
    if (spot !== undefined) return { cx: spot, bottom: bt };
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

// ---- The bar at the bottom, the top-right column and the bands around them (ui-redesign) --------------------------
// Pure sizes only: src/hudZones.ts measures the page, calls these and writes the results as --hud-* custom properties.

/** The distance kept between the overlay and the page edge. */
export const HUD_INSET = 16;
/** The side panels' slot keeps at least this much height; the notices give way first. */
export const SIDE_SLOT_MIN_H = 200;
/**
 * The least height the notices box always gets (about one notice with its two buttons: a knock, a ring, a wave). When the notice and
 * an open side panel cannot both fit, the notice wins and the panel scrolls in what is left.
 */
export const NOTICE_MIN_H = 96;

/** The bar at the bottom: one row of square picture buttons, a 44 px button and 6 px around it (src/style.css has the same numbers). */
export const BAR_BUTTON_W = 44;
export const BAR_PAD = 6;
export const BAR_GAP = 6;
/** Between two groups: a gap, a 1 px line and the next group's padding (6 + 1 + 6). */
export const BAR_GROUP_SEP = 13;
export const BAR_H = BAR_BUTTON_W + 2 * BAR_PAD;
/** The view switch at the top right: its height (its width is measured: the words come from the page). */
export const VIEW_SWITCH_H = 44;

/**
 * The bar's width for groups of `counts[i]` buttons: the padding, the buttons, the gaps inside each group and the separators between
 * groups (an empty group takes no room). One row always: no wrapping, no "More" menu (the full bar with admin is under 1024 - 2 x HUD_INSET).
 */
export function barWidth(counts: readonly number[]): number {
  const groups = counts.filter((n) => n > 0);
  const buttons = groups.reduce((a, b) => a + b, 0);
  const inside = groups.reduce((a, n) => a + (n - 1), 0);
  return 2 * BAR_PAD + buttons * BAR_BUTTON_W + inside * BAR_GAP + Math.max(0, groups.length - 1) * BAR_GROUP_SEP;
}

/** Where everything that stands above the bar starts, measured up from the page bottom: the bottom inset, the bar and a gap. */
export const aboveBar = (barH: number) => HUD_INSET + Math.max(0, barH) + HUD_GAP;

/** The scale and the frame of the first-person small map (the page's `#minimap` canvas is drawn with them, and topRightColumn sizes its box with them). */
export const MINIMAP_SCALE = 4;
export const MINIMAP_FRAME = 3;

/** What the canvas draws that the page's pieces can cover: the room label in top-down. (The small map is its own element now.) */
export interface CanvasBox extends Box { id: 'mapLabel' }

/** The boxes `?uicheck` publishes (`window.__shyftUi.canvasBoxes()`); the UI sweep adds them as pieces under the page. */
export function canvasBoxes(view: '2d' | '3d', mapLabel: Box | null): CanvasBox[] {
  return view === '2d' && mapLabel ? [{ id: 'mapLabel', ...mapLabel }] : [];
}

/**
 * The hint line: the one line over the bar's middle (the bottom-centre cell) that holds the desk hint, the look hint and the desk cue, one at a
 * time. Each is this high (src/style.css `#hintLine > *`, checked in tests/unit/hud-css.test.ts), and the line is always counted in the bottom
 * reserve (shown or not), so nothing moves when a hint comes and goes.
 */
export const HINT_LINE_H = 40;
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

/**
 * --hud-bottom-reserve: from the page bottom up, the bar (and its inset and a gap), then the tallest of the three bottom cells, then a gap. The
 * middle cell is the arena health box (`bottomCentreH`, measured without the hint line) with the hint line under it: the line is always counted,
 * shown or not. The music card and the notices are not in it.
 */
export function bottomReserveOf(i: { chatH: number; bottomCentreH: number; bottomRightH: number; barH: number }): number {
  const middle = HINT_LINE_H + (i.bottomCentreH > 0 ? HUD_GAP + i.bottomCentreH : 0);
  return aboveBar(i.barH) + Math.max(0, i.chatH, i.bottomRightH, middle) + HUD_GAP;
}

export interface TopRightInput {
  viewW: number;
  viewH: number;
  mode: '2d' | '3d';
  /** The bar's height (BAR_H; the bar is a fixed row). */
  barH: number;
  /** The view switch's measured width (its words come from the page). */
  switchW: number;
  /** The world's size in tiles (the small map is drawn at MINIMAP_SCALE with a MINIMAP_FRAME frame). */
  mapW: number;
  mapH: number;
}
export interface TopRightColumn {
  /** The view switch's box: top right, VIEW_SWITCH_H tall. */
  viewSwitch: Box;
  /** The small map right under the switch, first person only. */
  minimap: Box | null;
  /** The column's width (its widest piece) and where it ends (its lowest piece). */
  width: number;
  bottom: number;
  /** Where the side slot starts (a gap under the column) and the most height it can have: down to just above the bar. */
  slotTop: number;
  slotMaxH: number;
}

/**
 * The right column at the top: the view switch, the small map under it in first person only, then the side slot (Status, Pets, Arena, Admin,
 * Customize desk, Build) down to just above the bar. Nothing but the window, the mode and the world's size feeds it: not a share, a notice or an
 * open panel, so the switch and the map never move. Swap this function (and the side slot's CSS) to put the panels somewhere else.
 */
export function topRightColumn(i: TopRightInput): TopRightColumn {
  const pos = (n: number) => Math.max(0, n);
  const switchW = pos(i.switchW);
  const viewSwitch: Box = { x: pos(i.viewW - HUD_INSET - switchW), y: HUD_INSET, w: switchW, h: VIEW_SWITCH_H };
  let minimap: Box | null = null;
  if (i.mode === '3d') {
    const w = pos(i.mapW) * MINIMAP_SCALE + 2 * MINIMAP_FRAME, h = pos(i.mapH) * MINIMAP_SCALE + 2 * MINIMAP_FRAME;
    minimap = { x: pos(i.viewW - HUD_INSET - w), y: viewSwitch.y + viewSwitch.h + HUD_GAP, w, h };
  }
  const bottom = minimap ? minimap.y + minimap.h : viewSwitch.y + viewSwitch.h;
  const slotTop = bottom + HUD_GAP;
  return {
    viewSwitch, minimap,
    width: Math.max(switchW, minimap ? minimap.w : 0),
    bottom, slotTop,
    slotMaxH: pos(i.viewH - aboveBar(i.barH) - slotTop),
  };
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
  /** The view switch's measured width and the bar's height (see TopRightInput). */
  switchW: number;
  barH: number;
  /** The chat's height (closed: its two clipped lines). */
  chatH: number;
  /** The music card: which side it sits on and its height, or null when it is not shown. */
  card: { side: 'left' | 'right'; h: number } | null;
  /** The bottom-right column and the bottom-centre column (the arena health box), measured WITHOUT the hint line (the reserve adds that line itself). */
  bottomRightH: number;
  bottomCentreH: number;
  /** The notices stack as measured (it may already be clipped at the last max height). */
  noticesH: number;
  /** A side panel is open (hudPanels.sideOwner() !== null): only then the side slot keeps SIDE_SLOT_MIN_H. */
  sideOpen: boolean;
}
export interface HudReserves {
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
  const slotTop = topRightColumn({ viewW: input.viewW, viewH: input.viewH, mode: input.view, barH: input.barH, switchW: input.switchW, mapW: input.mapW, mapH: input.mapH }).slotTop;
  const above = aboveBar(input.barH);

  const cardH = input.card ? pos(input.card.h) : 0;
  const cardLeft = input.card?.side === 'left' && cardH > 0;
  const cardRight = input.card?.side === 'right' && cardH > 0;
  const blReserve = above + pos(input.chatH) + (cardLeft ? gap + cardH : 0) + gap;
  // What the side panel keeps (and the gap under it) before the notices get anything.
  const kept = input.sideOpen ? SIDE_SLOT_MIN_H + gap : 0;
  const roomAbove = (bottom: number) => pos(input.viewH - bottom - slotTop - kept);
  // The right column (notices and side slot) ends above the same tallest-middle cell the bottom band reserves (bottomReserveOf): the hint line (counted
  // shown or not, so nothing moves when a hint appears) with the bottom-centre cell above it, or the bottom-right column when that is taller.
  const middleH = HINT_LINE_H + (input.bottomCentreH > 0 ? gap + pos(input.bottomCentreH) : 0);
  const noticeBottomBase = above + Math.max(input.bottomRightH > 0 ? pos(input.bottomRightH) : 0, middleH) + gap;
  const noticeBottomCard = noticeBottomBase + gap + cardH;
  const noticeBottom = cardRight && roomAbove(noticeBottomCard) >= NOTICE_MIN_H ? noticeBottomCard : noticeBottomBase;
  const bottomReserve = bottomReserveOf(input);

  const noticesMaxH = Math.max(NOTICE_MIN_H, roomAbove(noticeBottom));
  const noticesH = Math.min(pos(input.noticesH), noticesMaxH);
  const brReserve = noticeBottom + (noticesH > 0 ? noticesH + gap : 0);
  const slotH = pos(input.viewH - brReserve - slotTop);

  return { slotTop, slotH, blReserve, brReserve, noticeBottom, bottomReserve, noticesMaxH, noticesH };
}

/**
 * The people list keeps at least two rows above the music card. Measured in src/style.css terms: the panel's 1 px borders and 10 px
 * padding (22), the heading (12 px x 1.4 + 6 px margin = 22.8) and two rows of about 20 px (the Wave/Ring buttons set the row height)
 * make 85.2; rounded up with 4 px for fractional row heights.
 */
export const JAM_PEOPLE_MIN_H = 90;

/**
 * The tallest the music card may be: the page minus the top inset, the room under the chat (the bottom inset, the bar and a gap), the chat,
 * the people list's minimum, and the two gaps the left column's reserve puts around the card. Inputs are the page, the bar and the chat only,
 * never the card's own size (so a pass that writes this finds the same numbers next time). Never negative; the card scrolls inside it.
 */
export function jamMaxH(viewH: number, chatH: number, barH = BAR_H, peopleMinH = JAM_PEOPLE_MIN_H): number {
  return Math.max(0, viewH - HUD_INSET - aboveBar(barH) - Math.max(0, chatH) - 2 * HUD_GAP - Math.max(0, peopleMinH));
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
  /** The view switch's measured width and the bar's height (see TopRightInput). */
  switchW: number;
  barH: number;
  /** The pills zone: the widest pill on one line (its natural width) and the zone's height (single-line pills). */
  pillsW: number;
  pillsH: number;
  /** The call panel's own width (it follows callMaxW). */
  callW: number;
  /** The bottom cells (see HudReservesInput); the bottom-centre column is measured without the hint line. */
  chatH: number;
  bottomRightH: number;
  bottomCentreH: number;
}
export interface TopBand {
  /** --hud-pills-left, --hud-pills-w */
  pillsLeft: number;
  pillsW: number;
  /** --hud-row2-top: under the top-right column (the view switch, and the small map in first person), and under the pills when they are taller. */
  row2Top: number;
  /** --hud-call-top: the call panel's top. In line with the place chip and the view switch (HUD_INSET) when it fits between them, else row2Top. */
  callTop: number;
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
 * Where the call panel's left edge goes for a panel `width` wide, inside the bounds a pass found (callBoundLeft, callBoundRight) on a page
 * `viewW` wide: the same answer topBand gives for that width. The panel's own resize observer uses it to centre the panel in the first
 * frame its width changes, without waiting for a whole pass.
 */
export function callLeftNow(width: number, bounds: { left: number; right: number }, viewW: number): number {
  return centreWithin(Math.min(Math.max(0, width), bounds.right - bounds.left), viewW, bounds.left, bounds.right);
}

/** Row 2 of the top band and everything that hangs from it: the pills, the call panel's room, the shared bottom reserve. Pure; no measurement here. */
export function topBand(i: TopBandInput): TopBand {
  const pos = (n: number) => Math.max(0, n);
  const column = topRightColumn({ viewW: i.viewW, viewH: i.viewH, mode: i.view, barH: i.barH, switchW: i.switchW, mapW: i.mapW, mapH: i.mapH });
  const pillsBottom = HUD_INSET + pos(i.pillsH);
  // The desk cue is on the hint line now, not among the pills, so row 2 follows the pills as they are.
  const row2Top = Math.max(column.slotTop, i.pillsH > 0 ? pillsBottom + HUD_GAP : 0);

  // The pills sit at the top inset, between the people list and the right column: always clear of the view switch (same row), and, in first
  // person, of the small map under it only when they are tall enough to reach it.
  const pillsLeftBound = sideBounds(i, HUD_INSET, false).left;
  let pillsRightEdge = column.viewSwitch.x;
  if (column.minimap && pillsBottom + HUD_GAP > column.minimap.y) pillsRightEdge = Math.min(pillsRightEdge, column.minimap.x);
  const pillsRight = Math.max(pillsLeftBound, pillsRightEdge - HUD_GAP);
  const pillsW = Math.min(pos(i.pillsW), pillsRight - pillsLeftBound);
  const pillsLeft = centreWithin(pillsW, i.viewW, pillsLeftBound, pillsRight);

  const bottomReserve = bottomReserveOf(i);
  // The call panel starts level with the place chip and the view switch when it is clear of both sideways (and nothing sits in the pills' row):
  // its room is then what lies between the chip (or the people list) and the switch (or the small map under it). A panel that does not fit
  // there, measured as it is now (strictly narrower than the room), stays under the column at row2Top, as it was.
  const early = sideBounds(i, HUD_INSET);
  const earlyRight = Math.max(early.left, Math.min(early.right, Math.min(column.viewSwitch.x, column.minimap ? column.minimap.x : Infinity) - HUD_GAP));
  const level = i.pillsH <= 0 && pos(i.callW) < earlyRight - early.left - 1;
  const callTop = level ? HUD_INSET : row2Top;
  const b = level ? { left: early.left, right: earlyRight } : sideBounds(i, row2Top);
  const callMaxW = b.right - b.left;
  const callW = Math.min(pos(i.callW), callMaxW);
  return {
    pillsLeft, pillsW, row2Top, callTop,
    callBoundLeft: b.left, callBoundRight: b.right, callMaxW,
    callMaxH: pos(i.viewH - callTop - bottomReserve - HUD_GAP),
    callLeft: callLeftNow(callW, b, i.viewW),
    shareStageW: pos(Math.min(960, callMaxW - 20)),
    bottomReserve,
  };
}

export interface CentreZoneInput extends HudSides {
  /** The call panel's top when it is not row2Top (topBand's callTop); row2Top when omitted. */
  callTop?: number;
  viewH: number;
  /** From topBand. */
  row2Top: number;
  bottomReserve: number;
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
}

/** The centre zone of the dialogs (desk card, shop, board). Notices are not an input: the zone clears their column always. */
export function centreZone(i: CentreZoneInput): CentreZone {
  const pos = (n: number) => Math.max(0, n);
  const floor = pos(i.viewH - i.bottomReserve);
  const callShows = i.callH > 0;
  const underCall = callShows ? (i.callTop ?? i.row2Top) + i.callH + HUD_GAP : i.row2Top;
  const fits = floor - underCall >= CENTRE_MIN;
  const over = callShows && !fits;
  const top = pos(fits || !callShows ? underCall : Math.max(i.row2Top, floor - CENTRE_MIN));

  const b = sideBounds(i, top);
  const noticesLeft = i.viewW - HUD_INSET - noticesWidth(i.viewW);
  const right = Math.max(b.left, Math.min(b.right, noticesLeft - HUD_GAP));

  return { top, left: b.left, right, width: right - b.left, height: pos(floor - top), over };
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
