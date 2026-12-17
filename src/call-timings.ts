// Call timings: a pure rule for when a remote person's call tile is still connecting, plus a small per-link
// recorder of connect steps. No DOM, no WebRTC, no timers: every time is passed in by the caller (media.ts
// stamps them from its own clock). Nothing here is sent anywhere or saved.

/** How long a tile may stay without the text before "Connecting…" shows (keeps a 200 ms set-up from flashing). */
export const CONNECTING_TEXT_AFTER_MS = 400;

export interface TileCallInput {
  /** The current connection reached ICE connected (Peer.wasConnected). */
  connectedOnce: boolean;
  /** Peer.lost: the connection has been down for the lost-after limit. */
  lost: boolean;
  /** Their presence `mic` flag. */
  micOn: boolean;
  /** Their first voice arrived on this link (any connection since the link). */
  heard: boolean;
  /** This tile has been live on this link. */
  wasLive: boolean;
  /** They were lost on this link and have not been live since. */
  dropped: boolean;
  /** Start of the current connecting spell (link time, or a rebuild after live). */
  since: number;
  now: number;
}

export interface TileCallState {
  connecting: boolean;
  showText: boolean;
  /** When the text will start to show (the caller arms one timer for it), or null. */
  textAt: number | null;
}

export function callTileState(i: TileCallInput): TileCallState {
  const connecting = i.lost || !i.connectedOnce || (!i.wasLive && i.micOn && !i.heard);
  const showText = connecting && (i.lost || i.dropped || i.now - i.since >= CONNECTING_TEXT_AFTER_MS);
  const textAt = connecting && !showText ? i.since + CONNECTING_TEXT_AFTER_MS : null;
  return { connecting, showText, textAt };
}

export type RouteKind = 'direct' | 'relayed' | 'unknown';
export type TimingStep = 'path' | 'up' | 'sound' | 'picture';

/** One link's connect steps. Step fields are times on the caller's clock; they are shown relative to `linkedAt`. */
export interface LinkTiming {
  id: string;
  linkedAt: number;
  /** First ICE connected. */
  path?: number;
  /** First connectionState connected (DTLS done). */
  up?: number;
  /** First voice (remote voice-slot track unmuted). */
  sound?: number;
  /** First picture (remote camera-slot track unmuted). */
  picture?: number;
  /** First time the tile was live (callTileState said not connecting). */
  live?: number;
  /** The link ended (unlink). */
  ended?: number;
  route: RouteKind | null;
  rebuilds: number;
  wasLive: boolean;
  dropped: boolean;
  since: number;
  /** The record has already been handed out as due for its one console line. */
  reported: boolean;
}

const KEEP_RECORDS = 50;

export class CallTimings {
  private records: LinkTiming[] = []; // insertion order: oldest first
  private active = new Map<string, LinkTiming>();
  private micMs: number | null = null;

  /** A new link. A second link call for a person who is still linked keeps the first record. */
  link(id: string, now: number): void {
    if (this.active.has(id)) return;
    const r: LinkTiming = {
      id,
      linkedAt: now,
      route: null,
      rebuilds: 0,
      wasLive: false,
      dropped: false,
      since: now,
      reported: false,
    };
    this.records.push(r);
    this.active.set(id, r);
    // Bound memory: forget the oldest ended records only.
    while (this.records.length > KEEP_RECORDS) {
      const at = this.records.findIndex((x) => x.ended !== undefined);
      if (at < 0) break;
      this.records.splice(at, 1);
    }
  }

  /** The link ended. Returns the record when it has not been reported yet (its one console line is due). */
  unlink(id: string, now: number): LinkTiming | null {
    const r = this.active.get(id);
    if (!r) return null;
    r.ended = now;
    this.active.delete(id);
    return this.takeDueOf(r);
  }

  /** First value wins. Returns the record when this step made it due (live and picture both set). */
  step(id: string, step: TimingStep, now: number): LinkTiming | null {
    const r = this.active.get(id);
    if (!r) return null;
    if (r[step] === undefined) r[step] = now;
    return this.takeDueOf(r);
  }

  /** The connection was rebuilt. The record keeps its link time; a live, not-dropped call restarts the 400 ms clock. */
  rebuilt(id: string, now: number): void {
    const r = this.active.get(id);
    if (!r) return;
    r.rebuilds++;
    if (r.wasLive && !r.dropped) r.since = now;
  }

  route(id: string, kind: RouteKind): void {
    const r = this.active.get(id);
    if (r) r.route = kind;
  }

  /**
   * The tile's call state. Latches `live`/`wasLive`/`dropped` on the record. A person with no record gets the
   * quiet answer (no text), as a conversation member with no link shows today.
   * After this a record can become due (live and picture both set): call `takeDue` to get it.
   */
  tile(id: string, peer: { connectedOnce: boolean; lost: boolean }, micOn: boolean, now: number): TileCallState {
    const r = this.active.get(id);
    if (!r) return { connecting: false, showText: false, textAt: null };
    const state = callTileState({
      connectedOnce: peer.connectedOnce,
      lost: peer.lost,
      micOn,
      heard: r.sound !== undefined,
      wasLive: r.wasLive,
      dropped: r.dropped,
      since: r.since,
      now,
    });
    if (peer.lost) r.dropped = true;
    if (!state.connecting) {
      r.wasLive = true;
      r.dropped = false;
      if (r.live === undefined) r.live = now;
    }
    return state;
  }

  /** The record of a person if it just became due (live and picture both set) and was not reported yet. */
  takeDue(id: string): LinkTiming | null {
    const r = this.active.get(id);
    return r ? this.takeDueOf(r) : null;
  }

  /** Whether this link still waits for its first voice: an active record with no voice step that has not been live yet. */
  awaitsVoice(id: string): boolean {
    const r = this.active.get(id);
    return r !== undefined && r.sound === undefined && !r.wasLive;
  }

  /** Whether the active link's tile has been live (read-only). */
  hasLive(id: string): boolean {
    return this.active.get(id)?.live !== undefined;
  }

  /** Microphone ready time: asked → getUserMedia resolved. */
  mic(askedAt: number, readyAt: number): void {
    this.micMs = readyAt - askedAt;
  }

  micReadyMs(): number | null {
    return this.micMs;
  }

  /** Current and ended links, newest first, at most 10 (copies). */
  list(): LinkTiming[] {
    return this.records
      .slice(-10)
      .reverse()
      .map((r) => ({ ...r }));
  }

  clear(): void {
    this.records = [];
    this.active.clear();
    this.micMs = null;
  }

  private takeDueOf(r: LinkTiming): LinkTiming | null {
    if (r.reported) return null;
    const due = r.ended !== undefined || (r.live !== undefined && r.picture !== undefined);
    if (!due) return null;
    r.reported = true;
    return { ...r };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Route kind from getStats()

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

/**
 * Whether the selected candidate pair is direct or relayed. `stats` is the reports of one `RTCStatsReport`
 * (pass `report.values()`). Chromium names the pair on the transport report (`selectedCandidatePairId`);
 * Firefox marks the pair itself (`selected`, or `nominated` + state `succeeded`). Anything else is `unknown`.
 */
export function routeKind(stats: Iterable<Record<string, unknown>>): RouteKind {
  const byId = new Map<string, Record<string, unknown>>();
  const all: Record<string, unknown>[] = [];
  for (const r of stats) {
    all.push(r);
    const id = str(r.id);
    if (id !== undefined) byId.set(id, r);
  }

  let pair: Record<string, unknown> | undefined;
  for (const r of all) {
    if (r.type !== 'transport') continue;
    const pid = str(r.selectedCandidatePairId);
    const p = pid === undefined ? undefined : byId.get(pid);
    if (p) {
      pair = p;
      break;
    }
  }
  if (!pair) {
    const pairs = all.filter((r) => r.type === 'candidate-pair');
    pair =
      pairs.find((p) => p.selected === true) ??
      pairs.find((p) => p.nominated === true && p.state === 'succeeded');
  }
  if (!pair) return 'unknown';

  const lid = str(pair.localCandidateId);
  const rid = str(pair.remoteCandidateId);
  const local = lid === undefined ? undefined : str(byId.get(lid)?.candidateType);
  const remote = rid === undefined ? undefined : str(byId.get(rid)?.candidateType);
  if (local === 'relay' || remote === 'relay') return 'relayed';
  const direct = (t: string | undefined): boolean => t === 'host' || t === 'srflx' || t === 'prflx';
  return direct(local) && direct(remote) ? 'direct' : 'unknown';
}

/**
 * Bytes received on one receiver, from its `getStats()` reports (pass `report.values()`): the largest finite,
 * non-negative `bytesReceived` among the `inbound-rtp` reports, or 0 when there is none.
 */
export function voiceBytes(stats: Iterable<Record<string, unknown>>): number {
  let most = 0;
  for (const r of stats) {
    if (r.type !== 'inbound-rtp') continue;
    const n = r.bytesReceived;
    if (typeof n === 'number' && Number.isFinite(n) && n > most) most = n;
  }
  return most;
}

// ---------------------------------------------------------------------------------------------------------------
// Text for the ?calldebug readout and console line

function after(t: LinkTiming, at: number | undefined): string {
  return at === undefined ? '–' : `${Math.round(at - t.linkedAt)} ms`;
}

export function formatLink(t: LinkTiming, name: string): string {
  const parts = [
    `path ${after(t, t.path)}`,
    `up ${after(t, t.up)}`,
    `voice ${after(t, t.sound)}`,
    `picture ${after(t, t.picture)}`,
    `live ${after(t, t.live)}`,
    `route ${t.route ?? '–'}`,
    `rebuilds ${t.rebuilds}`,
  ];
  return `${name}: ${parts.join(', ')}${t.ended !== undefined ? ' (ended)' : ''}`;
}

/** What the browser granted for the microphone (`track.getSettings()`): one line for the console. */
export function formatMicGrant(granted: { echoCancellation?: unknown; noiseSuppression?: unknown; autoGainControl?: unknown }): string {
  const say = (v: unknown) => (v === true ? 'on' : v === false ? 'off' : typeof v === 'string' ? v : 'not reported');
  const parts = (['echoCancellation', 'noiseSuppression', 'autoGainControl'] as const).map((k) => `${k} ${say(granted[k])}`);
  return `Microphone granted: ${parts.join(', ')}`;
}

export function formatAll(
  list: readonly LinkTiming[],
  micMs: number | null,
  nameOf: (id: string) => string,
  at: Date,
): string {
  const lines = [
    `Call timings, ${at.toISOString()} (ms after the link)`,
    `Microphone ready: ${micMs === null ? '–' : `${Math.round(micMs)} ms`}`,
  ];
  if (list.length === 0) lines.push('No calls yet');
  for (const t of list) lines.push(formatLink(t, nameOf(t.id)));
  return lines.join('\n');
}
