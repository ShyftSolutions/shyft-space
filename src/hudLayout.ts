// Small pure layout rules for the page overlay, so the boxes they compute can be tested without a browser.

export interface Box { x: number; y: number; w: number; h: number }

/** The gap kept between two overlay pieces. */
export const HUD_GAP = 8;

/**
 * Where the area-name pill goes (its left edge, in CSS pixels). It sits in the middle of the page, but moves left of the
 * actions pill (and right of the people list) when the middle is taken; if it cannot fit between them it keeps the people list clear.
 */
export function zoneLeft(width: number, pageWidth: number, minLeft: number, maxRight: number): number {
  const ideal = (pageWidth - width) / 2;
  const fitted = Math.min(ideal, maxRight - width);
  return Math.max(fitted, minLeft);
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

// ---- The right column, the bottom band and the narrow-bar "More" menu (ui-quality step 2a) -------------------------------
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
/** Below this page width the top bar moves buttons into a "More" menu; from it, nothing moves. */
export const BAR_MORE_BELOW = 1100;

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

/** The buttons of the actions pill, in page order. */
export type BarButtonId = 'mic' | 'cam' | 'desk' | 'character' | 'status' | 'pets' | 'arena' | 'admin';
/** The ones the More menu may take, in the order they move. */
export type BarMovable = 'admin' | 'arena' | 'pets';
const MOVE_ORDER: readonly BarMovable[] = ['admin', 'arena', 'pets'];
/** Where the separator sits in the pill (after the camera button). */
const PILL_ORDER: readonly (BarButtonId | 'sep')[] = ['mic', 'cam', 'sep', 'desk', 'character', 'status', 'pets', 'arena', 'admin'];

export interface BarOverflowInput {
  viewW: number;
  admin: boolean;
  /** Measured width of every button. Status changes with its label, so measure it; the Admin width is ignored for a plain user. */
  widths: Record<BarButtonId, number>;
  /** The separator's width with its margins. */
  separatorW: number;
  /** The More button's own width (it is part of the pill while anything is moved). */
  moreW: number;
  /** Gap between the pill's children. */
  gap: number;
  /** The pill's padding and borders, both sides together. */
  padding: number;
  /** --hud-bar-max-w. */
  barMaxW: number;
}
export interface BarOverflow {
  /** Which buttons are in the More menu, in the order they moved. */
  moved: BarMovable[];
  /** Whether the pill, on one line, is within the bar's max width. False after everything movable moved means the sweep should flag it. */
  fits: boolean;
  /** The pill's width with these buttons moved (More button included). */
  pillW: number;
}

function pillWidth(input: BarOverflowInput, moved: readonly BarMovable[]): number {
  const parts: number[] = [];
  for (const id of PILL_ORDER) {
    if (id === 'sep') parts.push(Math.max(0, input.separatorW));
    else if (id === 'admin' && !input.admin) continue;
    else if ((id === 'admin' || id === 'arena' || id === 'pets') && moved.includes(id)) continue;
    else parts.push(Math.max(0, input.widths[id]));
  }
  if (moved.length) parts.push(Math.max(0, input.moreW));
  const gaps = Math.max(0, parts.length - 1) * Math.max(0, input.gap);
  return parts.reduce((a, b) => a + b, 0) + gaps + Math.max(0, input.padding);
}

/**
 * The narrow-bar rule, the one place that decides what goes into the More menu. Below BAR_MORE_BELOW the buttons Admin, Arena and
 * Pets move (in that order, only as many as needed) until the pill fits on one line within the bar's max width; mic, camera, Desk,
 * Character and Status never move. From BAR_MORE_BELOW nothing moves. Swap this function (and its tests) to change the rule.
 */
export function barOverflow(input: BarOverflowInput): BarOverflow {
  const moved: BarMovable[] = [];
  const room = Math.max(0, input.barMaxW);
  const candidates = MOVE_ORDER.filter((id) => id !== 'admin' || input.admin);
  if (input.viewW < BAR_MORE_BELOW) {
    for (const id of candidates) {
      if (pillWidth(input, moved) <= room) break;
      moved.push(id);
    }
  }
  const pillW = pillWidth(input, moved);
  return { moved, fits: pillW <= room, pillW };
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
  /** The actions pill's width after barOverflow, and the 2D/3D switch's width. */
  pillW: number;
  viewToggleW: number;
  /** One bar row's height. */
  barRowH: number;
  chatH: number;
  /** The music card: which side it sits on and its height, or null when it is not shown. */
  card: { side: 'left' | 'right'; h: number } | null;
  /** The bottom-right column (Build button over the help) and the bottom-centre column (desk hint, arena health). */
  bottomRightH: number;
  bottomCentreH: number;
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
  const barMaxW = barMaxWidth(input.viewW, input.peopleW);
  const minimapRoomH = input.view === '3d' ? (() => { const b = minimapBox(input.viewW, input.mapW, input.mapH); return pos(b.y + b.h - HUD_INSET); })() : 0;
  const rows = barRows([input.pillW, input.viewToggleW], barMaxW, gap).length;
  const barH = rows * pos(input.barRowH) + Math.max(0, rows - 1) * gap;
  const slotTop = HUD_INSET + (minimapRoomH > 0 ? minimapRoomH + gap : 0) + barH + gap;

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
  const bottomReserve = Math.max(blReserve, noticeBottom, HUD_INSET + pos(input.bottomCentreH) + gap);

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
