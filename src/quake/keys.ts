// The key that takes you back to the office from the game, and how it is named on screen. Pure, so it can be tested.

/** Ctrl+Backspace, with nothing else held (the same physical key on a Mac, where it is called Delete). Esc belongs to the game. */
export function isBackKey(e: { code: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }): boolean {
  return e.code === 'Backspace' && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey;
}

/** The key's name on the strip: a Mac's key is labelled Delete. */
export function backKeyLabel(mac: boolean): string {
  return mac ? 'Ctrl+Delete' : 'Ctrl+Backspace';
}

/** Whether this is an Apple computer (for the key's name only; the key itself is the same). */
export function isMacPlatform(platform: string): boolean {
  return /^(Mac|iPhone|iPad|iPod)/.test(platform);
}

/**
 * Whether the office's own window-level keys (walking, jumping, view, chat, Ctrl+U) must stay quiet. They do while the game is
 * open (as for the studio), so a key meant for the game never moves anyone in the office.
 */
export function officeKeysQuiet(state: { quakeOpen: boolean; studioOpen: boolean }): boolean {
  return state.quakeOpen || state.studioOpen;
}
