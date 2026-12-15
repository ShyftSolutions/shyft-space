// Where a dragged card would land, from the boxes the board measured. Pure: the board passes in rectangles, this decides.

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface DropLayout {
  /** The scrolling area the columns sit in: a drop outside it is nothing. */
  board: Rect;
  /** In board order. */
  columns: { id: string; box: Rect }[];
  /** The queue panel (beside or over the columns area), when it is showing. */
  queue: Rect | null;
}

/** `{gap: i}`: a new column before column i (n = after the last); `{column}`: into that column; `{queue}`: back to the queue. */
export type DropTarget = { gap: number } | { column: string } | { queue: true } | null;

const inside = (x: number, y: number, r: Rect) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;

/**
 * The queue is tested first: it sits beside the columns area as well as over it. Otherwise only the horizontal place matters: the middle third of a
 * column is that column; everything left of it, up to the middle third of the one before, is the gap that joins them.
 */
export function dropTargetAt(x: number, y: number, layout: DropLayout): DropTarget {
  if (layout.queue && inside(x, y, layout.queue)) return { queue: true };
  if (!inside(x, y, layout.board)) return null;
  const { columns } = layout;
  for (let i = 0; i < columns.length; i++) {
    const { left, right } = columns[i].box;
    const third = (right - left) / 3;
    if (x < left + third) return { gap: i };
    if (x < right - third) return { column: columns[i].id };
  }
  return { gap: columns.length };
}

/** How near the edge the board starts to scroll, and how fast it goes at the edge, in pixels a frame. */
export const SCROLL_EDGE = 48;
export const SCROLL_MAX = 18;

/** Pixels to scroll the board this frame while a card is dragged at `x`: negative left, positive right, 0 away from the edges. */
export function autoScrollStep(x: number, box: { left: number; right: number }): number {
  const toLeft = x - box.left;
  const toRight = box.right - x;
  if (toLeft < SCROLL_EDGE && toLeft <= toRight) return -Math.ceil((SCROLL_MAX * (SCROLL_EDGE - Math.max(0, toLeft))) / SCROLL_EDGE);
  if (toRight < SCROLL_EDGE) return Math.ceil((SCROLL_MAX * (SCROLL_EDGE - Math.max(0, toRight))) / SCROLL_EDGE);
  return 0;
}

/** The scroll for a dragged card at (x, y): only while the pointer is inside the columns area (not over the queue or the people list). */
export function dragScrollStep(x: number, y: number, area: Rect): number {
  if (x < area.left || x > area.right || y < area.top || y > area.bottom) return 0;
  return autoScrollStep(x, area);
}
