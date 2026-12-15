// "Reach me in the background": the pure rules. For one `notify` message they decide, from a per-kind policy table, the person's
// own status, whether the tab is in front, this device's settings and the notification permission, whether to show a desktop
// notice, play a chime and mark the tab. Nothing here touches the browser: src/reach.ts does the browser work.
import type { NotifyKind, ServerMsg, StatusId } from '../shared/protocol';
import type { ReachPrefs } from './reach-prefs';

export type ReachKind = NotifyKind;
export type ReachMsg = Extract<ServerMsg, { t: 'notify' }>;
/** The fields of a notify message these rules read. */
export type ReachMsgLike = Pick<ReachMsg, 'kind'> & Partial<Pick<ReachMsg, 'from' | 'text' | 'areaId' | 'deskId' | 'memberId' | 'ok' | 'reply'>>;
export type ReachPermission = 'granted' | 'default' | 'denied' | 'unsupported';

export interface ReachPolicy {
  /** A desktop notice. */
  os: boolean;
  /** The chime. */
  chime: boolean;
  /** The tab title and icon mark. */
  badge: boolean;
  /** `requireInteraction`: the desktop notice stays until dismissed. */
  sticky: boolean;
  /** How long the in-page notice lives today; after this a missed entry counts as missed whatever is on screen. */
  noticeMs: number;
}

const row = (os: boolean, chime: boolean, badge: boolean, noticeMs: number): ReachPolicy => ({ os, chime, badge, sticky: false, noticeMs });

/** The one table of what each kind of notify does while the tab is in the background. */
export const REACH_POLICY: Record<ReachKind, ReachPolicy> = {
  ring: row(true, true, true, 30_000),
  knock: row(true, true, true, 60_000),
  deskInvite: row(true, true, true, 30_000),
  wave: row(true, false, true, 8_000),
  knockResult: row(true, false, true, 4_000),
  ringResult: row(true, false, true, 4_000),
  deskReset: row(false, false, false, 12_000),
  deskRemoved: row(false, false, false, 12_000),
  awayInfo: row(false, false, false, 6_000),
  error: row(false, false, false, 4_000),
};

/** The chime is for a tab that is not in front; in front the in-page notice is enough. */
export const CHIME_ONLY_WHEN_AWAY = true;
/** At most one chime per this long (across tabs too, see reach-crosstab). */
export const CHIME_GAP_MS = 3000;
export const MAX_MISSED = 5;
const MAX_TEXT = 80;
const BASE_TITLE = 'Shyft Office';

/** What a status allows. Do Not Disturb: no desktop notice, no sound, the tab mark only. */
export function statusGate(id: StatusId): { os: boolean; chime: boolean } {
  return id === 'dnd' ? { os: false, chime: false } : { os: true, chime: true };
}

export const chimeAllowed = (now: number, lastChimeAt: number | undefined): boolean => lastChimeAt === undefined || now - lastChimeAt >= CHIME_GAP_MS;

/** Remembers when the last chime played. */
export class ChimeLimiter {
  last: number | undefined;
  tryChime(now: number): boolean {
    if (!chimeAllowed(now, this.last)) return false;
    this.last = now;
    return true;
  }
}

export interface DecideInput {
  kind: ReachKind;
  myStatus: StatusId;
  inFront: boolean;
  prefs: ReachPrefs;
  permission: ReachPermission;
  now: number;
  lastChimeAt: number | undefined;
}

export interface Decision {
  os: boolean;
  chime: boolean;
  badge: boolean;
}

export function decide(i: DecideInput): Decision {
  const policy = REACH_POLICY[i.kind];
  const gate = statusGate(i.myStatus);
  const away = !i.inFront;
  return {
    os: away && policy.os && gate.os && i.prefs.notify && i.permission === 'granted',
    chime: (away || !CHIME_ONLY_WHEN_AWAY) && policy.chime && gate.chime && i.prefs.sound && i.prefs.volume > 0 && chimeAllowed(i.now, i.lastChimeAt),
    badge: away && policy.badge,
  };
}

/** The key of this message's notice, the same keys the in-page notices use; also the desktop notice's `tag`. */
export function reachTag(msg: ReachMsgLike): string {
  switch (msg.kind) {
    case 'knock':
      return `knock:${msg.memberId ?? ''}`;
    case 'deskInvite':
      return `invite:${msg.deskId ?? ''}`;
    case 'knockResult':
      return `knockResult:${msg.areaId ?? ''}`;
    default:
      return `${msg.kind}:${msg.from ?? ''}`;
  }
}

export interface TextOpts {
  roomName?: string | undefined;
  hideNames: boolean;
  /** The display name of the player a ring answer is from (looked up by `msg.from`); the answer's own text is never a name. */
  fromName?: string | undefined;
}

const clamp = (s: string) => (s.length > MAX_TEXT ? s.slice(0, MAX_TEXT - 1) + '…' : s);

/** Who it is from. A ring answer's name comes from the sender's id (`fromName`); its text is a sentence, not a name. */
function nameOf(msg: ReachMsgLike, o: TextOpts): string | undefined {
  if (o.hideNames) return 'Someone';
  if (msg.kind === 'ringResult') return o.fromName?.trim() || undefined;
  return msg.text?.trim() || 'Someone';
}

/** The server's sentence for a ring that did not work ("Ana is in a match."), without its last full stop. */
function sentenceOf(msg: ReachMsgLike): string | undefined {
  return msg.text?.trim().replace(/\.$/, '').trim() || undefined;
}

/** What a ring answer says: the accept, or why not. With names hidden nothing of the server's sentence is used (it names people). */
function ringAnswer(msg: ReachMsgLike, o: TextOpts, name: string | undefined): string {
  if (msg.ok) return name ? `${name} is on the way` : 'They are on their way';
  if (o.hideNames) return 'Your ring was not answered';
  return sentenceOf(msg) ?? (name ? `${name} is not coming over` : 'They are not coming over');
}

/** The desktop notice text. Names only from the message; no status notes, no chat. */
export function reachText(msg: ReachMsgLike, o: TextOpts): string {
  const name = nameOf(msg, o);
  const room = o.roomName || 'the room';
  switch (msg.kind) {
    case 'ring':
      return clamp(`${name} is ringing you`);
    case 'knock':
      return clamp(`${name} is knocking at ${room}`);
    case 'deskInvite':
      return clamp(`${name} invited you to their desk`);
    case 'wave':
      return clamp(`${name} waved ${msg.reply ? 'back ' : ''}to you`);
    case 'knockResult':
      return msg.ok ? 'You were let in' : 'Your knock was declined';
    case 'ringResult':
      return clamp(ringAnswer(msg, o, name));
    default:
      return '';
  }
}

/** What a ring, knock or invite notice says once its time is up, so the system list does not look live. */
export function expiredText(msg: ReachMsgLike, o: TextOpts): string {
  const name = nameOf(msg, o);
  switch (msg.kind) {
    case 'ring':
      return clamp(`${name} rang you`);
    case 'knock':
      return clamp(`${name} knocked at ${o.roomName || 'the room'}`);
    default:
      return reachText(msg, o);
  }
}

/** The tab title: the plain base at 0, else the count and the newest text. */
export function titleFor(count: number, newestText: string, base: string = BASE_TITLE): string {
  if (count <= 0) return base;
  return `(${count > 9 ? '9+' : count}) ${newestText} · ${base}`;
}

// ------------------------------------------------------------- missed while away

export interface MissedEntry {
  /** One entry per tag; also the key of the in-page notice, when it has one. */
  tag: string;
  kind: ReachKind;
  /** The sender's player id, when the message had one. */
  from?: string | undefined;
  name: string;
  room?: string | undefined;
  ok?: boolean | undefined;
  /** For a ring that did not work: the whole sentence to show (already without names when they are hidden). */
  answer?: string | undefined;
  at: number;
}

/** A missed entry for this message. `hideNames` is applied now, so the list never keeps a name the person asked to hide. */
export function missedEntry(msg: ReachMsgLike, o: TextOpts, at: number): MissedEntry {
  const e: MissedEntry = { tag: reachTag(msg), kind: msg.kind, name: nameOf(msg, o) ?? '', at };
  if (msg.from) e.from = msg.from;
  if (msg.kind === 'knock') e.room = o.roomName || 'the room';
  if (msg.ok !== undefined) e.ok = msg.ok;
  if (msg.kind === 'ringResult' && !msg.ok) e.answer = reachText(msg, o);
  return e;
}

/** Adds an entry: one per tag (the newest replaces the older), at most MAX_MISSED, oldest dropped. */
export function addMissed(list: readonly MissedEntry[], entry: MissedEntry): MissedEntry[] {
  return [...list.filter((e) => e.tag !== entry.tag), entry].slice(-MAX_MISSED);
}

function ago(at: number, now: number): string {
  const min = Math.floor((now - at) / 60_000);
  return min < 1 ? 'just now' : `${min} min ago`;
}

function phrase(e: MissedEntry, now: number): string {
  const who = e.name || 'They';
  switch (e.kind) {
    case 'ring':
      return `${who} rang (${ago(e.at, now)})`;
    case 'wave':
      return `${who} waved`;
    case 'knock':
      return `${who} knocked at ${e.room ?? 'the room'}`;
    case 'deskInvite':
      return `${who} invited you to their desk`;
    case 'knockResult':
      return e.ok ? 'You were let in' : 'Your knock was declined';
    case 'ringResult':
      return e.ok ? `${who} accepted your ring` : (e.answer ?? `${who} is not coming over`);
    default:
      return '';
  }
}

/** "While you were away: Ana rang (3 min ago) · Ben waved", or '' for an empty list. */
export function missedLine(list: readonly MissedEntry[], now: number): string {
  const parts = list.map((e) => phrase(e, now)).filter(Boolean);
  return parts.length ? `While you were away: ${parts.join(' · ')}` : '';
}

/** The most recent ringer who is still online, for the "Ring <name> back" button. */
export function ringBackTarget(list: readonly MissedEntry[], isOnline: (id: string) => boolean): { from: string; name: string } | undefined {
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i]!;
    if (e.kind === 'ring' && e.from && isOnline(e.from)) return { from: e.from, name: e.name };
  }
  return undefined;
}

/**
 * Was this reach missed? Once its in-page notice would have run out, yes whatever is still on screen (a hidden tab holds its
 * timers back, so an expired notice can sit there with a dead button). Before that, only when the notice is already gone.
 */
export function stillMissed(entry: MissedEntry, now: number, noticeShown: (key: string) => boolean): boolean {
  if (now - entry.at >= REACH_POLICY[entry.kind].noticeMs) return true;
  return !noticeShown(entry.tag);
}
