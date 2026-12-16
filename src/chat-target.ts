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

// ---- Who a line goes to ----
// A line typed to the people nearby is sent to them or not at all: when they have walked off before Enter it waits in the
// box. Only the person can turn it into a line for the whole office, with the switch.

export type ChatTo = 'nearby' | 'office';
/** The conversation you are in: on the open floor, in a private one (a room, a desk), or none. */
export type ChatPlace = 'open' | 'private' | null;

/** What the page remembers about the line in the chat box. */
export interface Draft {
  /** Typed to the people nearby: some of it was typed in an open-floor conversation with the switch on Nearby. */
  nearby: boolean;
  /** Office was picked for this one line, while nobody was near. */
  office: boolean;
}
export const NO_DRAFT: Draft = { nearby: false, office: false };
const FOR_NEARBY: Draft = { nearby: true, office: false };

export const NOBODY_NEAR_TEXT = 'Nobody is near enough to hear that. Pick Office to tell everyone.';
/** The server's answer to a line for the people nearby from someone alone on the open floor (server/app.ts). */
export const NEARBY_REFUSED = 'No one is nearby to hear that.';

interface ChatSetting {
  draft: Draft;
  conversation: ChatPlace;
  /** What the switch says in a conversation; it stays from one to the next. */
  chatTo: ChatTo;
}

/** The line's own audience when it has one, otherwise the switch's. */
const scopeOf = (draft: Draft, chatTo: ChatTo): ChatTo => (draft.nearby ? (draft.office ? 'office' : 'nearby') : chatTo);

/** The draft after any input; `text` is all that is in the box now. */
export function draftTyped(draft: Draft, now: { text: string; conversation: ChatPlace; chatTo: ChatTo }): Draft {
  if (!now.text.trim()) return NO_DRAFT;
  return now.conversation === 'open' && scopeOf(draft, now.chatTo) === 'nearby' ? FOR_NEARBY : draft;
}

/** A conversation starts on what the switch said before: an Office picked while nobody was near does not reach into it. */
export function conversationStarted(draft: Draft): Draft {
  return draft.office ? { ...draft, office: false } : draft;
}

/** The switch: in an open-floor conversation, and while a line for the people nearby waits with no conversation. */
export function switchView({ draft, conversation, chatTo }: ChatSetting): { shown: boolean; scope: ChatTo } {
  return { shown: conversation === 'open' || (conversation === null && draft.nearby), scope: scopeOf(draft, chatTo) };
}

/** The switch was pressed. In a conversation the choice stays; for a waiting line it counts for that line only. */
export function switchPressed({ draft, conversation, chatTo, text }: ChatSetting & { text: string }): { draft: Draft; chatTo: ChatTo } {
  const next: ChatTo = scopeOf(draft, chatTo) === 'nearby' ? 'office' : 'nearby';
  if (conversation === null && draft.nearby) return { draft: { nearby: true, office: next === 'office' }, chatTo };
  return { draft: next === 'nearby' && text.trim() ? FOR_NEARBY : NO_DRAFT, chatTo: next };
}

/**
 * Where a line goes on Enter once the page knows who is nearby (`chatEnter` said send). `openFloor`: you stand in no
 * private area and at no desk. Anywhere else the server keeps the line in the room or at the desk.
 */
export function chatTarget({ draft, conversation, chatTo, openFloor }: ChatSetting & { openFloor: boolean }): { kind: 'send'; to: ChatTo } | { kind: 'hold'; notice: string } {
  if (!draft.nearby) return { kind: 'send', to: conversation ? chatTo : 'office' };
  if (draft.office) return { kind: 'send', to: 'office' };
  return conversation === null && openFloor ? { kind: 'hold', notice: NOBODY_NEAR_TEXT } : { kind: 'send', to: 'nearby' };
}

/** Lines sent to the people nearby that the server has not answered yet, oldest first: a refusal does not say which line it means. */
export class SentNearby {
  private lines: string[] = [];

  add(text: string): void {
    this.lines.push(text);
  }

  /** Our own line came back from the server: it was passed on, and what was sent before it is settled too. */
  heard(text: string): void {
    const i = this.lines.indexOf(text);
    if (i >= 0) this.lines.splice(0, i + 1);
  }

  /** The server refused a line: the oldest one without an answer. */
  refused(): string | undefined {
    return this.lines.shift();
  }

  clear(): void {
    this.lines = [];
  }
}
