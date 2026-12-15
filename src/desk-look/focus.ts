// Keeps a keyboard user's place when the Customize desk panel redraws itself (the redraw replaces every control).
// A control that should keep focus carries data-key; focus is put back on the control with the same key, and only when it was
// inside the panel before the redraw, so a drag in the picture or an answer from the server never takes focus.

export interface FocusRoot {
  contains(node: unknown): boolean;
  querySelector(selector: string): { focus(): void } | null;
}

type Active = { dataset?: Record<string, string | undefined>; matches?(selector: string): boolean } | null;

/** True when a control inside `root` has focus that the browser shows (keyboard focus); focus from a mouse click does not count. */
export function keyboardFocusIn(root: FocusRoot, active: Active): boolean {
  return !!active && root.contains(active) && !!active.matches?.(':focus-visible');
}

/** The key of the control that has keyboard focus inside `root`, or null when focus is elsewhere, came from the mouse, or is on a control without a key. */
export function focusedKey(root: FocusRoot, active: Active): string | null {
  return keyboardFocusIn(root, active) ? active?.dataset?.key ?? null : null;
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
