// When the chat window goes away by itself, as a pure rule so it can be tested: the closed preview fades out a while after the last
// new line, and an open chat that nobody is using closes (src/main.ts keeps the clock and applies the answer).

/** The closed preview fades out this long (ms) after the last new line, a hover or a focus. */
export const CHAT_FADE_MS = 10_000;
/** An open chat with an empty input closes after this long (ms) without a key, a new line, a hover or a focus. */
export const CHAT_CLOSE_MS = 45_000;

export interface ChatIdleInput {
  open: boolean;
  /** Time since the last new line, key, hover or focus in the chat (ms). */
  idleMs: number;
  /** The pointer is over the chat, or (closed) the focus is inside it. */
  held: boolean;
  /** There is text in the input: it never closes, whatever the time. */
  typed: boolean;
}

/** `close`: an open chat should close now. `faded`: the closed preview should be invisible (a screen reader still hears new lines). */
export function chatIdle({ open, idleMs, held, typed }: ChatIdleInput): { close: boolean; faded: boolean } {
  if (open) return { close: !held && !typed && idleMs >= CHAT_CLOSE_MS, faded: false };
  return { close: false, faded: !held && idleMs >= CHAT_FADE_MS };
}
