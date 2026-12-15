// Who gets a key while a part of the page's overlay has focus (ui-redesign rule F1). Pure: src/main.ts reads the page (what has focus, how it
// got it, whether the mouse is locked, whether a panel is open), asks `keyTarget`, and acts on the answer:
//   'control'  leave the key to the focused control (do not call preventDefault, do not handle it as a game key): Space and Enter press it;
//   'blur'     take focus off the control and swallow the key: the keys are the game's again;
//   'game'     the game's own key handling, as before (a key it has no use for, such as Tab, is simply left to the browser, except that a
//              Tab pressed while the mouse is locked is swallowed with preventDefault: the page keeps its focus where it was).
// Keys are KeyboardEvent.code values ('Space', 'Enter', 'NumpadEnter', 'Escape', 'Tab', 'KeyM', ...).

/** The parts of the overlay that can hold keyboard focus: the bar's buttons, the place chip, the view switch, the small map, the open people list. */
export const HUD_FOCUS_KINDS = ['none', 'bar', 'chip', 'switch', 'minimap', 'people'] as const;
export type HudFocus = (typeof HUD_FOCUS_KINDS)[number];

export interface KeyContext {
  /** KeyboardEvent.code of the key pressed. */
  key: string;
  /** What has focus: one of the overlay's controls, or `none` (the page body, the canvas). */
  focus: HudFocus;
  /**
   * The focus got there by the keyboard (Tab, or Esc then Tab...). A click puts focus on a button too, but src/main.ts blurs the button after the
   * click (as it does today), so the keys go back to the game: a control focused by the mouse is not "keyboard focus".
   */
  focusFromKeyboard: boolean;
  /** The mouse is locked to the first-person view. HUD focus is dropped then (nothing visible takes keys), and Tab is ignored. */
  pointerLocked: boolean;
  /** Focus is in a text field (chat, a builder field): the game's existing branches for typing handle the key. */
  typing: boolean;
  /** Build mode is on: the builder's own keys (its Tab, V, ...) are never taken. */
  builderActive: boolean;
  /** A panel, card or list is open (the side panel, a centre dialog, the desk card, the people list, the keys card): Esc closes it first. */
  overlayOpen: boolean;
}

export type KeyTarget = 'control' | 'game' | 'blur';

const ACTIVATES_BUTTON = new Set(['Space', 'Enter', 'NumpadEnter']);

/**
 * The rule, in order:
 *  1. Typing in a field, or the mouse locked: the game's (a locked mouse means no control is focused; Esc unlocks it first, as today).
 *  2. Esc with a control focused: if something is open, the game's Esc order closes it and puts focus back on its opener; else blur.
 *  3. Space or Enter with a control focused by the keyboard: the control's (no jump, no chat); focused by a click: the game's.
 *  4. Everything else is the game's: walking (WASD, arrows) and the letter shortcuts (M, C, G, V, B, K, P...) work with a control focused,
 *     and Tab only moves focus (it is no longer the view switch; the builder's own Tab stays the builder's).
 */
export function keyTarget(c: KeyContext): KeyTarget {
  if (c.typing || c.pointerLocked) return 'game';
  if (c.focus === 'none') return 'game';
  if (c.key === 'Escape') return c.overlayOpen ? 'game' : 'blur';
  if (ACTIVATES_BUTTON.has(c.key) && c.focusFromKeyboard) return 'control';
  return 'game';
}

/** The one key that switches between the map and first person (Tab moves focus now). */
export function viewSwitchKey(code: string): boolean {
  return code === 'KeyV';
}
