/** How far this connection is from knowing who is nearby: not online, waiting for that, or known. */
export type LinkState = 'off' | 'joining' | 'on';

/** After the first links message of a connection, a line still waits this long (the place and the links need a round trip). */
export const JOINING_MS = 1000;

/**
 * `firstLinksAt` is when the first `links` message of this connection came in (the server always sends one after it has
 * accepted the place, also an empty one), or null until then. Reset it on every loss.
 */
export function linkState(input: { online: boolean; firstLinksAt: number | null; now: number }): LinkState {
  if (!input.online) return 'off';
  if (input.firstLinksAt === null || input.now - input.firstLinksAt < JOINING_MS) return 'joining';
  return 'on';
}

export const CHAT_HOLD_KEY = 'chat-hold';
export const CHAT_HOLD_TEXT = 'Still connecting. Your line is here; press Enter again in a moment.';

export type ChatEnter =
  | { kind: 'close' } // nothing typed: the box closes
  | { kind: 'hold'; notice: string } // text and focus stay, nothing is sent
  | { kind: 'send' } // goes to the server
  | { kind: 'local' }; // offline: shown to yourself only

/** What Enter does with `text` (already trimmed) in the chat box. Nothing is ever sent by itself afterwards. */
export function chatEnter(state: LinkState, text: string): ChatEnter {
  if (!text) return { kind: 'close' };
  if (state === 'joining') return { kind: 'hold', notice: CHAT_HOLD_TEXT };
  return state === 'on' ? { kind: 'send' } : { kind: 'local' };
}
