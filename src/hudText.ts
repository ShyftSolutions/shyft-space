// Small pure helpers for the words and choices of the new overlay (ui-redesign): the place chip's text, the chat badge, the keys card's
// first-time rule and which hint shows on the hint line. No DOM here: src/office-ui.ts, src/main.ts and the chat code call these and write
// the answers to the page only when they change.
import type { PlayerStatus } from '../shared/protocol';
import { statusIcon, statusId, statusLabel } from '../shared/status';

/** What the chip says when you stand in no named place: the open floor of the office. */
export const OPEN_FLOOR_NAME = 'Open Office';

export interface PlaceChipInput {
  /** The area or room you are in (its name), or null on the open floor. */
  place: string | null | undefined;
  /** The room is a private one (restricted, or a closed meeting room): the chip shows a lock and "Private" in both views. */
  isPrivate: boolean;
  /** The other people in the office (not you). */
  others: number;
  /** The people in your conversation, you included; under 2 means you are not in one. */
  talking: number;
  /** For a private room: how many are in it now, when the office snapshot says (today's "<name> · <n> here"). Left out when unknown. */
  occupants?: number;
}
export interface PlaceChipText {
  /** The place's name (an ellipsis cuts a long one in the style sheet; the whole name is in `label`). */
  name: string;
  /** "Just you", "4 in the office" or "3 talking". */
  count: string;
  /** "Private" next to a lock icon, or "" for a room that is not private. */
  privateMark: string;
  /** "3 here" for a private room whose head count is known (kept from the old private-room label), else "". */
  here: string;
  /** The chip button's name for screen readers: place, "Private" when it is, and the count. */
  label: string;
}

const whole = (n: number) => Math.max(0, Math.floor(Number.isFinite(n) ? n : 0));

/** The words on the place chip (top left) for where you are and who is here. */
export function placeChipText(i: PlaceChipInput): PlaceChipText {
  const name = i.place?.trim() || OPEN_FLOOR_NAME;
  const others = whole(i.others), talking = whole(i.talking);
  const count = talking >= 2 ? `${talking} talking` : others === 0 ? 'Just you' : `${others + 1} in the office`;
  const privateMark = i.isPrivate ? 'Private' : '';
  const here = i.isPrivate && i.occupants !== undefined && Number.isFinite(i.occupants) ? `${whole(i.occupants)} here` : '';
  return { name, count, privateMark, here, label: [name, privateMark, here, count].filter(Boolean).join(', ') };
}

/** What kind of chat line arrived: someone else's, your own, or the app's own (welcome, "X joined/left", the blocked-camera help). */
export type ChatLineKind = 'person' | 'own' | 'system';

/**
 * How much a new chat line adds to the unread badge on the Chat button. Only other people's lines count, and only while the chat is closed:
 * your own lines, system lines and anything that arrives while the chat is open (you are looking at it) add nothing.
 */
export function chatBadgeDelta(kind: ChatLineKind, chatOpen: boolean): 0 | 1 {
  return kind === 'person' && !chatOpen ? 1 : 0;
}

/** The key under which this browser remembers it has seen the keys card (via src/storage.ts), and the value written. */
export const KEYS_SEEN_KEY = 'keysSeen';
export const KEYS_SEEN_VALUE = '1';

/**
 * Whether the keys card opens by itself: once per browser. `stored` is what src/storage.ts read for KEYS_SEEN_KEY: null (never seen, or storage is
 * blocked, in which case it shows on each load until closed) or the value an earlier visit wrote.
 */
export function keysCardFirstTime(stored: string | null): boolean {
  return stored !== KEYS_SEEN_VALUE;
}

/** The three things that can stand on the hint line (one line over the middle of the bar). */
export type HintId = 'deskHint' | 'deskCue' | 'lockHint';

/**
 * The order they win in (one flip: reorder this list). The desk hint ("Press F ...", you face a desk) is the most specific, then the cue for your
 * own desk (Customize desk), and the generic "Click to look around" gives way to both.
 */
export const HINT_ORDER: readonly HintId[] = ['deskHint', 'deskCue', 'lockHint'];

/** The one hint to show now, from which of them want to show; null when none does. */
export function hintPriority(wanted: Readonly<Record<HintId, boolean>>): HintId | null {
  return HINT_ORDER.find((id) => wanted[id]) ?? null;
}

/**
 * The Status button's name in the bar (its tip and its aria-label): "<Name> · <Status> · change status". A status with a limit shows the minutes
 * left (except "Out for the day", which runs to the morning); a missing name is left out.
 */
export function statusButtonLabel(name: string, s: PlayerStatus, now = Date.now()): string {
  let what = statusId(s) === 'available' ? statusLabel(s) : `${statusIcon(s)} ${statusLabel(s)}`.trim();
  if (s.until !== undefined && s.preset !== 'out') what += ` · ${Math.max(1, Math.ceil((s.until - now) / 60_000))}m`;
  return [name.trim(), what, 'change status'].filter(Boolean).join(' · ');
}
