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

/** The dark frame the first-person map has around its picture, on every side (CSS pixels). */
export const MAP_FRAME = 3;
/** The distance from the page edge to the map picture's right edge, and (with no bar shown) from the top (CSS pixels). */
export const MAP_MARGIN = 16;

/**
 * Where the first-person map's picture is drawn (its top-left corner, CSS pixels). It hangs at the right edge, with its frame
 * `HUD_GAP` under the top bar's measured box; with no bar shown (`bar` is null or has no height) it keeps the old place, 16 px
 * from the top. Only the map's width matters: the top never depends on its height.
 */
export function minimapOrigin(pageWidth: number, mapWidth: number, bar: Box | null): { x: number; y: number } {
  const x = pageWidth - mapWidth - MAP_MARGIN;
  const y = bar && bar.h > 0 ? bar.y + bar.h + HUD_GAP + MAP_FRAME : MAP_MARGIN;
  return { x, y };
}
