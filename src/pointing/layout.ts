// Where the Pointing board sits on the page. The board never starts under the call panel, so none of its controls can be
// covered by it; when little height is left its body scrolls inside while its header stays. Pure: the caller measures.
import type { Box } from '../hudLayout';

export const BOARD_MARGIN = 16;
/** The board starts this far from the top with no call (below the top bar). */
export const BOARD_TOP = 64;
/** Gap kept below the call panel (and the top bar). */
export const BOARD_GAP = 8;
/** Below this height the board's body scrolls inside it (its header and banners stay pinned). */
export const BOARD_MIN_BODY = 360;
/** The board is never made shorter than this, so the header and one line of body always fit. */
const BOARD_MIN_HEIGHT = 120;

export interface BoardBox extends Box {
  /** Less than `BOARD_MIN_BODY` is left: the board's body scrolls inside while its header stays pinned. */
  scrolls: boolean;
}

/**
 * `callPanel`: the call panel's box, or null with no call. `topBar`: the top-right buttons' box (lower in first person,
 * two rows at narrow widths), so the board starts below it as well.
 */
export function boardBox(page: { w: number; h: number }, callPanel: Box | null, topBar: Box | null = null): BoardBox {
  let y = BOARD_TOP;
  if (topBar) y = Math.max(y, topBar.y + topBar.h + BOARD_GAP);
  if (callPanel) y = Math.max(y, callPanel.y + callPanel.h + BOARD_GAP);
  const h = Math.max(BOARD_MIN_HEIGHT, page.h - y - BOARD_MARGIN);
  return { x: BOARD_MARGIN, y, w: Math.max(0, page.w - 2 * BOARD_MARGIN), h, scrolls: h < BOARD_MIN_BODY };
}

/** Whether two boxes share any area. A box with no width or height (a hidden element) overlaps nothing. */
export function boxesOverlap(a: Box, b: Box): boolean {
  if (a.w <= 0 || a.h <= 0 || b.w <= 0 || b.h <= 0) return false;
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}
