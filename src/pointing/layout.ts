// Where the Pointing board sits on the page. The board never starts under the call panel, so none of its controls can be
// covered by it; when little height is left its body scrolls inside while its header stays. It also leaves alone what the overlay keeps clear:
// the place chip row at the top left, the view switch and (in first person) the small map at the top right, the hint line and the bar at the
// bottom, so the bar's mic, camera and Share screen buttons stay in reach while the board is open. Pure: the caller measures.
import { BAR_H, HINT_LINE_H, HUD_GAP, aboveBar, type Box } from '../hudLayout';

export const BOARD_MARGIN = 16;
/** The board starts at least this far from the top (below the place chip row). */
export const BOARD_TOP = 64;
/** Gap kept below the call panel, the top line and the switch row, and left of the top-right column. */
export const BOARD_GAP = 8;
/** Below this height the board's body scrolls inside it (its header and banners stay pinned). */
export const BOARD_MIN_BODY = 360;
/**
 * While a side panel is open the board narrows to end left of it, but never below this width (its head ellipsises, its bar wraps and its body scrolls
 * inside); when less would remain it keeps this width and the panel lies over it, as panels always did (spec 015). Only below the supported window sizes.
 */
export const BOARD_MIN_W = 480;
/** The board is never made shorter than this, so the header and one line of body always fit. */
const BOARD_MIN_HEIGHT = 120;

export interface BoardBox extends Box {
  /** Less than `BOARD_MIN_BODY` is left: the board's body scrolls inside while its header stays pinned. */
  scrolls: boolean;
}

/** What the board keeps clear (measured by the caller while the board is open). */
export interface BoardReserves {
  /** The lowest edge of the top line (the place chip, with the arena pills beside it), in page pixels; 0 when none shows. */
  topLine: number;
  /** The view switch's box, top right. */
  viewSwitch: Box | null;
  /** The small map under the switch: first person only (null in the map view). */
  minimap: Box | null;
  /** The open side panel's box (Status, Pets, Arena, Admin, Keys), or null when none is open: the board ends left of it. */
  side: Box | null;
}

/** The reserves from the boxes the page shows: `chip` is the top line's box (the place chip, or it joined with the arena pills). */
export function boardReserves(i: { chip: Box | null; viewSwitch: Box | null; minimap: Box | null; side?: Box | null }): BoardReserves {
  return { topLine: i.chip && i.chip.w > 0 && i.chip.h > 0 ? i.chip.y + i.chip.h : 0, viewSwitch: i.viewSwitch, minimap: i.minimap, side: i.side ?? null };
}

/** The lowest the board may end: just over the hint line (the line is always counted, shown or not, so nothing moves when a hint appears). */
const hintTop = (pageH: number) => pageH - (aboveBar(BAR_H) + HINT_LINE_H + HUD_GAP);

/**
 * `callPanel`: the call panel's box, or null with no call. `reserves`: the top line, the view switch and the small map. The board starts under the
 * top line and under the call panel; in the map view it also starts under the switch row, in first person it ends left of the switch and the small
 * map instead, and in both views left of the open side panel (down to `BOARD_MIN_W`); it ends over the hint line. When even `BOARD_MIN_HEIGHT` does not fit it runs into the hint line's room, never into the bar.
 */
export function boardBox(page: { w: number; h: number }, callPanel: Box | null, reserves: BoardReserves): BoardBox {
  const { viewSwitch, minimap } = reserves;
  let y = Math.max(BOARD_TOP, reserves.topLine > 0 ? reserves.topLine + BOARD_GAP : 0);
  let rightEdge = page.w - BOARD_MARGIN;
  if (minimap) {
    // First person: the column (switch and small map) stays whole, the board ends before it.
    const columnLeft = Math.min(minimap.x, viewSwitch ? viewSwitch.x : minimap.x);
    rightEdge = Math.min(rightEdge, columnLeft - BOARD_GAP);
  } else if (viewSwitch) {
    y = Math.max(y, viewSwitch.y + viewSwitch.h + BOARD_GAP);
  }
  if (reserves.side) {
    // A side panel is open: the board ends left of it (so its close button is never under the panel), but keeps BOARD_MIN_W, never wider than without it.
    const wanted = reserves.side.x - BOARD_GAP;
    rightEdge = Math.max(Math.min(rightEdge, wanted), Math.min(rightEdge, BOARD_MARGIN + BOARD_MIN_W));
  }
  if (callPanel) y = Math.max(y, callPanel.y + callPanel.h + BOARD_GAP);
  const barTop = page.h - aboveBar(BAR_H);
  const end = Math.min(barTop, Math.max(hintTop(page.h), y + BOARD_MIN_HEIGHT));
  const h = Math.max(0, end - y);
  return { x: BOARD_MARGIN, y, w: Math.max(0, rightEdge - BOARD_MARGIN), h, scrolls: h < BOARD_MIN_BODY };
}

/** Whether two boxes share any area. A box with no width or height (a hidden element) overlaps nothing. */
export function boxesOverlap(a: Box, b: Box): boolean {
  if (a.w <= 0 || a.h <= 0 || b.w <= 0 || b.h <= 0) return false;
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}
