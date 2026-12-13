// Keeps a keyboard user's place when the Customize desk panel redraws itself (the redraw replaces every control).
// A control that should keep focus carries data-key; focus is put back on the control with the same key, and only when it was
// inside the panel before the redraw, so a drag in the picture or an answer from the server never takes focus.

export interface FocusRoot {
  contains(node: unknown): boolean;
  querySelector(selector: string): { focus(): void } | null;
}

/** The key of the control that has focus inside `root`, or null when focus is elsewhere or on a control without a key. */
export function focusedKey(root: FocusRoot, active: { dataset?: Record<string, string | undefined> } | null): string | null {
  return active && root.contains(active) ? active.dataset?.key ?? null : null;
}

/** Puts focus back on the control with `key`; does nothing when there is no key or no such control (for example a disabled one). */
export function restoreFocus(root: FocusRoot, key: string | null): void {
  if (key) root.querySelector(`[data-key="${key}"]`)?.focus();
}

/** Where focus goes after removing item `i`: the item that took its place, else the "Add something" menu. */
export function afterRemoveKey(i: number, itemsLeft: number): string {
  return i < itemsLeft ? itemKey(i) : ADD_KEY;
}

export const itemKey = (i: number) => `dl-item-${i}`;
export const ADD_KEY = 'dl-add';
