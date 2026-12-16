/**
 * A fake RTCPeerConnection, a lossy relay and a pair (or star) of real `MeshTransport`s on top of them, so a call that
 * loses its setup is a unit test and not a field report. It runs on vitest's fake timers; no network, no browser.
 *
 * The rules it models, and nothing else:
 * - Signalling state: stable, have-local-offer, have-remote-offer, closed. An offer that meets our own pending offer rolls
 *   ours back at once (an implicit rollback); when we had no remote description yet that is counted as a "first-offer
 *   rollback" (`stats.firstOfferRollbacks`), because Chrome then breaks the screen slots. An answer in `stable` rejects.
 * - Descriptions are `fake:<pcId>:<creds>`. `restartIce()` makes the next offer carry new creds; answering an offer with new
 *   creds makes new creds on our side too.
 * - `onnegotiationneeded` fires on a later task while stable: after the first transceivers, after `restartIce()`, after a
 *   rollback, and after answering a remote offer while our own slots were never negotiated (as in the polite side today).
 * - Two candidates follow each description (a few ms later), tagged with the creds. A candidate for other creds, or
 *   without a remote description, is rejected.
 * - ICE: a pair is `connected` when both are negotiated (stable, or waiting for an answer to an offer with the same
 *   credentials, as Chrome connects while a renegotiation offer is pending), each holds the other's current creds, at least one candidate of the
 *   current creds arrived in either direction and `net.up`. `net.cut()` moves connected pcs to `disconnected`, then
 *   `failed` after 10 s; `net.restore()` lets pairs whose creds still match reconnect with no signalling.
 * - An answer from a connection that no longer exists is applied like any other, and counted (`stats.staleAnswers`): the
 *   fake heals most stale traffic by itself (its renegotiation after an answer repairs a wrong remote description), so
 *   the count is what pins "an old connection's answer must not reach a new one".
 * - `setConfiguration(c)` throws `InvalidStateError` once closed, else stores `c` and fires nothing by itself (no
 *   `negotiationneeded`, no state change), as measured in Chrome 156. When the ICE servers changed after a first local
 *   description, the next offer carries new creds, as if `restartIce()` had been called (`restartRequested`, not counted in
 *   `stats.restartIce`). `gatherings` records the servers in force each time a description starts gathering for creds not
 *   gathered before: a gathering already begun keeps the login it began with.
 * - Each pc runs setLocalDescription, setRemoteDescription and addIceCandidate one at a time in call order, as the browser's
 *   operations chain does: a call made after one was refused runs behind whatever was already queued. `calls` lists them in the
 *   order they were made. `onnegotiationneeded` waits until the chain is empty. `FakePc.hold` makes one take longer, or for ever.
 * - Slots have a `mid` once an offer named them (ours get the numbers after the ones in use). A rolled back offer takes the
 *   mids it gave away again.
 * - With `FakePc.text` set (`realText`), a real browser's description follows the fake line, with as many sections as the call
 *   has slots, so code that edits a description has something to edit. `FakePc.refuse` makes a browser say no to a description
 *   once it gets to it: the call fails and the state stays what it was.
 * - The relay JSON round-trips each message (as the WebSocket does), delivers in order after a delay and can drop any.
 *
 * - Media mode (`installFakeRtc({ media: true })`, off by default): remote tracks start muted, as in a browser, the voice slot
 *   arrives too, and once a pc is `connected` (plus `FakePc.mediaDelayMs`) each still-muted remote voice or camera track unmutes
 *   when the other side's sender at that slot holds a track (a sender with no track sends no packets). Web Audio, `Audio` and
 *   `getUserMedia` (delay `FakePc.deviceDelayMs`) are stubbed so a microphone can be turned on. `connectionState` follows the
 *   ICE state in every mode.
 *
 * What it cannot show: Chrome's slot matching (`slotOf`), real ICE, SDP. Quickstart scenarios 2 to 5 (a share that the other
 * side sees) cover those in a real browser.
 */
import { vi } from 'vitest';
import type { Link } from '../../../shared/protocol';
import { MeshTransport } from '../../../src/media';
import { eightAnswerFromA, eightOfferFromB, fourAnswerFromB, fourOfferFromA } from './voice-sdp';

export interface Desc {
  type: 'offer' | 'answer';
  sdp: string;
}

export interface RtcStats {
  created: number;
  firstOfferRollbacks: number;
  restartIce: number;
  /** Answers applied that came from a connection that no longer exists: what stale traffic from before a flap looks like. */
  staleAnswers: number;
}

function parseSdp(sdp: string): { pc: number; creds: number } {
  const m = /^fake:(\d+):(\d+)(?:\r\n|$)/.exec(sdp);
  if (!m) throw new Error(`bad fake sdp ${sdp}`);
  return { pc: Number(m[1]), creds: Number(m[2]) };
}

/** What Chromium writes for this kind of description with this many sections; for `FakePc.text`. */
export function realText(type: Desc['type'], sections: number): string {
  if (sections <= 4) return type === 'offer' ? fourOfferFromA : fourAnswerFromB;
  return type === 'offer' ? eightOfferFromB : eightAnswerFromA;
}

function invalidState(msg: string): Error {
  const e = new Error(msg);
  e.name = 'InvalidStateError';
  return e;
}

class FakeTrack {
  readyState = 'live';
  onmute: (() => void) | null = null;
  onunmute: (() => void) | null = null;
  onended: (() => void) | null = null;
  constructor(
    readonly kind: 'audio' | 'video',
    public muted = false,
  ) {}
  stop() {
    this.readyState = 'ended';
  }
}

class FakeSender {
  track: FakeTrack | null = null;
  /** Told when a track is put on this sender (media mode: a pair that is already up starts to carry it). */
  constructor(private readonly onTrack?: () => void) {}
  replaceTrack(t: FakeTrack | null) {
    this.track = t;
    if (t) this.onTrack?.();
    return Promise.resolve();
  }
  getParameters() {
    return {};
  }
  setParameters() {
    return Promise.resolve();
  }
}

class FakeTransceiver {
  readonly sender: FakeSender;
  mid: string | null = null;
  /** The receiver's stats (media mode, where a pc gives its voice slot one); other slots have none. */
  receiver: { getStats: () => Promise<Map<string, Record<string, unknown>>> } | undefined;
  constructor(
    readonly kind: 'audio' | 'video',
    onTrack?: () => void,
  ) {
    this.sender = new FakeSender(onTrack);
  }
  setCodecPreferences() {}
}

class FakeMediaStream {
  private tracks: FakeTrack[];
  constructor(tracks: FakeTrack[] = []) {
    this.tracks = [...tracks];
  }
  addTrack(t: FakeTrack) {
    if (!this.tracks.includes(t)) this.tracks.push(t);
  }
  getTracks() {
    return [...this.tracks];
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === 'video');
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === 'audio');
  }
}

/** The network under every pair of fake connections. */
export class FakeNet {
  up = true;
  pcs: FakePc[] = [];
  private kickTimer: ReturnType<typeof setTimeout> | undefined;

  /** Look at every connection soon, once, after whatever just happened settles. */
  kick() {
    if (this.kickTimer !== undefined) return;
    this.kickTimer = setTimeout(() => {
      this.kickTimer = undefined;
      this.evaluate();
    }, 30);
  }

  cut() {
    this.up = false;
    for (const pc of this.pcs) {
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') pc.setIce('disconnected');
    }
    setTimeout(() => {
      for (const pc of this.pcs) if (!this.up && pc.iceConnectionState === 'disconnected') pc.setIce('failed');
    }, 10000);
  }

  restore() {
    this.up = true;
    this.kick();
  }

  byId(id: number): FakePc | undefined {
    return this.pcs.find((p) => p.id === id);
  }

  private evaluate() {
    for (const pc of this.pcs) {
      if (pc.closed) continue;
      if (pc.iceConnectionState === 'new' && pc.remoteDescription) pc.setIce('checking');
      const s = pc.iceConnectionState;
      if ((s === 'checking' || s === 'disconnected' || s === 'failed') && this.up && this.pairIsUp(pc)) pc.setIce('connected');
    }
  }

  /** Media can flow once a description was answered; an offer of the same credentials still waiting does not stop it. */
  private negotiated(pc: FakePc): boolean {
    return !!pc.remoteDescription && !!pc.localDescription && (pc.signalingState === 'stable' || pc.signalingState === 'have-local-offer');
  }

  private pairIsUp(pc: FakePc): boolean {
    if (!pc.remoteDescription || !this.negotiated(pc)) return false;
    const remote = parseSdp(pc.remoteDescription.sdp);
    const other = this.byId(remote.pc);
    if (!other || other.closed || !other.remoteDescription || !this.negotiated(other)) return false;
    const back = parseSdp(other.remoteDescription.sdp);
    if (remote.creds !== other.creds || back.pc !== pc.id || back.creds !== pc.creds) return false;
    return pc.received.has(`${other.id}:${other.creds}`) || other.received.has(`${pc.id}:${pc.creds}`);
  }
}

export type PcOp = 'local' | 'remote' | 'candidate';

export interface PcCall {
  op: PcOp;
  /** What `setRemoteDescription` was given. */
  desc?: Desc;
  /** Unset while it waits or runs. */
  result?: 'ok' | 'failed';
}

export class FakePc {
  static net = new FakeNet();
  /** A call waits for this promise (if any) when its turn comes; one that never settles is a call the browser never finishes. */
  static hold: ((pc: FakePc, call: PcCall) => Promise<void> | undefined) | null = null;
  /** The text that follows the fake line of every description made, if any. */
  static text: ((type: Desc['type'], sections: number) => string) | null = null;
  /** Remote descriptions the browser says no to. */
  static refuse: ((d: Desc, pc: FakePc) => boolean) | null = null;
  /** Media mode (see `installFakeRtc`). */
  static media = false;
  /** Media mode: how long after a connection is `connected` its muted remote tracks unmute. */
  static mediaDelayMs = 0;
  /** Media mode: how long `getUserMedia` takes. */
  static deviceDelayMs = 0;
  /**
   * Media mode, opt-in: the remote voice track never fires `unmute` (some browsers do not), while the voice slot's receiver
   * reports 0 received bytes until the moment the track would have unmuted and more after it.
   */
  static voiceNeverUnmutes = false;
  /** Media mode: how long a voice receiver's `getStats` takes to answer. */
  static voiceStatsDelayMs = 0;
  /** Media mode: how many voice receiver `getStats` reads were started, over all connections. */
  static voiceStatsReads = 0;
  /** Media mode: when (fake clock) a voice receiver's bytes first rose on any connection, or null. */
  static voiceBytesRoseAt: number | null = null;
  /** Extra time `setRemoteDescription(answer)` takes to apply, as in a browser that is busy with several connections. */
  static answerDelayMs = 0;
  static stats: RtcStats = { created: 0, firstOfferRollbacks: 0, restartIce: 0, staleAnswers: 0 };
  private static nextId = 1;

  readonly id = FakePc.nextId++;
  signalingState: 'stable' | 'have-local-offer' | 'have-remote-offer' | 'closed' = 'stable';
  iceConnectionState: RTCIceConnectionState = 'new';
  connectionState: RTCPeerConnectionState = 'new';
  localDescription: Desc | null = null;
  remoteDescription: Desc | null = null;
  closed = false;
  creds = 1;
  /** Candidates that arrived, as `<pcId>:<creds>` of the sender. */
  received = new Set<string>();
  readonly transceivers: FakeTransceiver[] = [];
  /** Every queued browser call, in the order they were made. */
  readonly calls: PcCall[] = [];
  /** Sections in the description, counting an offer of ours that is still waiting for its answer. */
  sections = 0;
  /** The ICE servers in force at the start of each gathering for creds not gathered before. */
  readonly gatherings: { creds: number; iceServers: RTCIceServer[] }[] = [];
  /** Media mode: the other side's tracks by slot (0 voice, 1 camera, 2 screen video), as `ontrack` handed them out. */
  readonly remoteTracks: FakeTrack[] = [];

  onnegotiationneeded: (() => void) | null = null;
  onicecandidate: ((e: { candidate: RTCIceCandidateInit }) => void) | null = null;
  ontrack: ((e: { track: FakeTrack; transceiver: FakeTransceiver }) => void) | null = null;
  oniceconnectionstatechange: (() => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;

  private unmutePending = false;
  /** Media mode, `voiceNeverUnmutes`: the voice slot has started to receive bytes. */
  private voiceFlowing = false;
  private busy = 0;
  private chain: Promise<unknown> = Promise.resolve();
  /** The slots that only our waiting offer named. */
  private offeredSlots: FakeTransceiver[] = [];
  private needsNegotiation = false;
  private checkPending = false;
  private restartRequested = false;
  private ownSlotsNegotiated = false;
  private remoteRestarted = false;
  private gotTracks = false;
  private config: { iceServers: RTCIceServer[] };
  private hadLocal = false;
  private gathered = new Set<number>();

  constructor(config?: { iceServers?: RTCIceServer[] }) {
    this.config = { iceServers: config?.iceServers ?? [] };
    FakePc.stats.created++;
    FakePc.net.pcs.push(this);
  }

  addTransceiver(kind: 'audio' | 'video') {
    const tx = new FakeTransceiver(kind, () => this.otherSidesCheck());
    this.transceivers.push(tx);
    this.needsNegotiation = true;
    this.scheduleCheck();
    return tx;
  }

  getTransceivers() {
    return this.transceivers;
  }

  getConfiguration() {
    return this.config;
  }

  setConfiguration(c: { iceServers?: RTCIceServer[] }) {
    if (this.closed) throw invalidState('closed');
    const iceServers = c.iceServers ?? [];
    const changed = JSON.stringify(iceServers) !== JSON.stringify(this.config.iceServers);
    this.config = { iceServers };
    // After a first local description a change of servers makes the next offer restart ICE; nothing fires by itself.
    if (changed && this.hadLocal) this.restartRequested = true;
  }

  /** The browser's operations chain: one call at a time, in call order, whether or not the one before it failed. */
  private serial(call: PcCall, fn: () => Promise<void>): Promise<void> {
    this.calls.push(call);
    this.busy++;
    const run = this.chain.then(async () => {
      try {
        await FakePc.hold?.(this, call);
        await fn();
        call.result = 'ok';
      } catch (err) {
        call.result = 'failed';
        throw err;
      } finally {
        this.busy--;
        if (this.busy === 0) this.scheduleCheck();
      }
    });
    this.chain = run.catch(() => {});
    return run;
  }

  setLocalDescription() {
    return this.serial({ op: 'local' }, () => this.applyLocal());
  }

  setRemoteDescription(d: Desc) {
    return this.serial({ op: 'remote', desc: d }, () => this.applyRemote(d));
  }

  addIceCandidate(c: { usernameFragment?: string }) {
    return this.serial({ op: 'candidate' }, () => this.applyCandidate(c));
  }

  private async applyLocal() {
    await Promise.resolve();
    if (this.closed) throw invalidState('closed');
    if (this.signalingState === 'stable') {
      if (this.restartRequested) {
        this.creds++;
        this.restartRequested = false;
      }
      this.offeredSlots = this.transceivers.filter((t) => t.mid === null);
      for (const t of this.offeredSlots) t.mid = String(this.sections++);
      this.localDescription = { type: 'offer', sdp: this.sdp('offer') };
      this.signalingState = 'have-local-offer';
    } else if (this.signalingState === 'have-remote-offer') {
      if (this.remoteRestarted) {
        this.creds++;
        this.remoteRestarted = false;
      }
      this.localDescription = { type: 'answer', sdp: this.sdp('answer') };
      this.signalingState = 'stable';
      if (!this.ownSlotsNegotiated) this.needsNegotiation = true;
    } else {
      throw invalidState(`cannot set a local description in ${this.signalingState}`);
    }
    this.emitCandidates();
    this.settled();
  }

  /** An offer that meets our own waiting offer takes ours back: the slots only that offer named lose their mids. */
  private rollBack() {
    if (!this.remoteDescription) FakePc.stats.firstOfferRollbacks++;
    for (const t of this.offeredSlots) t.mid = null;
    this.sections -= this.offeredSlots.length;
    this.offeredSlots = [];
    this.localDescription = null;
    this.needsNegotiation = true;
  }

  private async applyRemote(d: Desc) {
    await Promise.resolve();
    if (d.type === 'answer' && FakePc.answerDelayMs > 0) await new Promise<void>((r) => setTimeout(r, FakePc.answerDelayMs));
    if (this.closed) throw invalidState('closed');
    if (FakePc.refuse?.(d, this)) {
      const e = new Error('description refused');
      e.name = 'OperationError';
      throw e;
    }
    const parsed = parseSdp(d.sdp);
    if (d.type === 'offer') {
      if (this.signalingState === 'have-local-offer') this.rollBack();
      const prev = this.remoteDescription ? parseSdp(this.remoteDescription.sdp) : null;
      this.remoteRestarted = !!prev && prev.pc === parsed.pc && prev.creds !== parsed.creds;
      this.remoteDescription = { type: d.type, sdp: d.sdp };
      this.signalingState = 'have-remote-offer';
      // The sender's own count; an offer a test made by hand has the app's four slots.
      this.sections = Math.max(this.sections, FakePc.net.byId(parsed.pc)?.sections ?? 4);
    } else {
      if (this.signalingState !== 'have-local-offer') throw invalidState(`cannot set an answer in ${this.signalingState}`);
      const from = FakePc.net.byId(parsed.pc);
      if (!from || from.closed) FakePc.stats.staleAnswers++;
      this.remoteDescription = { type: d.type, sdp: d.sdp };
      this.signalingState = 'stable';
      this.ownSlotsNegotiated = true;
      this.offeredSlots = [];
    }
    if (!this.gotTracks) {
      this.gotTracks = true;
      // The camera and the screen video of the other side, as Chrome reports them to `ontrack`. In media mode the voice
      // comes too, and every remote track starts muted until its first packets.
      const slots = FakePc.media ? [0, 1, 2] : [1, 2];
      for (const i of slots) {
        const track = new FakeTrack(i === 0 ? 'audio' : 'video', FakePc.media);
        this.remoteTracks[i] = track;
        const tx = this.transceivers[i];
        if (i === 0 && FakePc.media) tx.receiver = { getStats: () => this.voiceStats() };
        this.ontrack?.({ track, transceiver: tx });
      }
    }
    this.settled();
  }

  private async applyCandidate(c: { usernameFragment?: string }) {
    await Promise.resolve();
    if (this.closed) throw invalidState('closed');
    if (!this.remoteDescription) throw invalidState('no remote description');
    const remote = parseSdp(this.remoteDescription.sdp);
    if (c.usernameFragment !== `${remote.pc}:${remote.creds}`) {
      const e = new Error('candidate for other credentials');
      e.name = 'OperationError';
      throw e;
    }
    this.received.add(c.usernameFragment);
    FakePc.net.kick();
  }

  restartIce() {
    FakePc.stats.restartIce++;
    this.restartRequested = true;
    this.needsNegotiation = true;
    this.scheduleCheck();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.signalingState = 'closed';
    FakePc.net.kick();
  }

  setIce(state: RTCIceConnectionState) {
    if (this.iceConnectionState === state) return;
    this.iceConnectionState = state;
    this.oniceconnectionstatechange?.();
    const conn: RTCPeerConnectionState =
      state === 'checking' ? 'connecting' : state === 'connected' || state === 'completed' ? 'connected' : state === 'disconnected' ? 'disconnected' : state === 'failed' ? 'failed' : 'new';
    if (conn !== this.connectionState) {
      this.connectionState = conn;
      this.onconnectionstatechange?.();
    }
    if (conn === 'connected') this.scheduleUnmute();
  }

  /** A track was put on one of my senders: the connections that receive from me may start to carry it. */
  private otherSidesCheck() {
    if (!FakePc.media) return;
    for (const pc of FakePc.net.pcs) pc.scheduleUnmute();
  }

  /** Media mode: a later task (plus `mediaDelayMs`) after a connection is up, muted remote voice and camera tracks unmute if the other side sends them. */
  private scheduleUnmute() {
    if (!FakePc.media || this.unmutePending || this.closed || this.connectionState !== 'connected') return;
    this.unmutePending = true;
    setTimeout(() => {
      this.unmutePending = false;
      if (this.closed || this.connectionState !== 'connected' || !this.remoteDescription) return;
      const other = FakePc.net.byId(parseSdp(this.remoteDescription.sdp).pc);
      if (!other) return;
      for (const i of [0, 1]) {
        const track = this.remoteTracks[i];
        if (track?.muted && other.transceivers[i]?.sender.track) {
          if (i === 0 && FakePc.voiceNeverUnmutes) {
            if (!this.voiceFlowing) FakePc.voiceBytesRoseAt = performance.now();
            this.voiceFlowing = true;
            continue;
          }
          track.muted = false;
          track.onunmute?.();
        }
      }
    }, FakePc.mediaDelayMs);
  }

  /** The voice receiver's stats report, after `voiceStatsDelayMs`. */
  private voiceStats(): Promise<Map<string, Record<string, unknown>>> {
    FakePc.voiceStatsReads++;
    const report = () => new Map<string, Record<string, unknown>>([['in1', { type: 'inbound-rtp', kind: 'audio', bytesReceived: this.voiceFlowing ? 4000 : 0 }]]);
    if (FakePc.voiceStatsDelayMs <= 0) return Promise.resolve(report());
    return new Promise((resolve) => setTimeout(() => resolve(report()), FakePc.voiceStatsDelayMs));
  }

  private sdp(type: Desc['type']) {
    const line = `fake:${this.id}:${this.creds}`;
    return FakePc.text ? `${line}\r\n${FakePc.text(type, this.sections)}` : line;
  }

  private settled() {
    FakePc.net.kick();
    this.scheduleCheck();
  }

  private emitCandidates() {
    this.hadLocal = true;
    if (!this.gathered.has(this.creds)) {
      this.gathered.add(this.creds);
      this.gatherings.push({ creds: this.creds, iceServers: this.config.iceServers });
    }
    const frag = `${this.id}:${this.creds}`;
    setTimeout(() => {
      if (this.closed) return;
      for (let i = 0; i < 2; i++) this.onicecandidate?.({ candidate: { candidate: `cand:${i}`, sdpMid: '0', sdpMLineIndex: 0, usernameFragment: frag } });
    }, 10);
  }

  private scheduleCheck() {
    if (this.checkPending || this.closed) return;
    this.checkPending = true;
    setTimeout(() => {
      this.checkPending = false;
      if (this.closed || !this.needsNegotiation || this.signalingState !== 'stable' || this.busy > 0) return;
      this.needsNegotiation = false;
      this.onnegotiationneeded?.();
    }, 0);
  }
}

class FakeAudioNode {
  gain = { value: 1, setTargetAtTime() {} };
  fftSize = 2048;
  connect<T>(to: T): T {
    return to;
  }
  disconnect() {}
  getByteTimeDomainData(a: Uint8Array) {
    a.fill(128);
  }
}

class FakeAudioContext {
  currentTime = 0;
  destination = new FakeAudioNode();
  createMediaStreamSource() {
    return new FakeAudioNode();
  }
  createGain() {
    return new FakeAudioNode();
  }
  createAnalyser() {
    return new FakeAudioNode();
  }
  resume() {
    return Promise.resolve();
  }
}

class FakeAudio {
  muted = false;
  srcObject: unknown = null;
  play() {
    return Promise.resolve();
  }
}

const fakeDevices = {
  async getUserMedia(c: { audio?: unknown; video?: unknown }) {
    if (FakePc.deviceDelayMs > 0) await new Promise<void>((r) => setTimeout(r, FakePc.deviceDelayMs));
    // Local tracks are not muted: they carry what the device picks up.
    return new FakeMediaStream([new FakeTrack(c.audio ? 'audio' : 'video')]);
  },
};

/**
 * Puts the fakes where `MeshTransport` looks for browser objects. Call `uninstallFakeRtc()` after each test.
 * `media: true` adds the opt-in media mode (muted remote tracks that unmute after connect, Web Audio, `Audio`, devices).
 */
export function installFakeRtc(opts: { media?: boolean } = {}): { net: FakeNet; stats: RtcStats } {
  FakePc.net = new FakeNet();
  FakePc.hold = null;
  FakePc.text = null;
  FakePc.refuse = null;
  FakePc.answerDelayMs = 0;
  FakePc.media = opts.media === true;
  FakePc.mediaDelayMs = 0;
  FakePc.deviceDelayMs = 0;
  FakePc.voiceNeverUnmutes = false;
  FakePc.voiceStatsDelayMs = 0;
  FakePc.voiceStatsReads = 0;
  FakePc.voiceBytesRoseAt = null;
  FakePc.stats = { created: 0, firstOfferRollbacks: 0, restartIce: 0, staleAnswers: 0 };
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('MediaStream', FakeMediaStream);
  vi.stubGlobal('RTCRtpReceiver', { getCapabilities: () => undefined });
  vi.stubGlobal('RTCPeerConnection', FakePc);
  if (opts.media) {
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('Audio', FakeAudio);
    vi.stubGlobal('addEventListener', () => {});
    vi.stubGlobal('navigator', { mediaDevices: fakeDevices });
    vi.stubGlobal('isSecureContext', true); // browsers offer devices only on a secure address
  }
  return { net: FakePc.net, stats: FakePc.stats };
}

/** Make applying an answer take this long (0 = at once). Reset by `installFakeRtc()`. */
export function setAnswerApplyDelay(ms: number) {
  FakePc.answerDelayMs = ms;
}

export function uninstallFakeRtc() {
  vi.unstubAllGlobals();
}

export function fakeTrack(kind: 'audio' | 'video' = 'video'): MediaStreamTrack {
  // A stand-in with the few members `MeshTransport` touches; the cast is the whole point of a fake.
  return new FakeTrack(kind) as unknown as MediaStreamTrack;
}

// ------------------------------------------------------------------ relay and transports

export type SignalKind = 'offer' | 'answer' | 'candidate' | 'other';

export interface RelayMsg {
  from: string;
  to: string;
  /** Milliseconds of fake time since the harness was made. */
  at: number;
  kind: SignalKind;
  data: Record<string, unknown>;
  dropped: boolean;
}

export type DropRule = (msg: RelayMsg, from: string, to: string, now: number) => boolean;

function kindOf(data: Record<string, unknown>): SignalKind {
  const d = data.description as { type?: string } | undefined;
  if (d?.type === 'offer' || d?.type === 'answer') return d.type;
  return data.candidate ? 'candidate' : 'other';
}

function clone(data: unknown): Record<string, unknown> {
  // As the WebSocket does: only plain JSON arrives.
  return JSON.parse(JSON.stringify(data)) as Record<string, unknown>;
}

export class Harness {
  readonly transports = new Map<string, MeshTransport>();
  readonly log: RelayMsg[] = [];
  readonly changes = new Map<string, number>();
  dropRule?: DropRule;
  delayMs = 20;
  private readonly t0 = Date.now();

  constructor(
    ids: string[],
    private readonly legacy = new Set<string>(),
  ) {
    for (const id of ids) {
      const t = new MeshTransport();
      t.onSignalOut = (to, data) => this.send(id, to, data);
      t.onChange = () => this.changes.set(id, (this.changes.get(id) ?? 0) + 1);
      this.transports.set(id, t);
    }
  }

  now() {
    return Date.now() - this.t0;
  }

  t(id: string): MeshTransport {
    const t = this.transports.get(id);
    if (!t) throw new Error(`no transport ${id}`);
    return t;
  }

  /** Link `id` to exactly these peers (conversation links), as the server's `links` message does. */
  setLinks(id: string, peers: string[]) {
    const links: Link[] = peers.map((peer) => ({ peer, kind: 'conversation', context: 'open' }));
    this.t(id).setLinks(links, id);
  }

  send(from: string, to: string, data: unknown) {
    const json = clone(data);
    if (this.legacy.has(from)) {
      delete json.gen;
      delete json.to;
    }
    const msg: RelayMsg = { from, to, at: this.now(), kind: kindOf(json), data: json, dropped: false };
    this.log.push(msg);
    if (this.dropRule?.(msg, from, to, msg.at)) {
      msg.dropped = true;
      return;
    }
    this.deliver(msg, this.delayMs);
  }

  /** Deliver a message again (an old one captured earlier, or a hand-made one) after `delay` ms, in the same order rules. */
  deliver(msg: Pick<RelayMsg, 'from' | 'to' | 'data'>, delay = this.delayMs) {
    setTimeout(() => {
      const data = clone(msg.data);
      if (this.legacy.has(msg.to)) {
        delete data.gen;
        delete data.to;
      }
      void this.transports.get(msg.to)?.onSignal(msg.from, data);
    }, delay);
  }

  /** How many messages of this kind were sent (dropped ones included), optionally from one side. */
  sent(kind: SignalKind, from?: string) {
    return this.log.filter((m) => m.kind === kind && (from === undefined || m.from === from)).length;
  }

  /** Turn one transport's microphone and camera on or off through the stubbed devices (media mode). */
  devices(id: string, state: { mic: boolean; cam: boolean }) {
    return this.t(id).setLocal(state);
  }

  /** The connection a transport holds for one peer. */
  pc(id: string, peer: string): FakePc | undefined {
    // A test reads the transport's private map: the only way to see which fake connection belongs to whom.
    const peers = (this.t(id) as unknown as { peers: Map<string, { pc: FakePc }> }).peers;
    return peers.get(peer)?.pc;
  }

  up(id: string, peer: string) {
    const s = this.pc(id, peer)?.iceConnectionState;
    return s === 'connected' || s === 'completed';
  }

  connected(a: string, b: string) {
    return this.up(a, b) && this.up(b, a);
  }

  /** Connected, and nothing is waiting for an answer on either side: the call is fully negotiated. */
  settled(a: string, b: string) {
    return this.connected(a, b) && this.pc(a, b)?.signalingState === 'stable' && this.pc(b, a)?.signalingState === 'stable';
  }

  async advance(ms: number) {
    await vi.advanceTimersByTimeAsync(ms);
  }

  /** Advance fake time until `cond` holds; the elapsed ms, or null when it never held within `maxMs`. */
  async until(cond: () => boolean, maxMs: number, step = 25): Promise<number | null> {
    for (let t = 0; t <= maxMs; t += step) {
      if (cond()) return t;
      await vi.advanceTimersByTimeAsync(step);
    }
    return cond() ? maxMs : null;
  }
}

/** Two transports. `'2'` is the impolite side (A, offers first), `'1'` the polite side (B). `legacy` strips one side's tags. */
export function makePair(opts: { legacy?: 'A' | 'B' } = {}) {
  const legacy = new Set<string>();
  if (opts.legacy === 'A') legacy.add('2');
  if (opts.legacy === 'B') legacy.add('1');
  const h = new Harness(['2', '1'], legacy);
  h.setLinks('2', ['1']);
  h.setLinks('1', ['2']);
  return { h, A: '2', B: '1', a: h.t('2'), b: h.t('1') };
}

/** One centre (`'z'`, impolite to everyone) linked to `n` others (`'p01'`...). */
export function makeStar(n: number) {
  const others = Array.from({ length: n }, (_, i) => `p${String(i + 1).padStart(2, '0')}`);
  const h = new Harness(['z', ...others]);
  h.setLinks('z', others);
  for (const o of others) h.setLinks(o, ['z']);
  return { h, centre: 'z', others };
}
