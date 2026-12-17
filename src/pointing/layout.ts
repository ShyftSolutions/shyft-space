// Where the Pointing board sits on the page. The board never starts under the call panel, so none of its controls can be
// covered by it; when little height is left its body scrolls inside while its header stays. It also leaves alone what the overlay keeps clear:
// the place chip row at the top left, the view switch and (in first person) the small map at the top right, the bar at the
// bottom, so the bar's mic, camera and Share screen buttons stay in reach while the board is open. Pure: the caller measures.
import { BAR_H, aboveBar, type Box } from '../hudLayout';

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

/**
 * `callPanel`: the call panel's box, or null with no call. `reserves`: the top line, the view switch and the small map. The board starts under the
 * top line and under the call panel; in the map view it also starts under the switch row, in first person it ends left of the switch and the small
 * map instead, and in both views left of the open side panel (down to `BOARD_MIN_W`); it ends `HUD_GAP` over the bar (the bottom band's lower edge), hint shown or not, so the chat log and the hint line, which the board covers, never show under it. It never touches the bar.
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
  const h = Math.max(0, barTop - y);
  return { x: BOARD_MARGIN, y, w: Math.max(0, rightEdge - BOARD_MARGIN), h, scrolls: h < BOARD_MIN_BODY };
}

/** Whether two boxes share any area. A box with no width or height (a hidden element) overlaps nothing. */
export function boxesOverlap(a: Box, b: Box): boolean {
  if (a.w <= 0 || a.h <= 0 || b.w <= 0 || b.h <= 0) return false;
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

// ---------------------------------------------------------------------------------------------------------------------
// How wide the board is, and where a running share sits beside it.

/** The live board (people, columns, queue) is never wider than this; wider rooms leave the sides empty. */
export const LIVE_MAX_W = 1680;
/** Results and "no session yet" (no columns) read best in a column this wide. */
export const COMPACT_MAX_W = 860;
/** The gap between the docked share and the board. */
export const SHARE_GAP = 8;
/** Beside the board the share is never narrower than this. */
export const SHARE_MIN_W = 420;
/** Beside the share the board is never narrower than this. */
export const BESIDE_BOARD_MIN_W = 640;
/** From this area width on the share sits beside the board (640 + the gap + 420); narrower, it is stacked under the board's head, and only when asked for. */
export const BESIDE_MIN_AREA_W = BESIDE_BOARD_MIN_W + SHARE_GAP + SHARE_MIN_W;
/** The docked share's own bar (its name and buttons) and its padding, so the picture gets what is left. */
export const SHARE_BAR_H = 44;
export const SHARE_PAD = 10;
/** Stacked under the board's head, the share needs at least this much height, else it stays folded. */
export const STACKED_MIN_SHARE_H = 200;

/** `area` narrowed to `maxW`, centred on the page where that fits inside the area, else pushed inside it. Top and height stay the area's. */
export function capBox(area: Box, pageW: number, maxW: number): Box {
  const w = Math.max(0, Math.min(area.w, maxW));
  const ideal = Math.floor((pageW - w) / 2);
  const x = Math.max(area.x, Math.min(ideal, area.x + area.w - w));
  return { x, y: area.y, w, h: area.h };
}

/** Where a board without columns (results, no session yet) sits: a column of at most 860 px, centred on the page where the area allows. Its height is the most it may take. */
export function compactBox(area: Box, pageW: number): Box {
  return capBox(area, pageW, COMPACT_MAX_W);
}

/** Where the live board sits: the whole area, but never wider than 1680 px (centred on the page where the area allows). */
export function liveBox(area: Box, pageW: number): Box {
  return capBox(area, pageW, LIVE_MAX_W);
}

/** Below this board width the results put a column's label, points and count on top of its tickets. */
export const RESULTS_STACK_W = 560;

export type BoardSize = 'narrow' | 'normal' | 'wide';

/** The live board's own width class: narrow puts the people in a row on top, wide gives the people and the queue more room. */
export function boardSize(w: number): BoardSize {
  return w < 860 ? 'narrow' : w >= 1400 ? 'wide' : 'normal';
}

export type ShareMode = 'alone' | 'beside' | 'stacked';
export type ShareChoice = 'shown' | 'hidden' | null;

export interface ShareSplit {
  board: Box;
  share: Box | null;
  mode: ShareMode;
}

/**
 * The board and a running share while the board is open. `sharing`: someone shares and is showing. `choice`: what the person picked
 * with Show or Hide (null = nothing yet). Wide areas (>= 1068 px) show the share by default, on the left of the board; narrower ones keep it
 * folded until asked, then the board keeps only its head and the share fills the area under it (`headH`: the head's measured height).
 * Hidden or no share: the board alone, and the share stays a chip in the call strip. A share never interrupts the host's turn.
 */
export function splitWithShare(area: Box, pageW: number, o: { compact: boolean; sharing: boolean; choice: ShareChoice; headH?: number }): ShareSplit {
  const own = o.compact ? compactBox(area, pageW) : liveBox(area, pageW);
  const alone: ShareSplit = { board: own, share: null, mode: 'alone' };
  if (!o.sharing || area.w <= 0 || area.h <= 0) return alone;
  const beside = area.w >= BESIDE_MIN_AREA_W;
  if (o.choice === 'hidden' || (o.choice === null && !beside)) return alone;
  if (beside) {
    const room = area.w - SHARE_GAP - Math.max(BESIDE_BOARD_MIN_W, Math.round(area.w * 0.46));
    const fills = Math.floor(((area.h - SHARE_BAR_H - 2 * SHARE_PAD) * 16) / 9) + 2 * SHARE_PAD; // the width whose 16:9 picture, bar and padding fill the area's height
    const shareW = Math.max(SHARE_MIN_W, Math.min(room, fills));
    const boardW = Math.min(area.w - SHARE_GAP - shareW, o.compact ? COMPACT_MAX_W : LIVE_MAX_W);
    const pair = shareW + SHARE_GAP + boardW;
    const x = Math.max(area.x, Math.min(Math.floor((pageW - pair) / 2), area.x + area.w - pair));
    const shareH = Math.min(area.h, Math.round(((shareW - 2 * SHARE_PAD) * 9) / 16) + SHARE_BAR_H + 2 * SHARE_PAD);
    return {
      board: { x: x + shareW + SHARE_GAP, y: area.y, w: boardW, h: area.h },
      share: { x, y: area.y, w: shareW, h: shareH },
      mode: 'beside',
    };
  }
  const headH = Math.max(0, Math.ceil(o.headH ?? 0));
  const shareH = area.h - headH - SHARE_GAP;
  if (shareH < STACKED_MIN_SHARE_H) return alone;
  return {
    board: { x: own.x, y: area.y, w: own.w, h: headH },
    share: { x: own.x, y: area.y + headH + SHARE_GAP, w: own.w, h: shareH },
    mode: 'stacked',
  };
}
