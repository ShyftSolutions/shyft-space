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
  /** Whether the small faces and the office count show. False only in a private room whose head count is known: the lock part ("Private · 3 here") takes their place so the name keeps its room. The label always holds the count. */
  showOffice: boolean;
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
  return { name, count, privateMark, here, showOffice: !here, label: [name, privateMark, here, count].filter(Boolean).join(', ') };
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

/** Why the microphone or camera could not start, in a few words for the button's name (`error` is the getUserMedia error name). */
export function deviceBlockedReason(error?: string): string {
  if (error === 'NotAllowedError') return 'blocked in your browser settings';
  if (error === 'NotFoundError') return 'none found';
  if (error === 'insecure' || error === 'TypeError') return 'needs a secure connection';
  return 'could not start';
}

/** The microphone or camera button's name: the device, and the reason it cannot start when it cannot. */
export function deviceButtonLabel(kind: 'mic' | 'cam', reason: string | null): string {
  const name = kind === 'mic' ? 'Microphone' : 'Camera';
  return reason ? `${name}: ${reason}` : name;
}

/** The number on the Chat button's badge: nothing for 0, the count up to 99, then "99+". */
export function chatBadgeText(unread: number): string {
  const n = whole(unread);
  return n === 0 ? '' : n > 99 ? '99+' : String(n);
}

/** The Chat button's name (its tip and aria-label): "Chat", or "Chat, 3 unread". */
export function chatButtonLabel(unread: number): string {
  const n = whole(unread);
  return n === 0 ? 'Chat' : `Chat, ${n} unread`;
}

/**
 * Whether the "your browser blocks the camera or microphone" help also shows as a notice. `addedToChat` is whether the help went into the chat as
 * a new line (postDeviceHelp does not add it again when it is already the last line). With the chat closed only its last two lines show, so the
 * help is a notice too; with it open the new line is seen, and a notice stands in only when the line was not added.
 */
export function deviceHelpNeedsNotice(addedToChat: boolean, chatOpen: boolean): boolean {
  return !addedToChat || !chatOpen;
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

/**
 * What the automatic first show does. The card is a side panel now, so showing it goes through the panel manager: in build mode
 * (which holds the side slot) it would pop a refusal note nobody asked for, so it is skipped and the flag is not written: it shows
 * on the next load outside build mode.
 */
export function keysCardFirstShow(stored: string | null, building: boolean): 'show' | 'skip' | 'seen' {
  if (!keysCardFirstTime(stored)) return 'seen';
  return building ? 'skip' : 'show';
}

/** One line of the keys card: the key or keys, and what they do. */
export interface KeyRow {
  keys: string[];
  what: string;
}

/**
 * The keys card's rows for the view you are in (`view` is the ViewMode: '2d' = the map) and, in an arena match, the match's own list. Tab is
 * listed as moving between the buttons (it no longer switches the view; V does).
 */
export function keysCardRows(view: '2d' | '3d', inMatch: boolean, reservations = true): KeyRow[] {
  const tail: KeyRow[] = [
    { keys: ['Enter'], what: 'Chat' },
    { keys: ['Tab'], what: 'Move between the buttons' },
    { keys: ['Esc'], what: 'Close what is open' },
  ];
  if (inMatch) {
    return [
      { keys: ['WASD'], what: 'Move' },
      { keys: ['Mouse'], what: 'Look' },
      { keys: ['Click'], what: 'Fire' },
      { keys: ['Shift'], what: 'Run' },
      { keys: ['B'], what: 'Shop (buy phase)' },
      { keys: ['K'], what: 'Hold for the scoreboard' },
      { keys: ['V'], what: 'Overview' },
      ...tail,
      { keys: ['Leave match'], what: 'The red button in the bar leaves' },
    ];
  }
  return [
    { keys: ['WASD', 'Arrows'], what: 'Move' },
    ...(view === '3d' ? [{ keys: ['Mouse'], what: 'Look around' }, { keys: ['←', '→'], what: 'Turn' }] : []),
    { keys: ['Shift'], what: 'Go-cart: get in, or put it away' },
    { keys: ['Space'], what: 'Jump' },
    { keys: ['V'], what: view === '2d' ? 'First person' : 'Map' },
    ...(view === '2d' ? [{ keys: ['+', '-'], what: 'Zoom' }] : []),
    { keys: ['M'], what: 'Microphone' },
    { keys: ['C'], what: 'Camera' },
    { keys: ['G'], what: 'Go to your desk' },
    ...(view === '3d' ? [{ keys: ['F'], what: 'Desk menu' }] : [{ keys: ['Click'], what: 'A desk' }]),
    { keys: ['X'], what: 'Pet or plant' },
    { keys: ['P'], what: 'Pointing board (in a Pointing room)' },
    ...(reservations ? [{ keys: ['R'], what: 'Reservations (book a test box)' }] : []),
    ...tail,
  ];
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

// ---- The Share screen button ------------------------------------------------------------------------------------------------

/** The tip of the greyed Share button when three screens are already up where you are. */
export const MAX_SHARES_NOTE = 'Sharing is full here (3 people are sharing)';

export interface ShareUnavailableInput {
  /** The page is on https (or localhost): capturing a screen needs it. */
  secure: boolean;
  /** The browser can capture a screen at all. */
  canCapture: boolean;
  /** You are in a conversation. */
  inConversation: boolean;
  /** The call panel shows for you without one: your own desk view or a meeting room's view (panelPlan, shared/desk-presence.ts). */
  atDeskOrRoom: boolean;
  /** The screens already shared in your conversation. */
  shares: number;
  /** You are playing in an arena match. */
  inMatch: boolean;
  /** Your status keeps devices off: Do Not Disturb, or one of the away ones. Null when it does not. */
  statusOff: 'dnd' | 'away' | null;
}

/**
 * Why the Share screen button is greyed (its tip), or null when it can start a share. Alone on the open floor there is nothing to share
 * with; alone at your desk or in a meeting room the call panel shows, the server accepts the share and the others see it when they arrive.
 * A match wins over every other reason; then https, the browser, and a status that keeps devices off.
 */
export function shareUnavailable(i: ShareUnavailableInput): string | null {
  if (i.inMatch) return 'Not during a match';
  if (!i.secure) return 'Screen sharing needs a secure (https) address';
  if (!i.canCapture) return "Your browser can't share screens";
  if (i.statusOff === 'dnd') return 'Screen sharing is off in Do Not Disturb';
  if (i.statusOff === 'away') return "Screen sharing is off while you're away";
  if (!i.inConversation && !i.atDeskOrRoom) return 'Walk up to someone to share';
  if (i.shares >= 3) return MAX_SHARES_NOTE;
  return null;
}

/** The first `n` items of any iterable, each mapped, without making a list of all of them (the faces on the place chip, drawn every frame). */
export function firstFew<T, U>(items: Iterable<T>, n: number, map: (item: T) => U): U[] {
  const out: U[] = [];
  if (n <= 0) return out;
  for (const item of items) {
    out.push(map(item));
    if (out.length >= n) break;
  }
  return out;
}
