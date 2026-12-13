// Rules for setting a call up again when its setup was lost. Pure: no DOM and no WebRTC calls, so they are tested as tables.
//
// Every connection carries a random tag (`gen`). Messages say which tag they come from and, once known, which tag of the
// receiver they are for (`to`). That keeps traffic of an old connection away from a new one, and lets one side tell the
// other "I rebuilt". The tags live inside the opaque `rtc.data` the server relays untouched.

/** The call-setup payload as sent through the server. Untrusted when it arrives. */
export interface CallSignal {
  gen?: string;
  to?: string;
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

/** Waits before the watchdog acts: first look, then each retry. The last one repeats. */
export const RETRY_WAITS_MS = [6000, 12000, 24000, 24000];
/** Steps (restarts and rebuilds together) the watchdog takes for one link before it stops. */
export const MAX_REBUILDS = 4;
/** Timer rebuilds released per second by one transport, so a big room does not re-offer to everyone at once. */
export const REBUILDS_PER_SECOND = 4;
/** A peer may make us follow it this many times in this long. */
export const FOLLOWS_PER_WINDOW = 5;
export const FOLLOW_WINDOW_MS = 10000;

const TAG_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** A short random tag. Not `crypto.randomUUID`: that needs a secure context and the office may run on plain http. */
export function makeGen(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => TAG_CHARS[b % TAG_CHARS.length]).join('');
}

/** Adds my tag, and the other side's once I know it, at the top level of the payload. */
export function tagSignal(body: { description?: RTCSessionDescriptionInit | null; candidate?: RTCIceCandidateInit }, myGen: string, remoteGen?: string) {
  return remoteGen ? { ...body, gen: myGen, to: remoteGen } : { ...body, gen: myGen };
}

/** What an incoming message may hold; every field is untrusted until `acceptSignal` has looked at it. */
export interface IncomingSignal {
  gen?: unknown;
  to?: unknown;
  description?: { type?: unknown } | null;
  candidate?: unknown;
}

export interface AcceptInput {
  myGen: string;
  remoteGen: string | undefined;
  polite: boolean;
  hasRemote: boolean;
  stable: boolean;
  makingOffer: boolean;
  /** The answer to my own offer is being applied right now: the state is `have-local-offer` for a few more milliseconds. */
  answerPending: boolean;
  msg: IncomingSignal;
}

export type AcceptVerdict = 'legacy' | 'drop' | 'accept' | 'follow' | 'ignore';

function validTag(v: unknown): v is string {
  return typeof v === 'string' && v.length >= 1 && v.length <= 32;
}

/**
 * What to do with a message for this connection:
 * `legacy` it has no tag (an old tab), apply it without tag checks; `drop` it is for another connection or malformed;
 * `ignore` a colliding offer on the impolite side (the polite side's offer wins); `follow` the other side rebuilt, so rebuild mine and answer;
 * `accept` apply it.
 */
export function acceptSignal(input: AcceptInput): AcceptVerdict {
  const { myGen, remoteGen, polite, hasRemote, stable, makingOffer, answerPending, msg } = input;
  if (msg.gen === undefined) return 'legacy';
  if (!validTag(msg.gen)) return 'drop';
  if (msg.to !== undefined && (!validTag(msg.to) || msg.to !== myGen)) return 'drop';
  const type = msg.description?.type;
  if (type === 'offer') {
    // Not ready for an offer: one of mine is on its way out, or waiting for an answer that is not yet being applied.
    // An answer being applied counts as ready: the browser queues the offer behind it.
    if (!polite && (makingOffer || !(stable || answerPending))) return 'ignore';
    // A first offer is never rolled back: Chrome then answers it with new slots and the screen slots break. While the answer
    // to my own first offer is being applied the call is nearly up and the offer queues behind it: no rebuild.
    if (polite && !hasRemote && !answerPending && (!stable || makingOffer)) return 'follow';
    return remoteGen === undefined || remoteGen === msg.gen ? 'accept' : 'follow';
  }
  if (type === 'answer') return msg.to === myGen ? 'accept' : 'drop';
  if (msg.description === undefined && msg.candidate !== undefined && msg.candidate !== null) return msg.gen === remoteGen ? 'accept' : 'drop';
  return 'drop';
}

/** How many times one peer may make us rebuild: a linked peer must not make us build a connection per message. */
export class FollowLimit {
  private seen = new Map<string, number[]>();

  allow(peer: string, now: number): boolean {
    const recent = (this.seen.get(peer) ?? []).filter((t) => now - t < FOLLOW_WINDOW_MS);
    if (recent.length >= FOLLOWS_PER_WINDOW) {
      this.seen.set(peer, recent);
      return false;
    }
    recent.push(now);
    this.seen.set(peer, recent);
    return true;
  }
}

/** Timer rebuilds wait here and leave at a fixed rate, in the order they arrived. */
export class RebuildQueue {
  private waiting: string[] = [];
  private released: number[] = [];

  get size() {
    return this.waiting.length;
  }

  push(peer: string) {
    if (!this.waiting.includes(peer)) this.waiting.push(peer);
  }

  due(now: number): string[] {
    this.released = this.released.filter((t) => now - t < 1000);
    const room = Math.max(0, REBUILDS_PER_SECOND - this.released.length);
    const out = this.waiting.splice(0, room);
    for (let i = 0; i < out.length; i++) this.released.push(now);
    return out;
  }

  remove(peer: string) {
    this.waiting = this.waiting.filter((p) => p !== peer);
  }

  clear() {
    this.waiting = [];
    this.released = [];
  }
}

/** The wait before step number `attempt`, with up to 25 % jitter so linked people do not retry in step. */
export function retryDelay(attempt: number, rand: number): number {
  const wait = RETRY_WAITS_MS[Math.min(Math.max(attempt, 0), RETRY_WAITS_MS.length - 1)];
  return wait * (1 + 0.25 * rand);
}

export interface WatchdogInput {
  ice: RTCIceConnectionState;
  polite: boolean;
  /** Restarts and rebuilds so far for this link. */
  attempt: number;
  /** This connection has been up before. */
  wasConnected: boolean;
  /** `restartIce` was already tried on this connection. */
  restarted: boolean;
  hasRemote: boolean;
  /** The peer has only ever sent untagged messages: an old tab. */
  legacy: boolean;
}

export type WatchdogStep = 'ok' | 'restart' | 'rebuild' | 'wait' | 'give-up';

/** What the connect watchdog does when it fires for one connection. */
export function watchdogStep(i: WatchdogInput): WatchdogStep {
  if (i.ice === 'connected' || i.ice === 'completed') return 'ok';
  if (i.polite) return 'wait'; // the polite side follows; it never rebuilds on its own
  if (i.attempt >= MAX_REBUILDS) return 'give-up';
  // An old tab mid-call would see a fresh offer as a brand new call: only restartIce, never a rebuild.
  if (i.legacy && i.hasRemote) return 'restart';
  // A path that comes back should resume without a rebuild.
  if (i.wasConnected && !i.restarted) return 'restart';
  return 'rebuild';
}
