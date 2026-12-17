import { deviceHelp } from './deviceHelp';
import type { Link, LinkKind } from '../shared/protocol';
import { screenBitrate } from '../shared/screen-share';
import { CallTimings, formatMicGrant, routeKind, voiceBytes, type LinkTiming, type RouteKind, type TileCallState, type TimingStep } from './call-timings';
import { FollowLimit, RebuildQueue, acceptSignal, MAX_REBUILDS, makeGen, retryDelay, tagSignal, watchdogStep, type AcceptVerdict, type CallSignal, type IncomingSignal } from './call-retry';
import { sendsCamera, sendsScreen, voiceTwice } from './send-rules';
import { HIGHLIGHT, SPEAKING, VoiceDetector, heardTalking, rmsLevel } from './voice';
import { hasRed, tuneVoice } from './voice-sdp';
import { VoiceSwitch } from './voice-switch';

/**
 * Everything about live audio/video between linked people. The rest of the client only
 * talks to this interface, so a media server (SFU) can replace the mesh later.
 */
export interface MediaTransport {
  /** Called with call-setup data to forward to a peer through the server. */
  onSignalOut: (to: string, data: unknown) => void;
  /** Called when a peer connection, remote stream or local device state changed. */
  onChange: () => void;
  /** Called when the local microphone starts or stops picking up speech. */
  onSpeaking: (speaking: boolean) => void;
  /** Called when a device stops by itself (unplugged, or taken by another app); the other one keeps working. */
  onDeviceLost: (device: 'mic' | 'cam') => void;
  /**
   * Called with a link's connect record when it is complete (the tile is live and the first picture is known) or the link
   * ended, once per link. With `debugTimings` on it is also called with null whenever a timing changed, so a readout can redraw.
   */
  onTimings: (due: LinkTiming | null) => void;
  /** In big meetings only some people may send video; others stay audio-only. */
  setVideoAllowed(allowed: boolean): void;
  setIceServers(servers: RTCIceServer[]): void;
  /** Open connections to these peers and close the rest. */
  setLinks(links: Link[], selfId: string): void;
  onSignal(from: string, data: unknown): void;
  /** Turn the mic and camera on or off. Devices are requested on first use only. */
  setLocal(state: { mic: boolean; cam: boolean }): Promise<{ ok: boolean; error?: string }>;
  /** 0-1 playback volume for one peer. */
  setGain(peer: string, gain: number): void;
  /** Remote streams by peer id. */
  streams(): Map<string, MediaStream>;
  /**
   * Whether a remote person's call tile is still connecting, and when its "Connecting…" text starts to show; null when there
   * is no connection to them. Call it when the panel redraws; one timer calls `onChange` at the moment the text is due.
   */
  tileState(peer: string, micOn: boolean, now: number): TileCallState | null;
  /** The connect steps of the current and recent links (newest first) and how long the microphone took, for `?calldebug`. */
  callTimings(): { links: LinkTiming[]; micMs: number | null };
  /** Read each connection's route (direct or relayed) once it is up, and tell `onTimings` about every change. Off by default. */
  debugTimings: boolean;
  /** The local camera, when it is on. */
  localVideo(): MediaStream | null;
  /**
   * Send (or, with nulls, stop sending) a shared screen and its sound. Only peers you are in a conversation with
   * get it; everyone else's screen slots stay empty (research R4).
   */
  setScreen(video: MediaStreamTrack | null, audio: MediaStreamTrack | null): void;
  /** Screens other people are sharing with you, by sharer's peer id. */
  screens(): Map<string, MediaStream>;
  /** Your own shared screen, for the self-preview. */
  localScreen(): MediaStream | null;
  /** 0-1 playback volume for one sharer's screen sound. It does not fade with distance. */
  setScreenGain(peer: string, gain: number): void;
  /** Peers whose voice you can hear right now (after distance volume), for jam ducking. */
  talking(): Set<string>;
  /** Peers shown as talking on their call tile: voice measured before your distance volume, while you can hear them (volume >= AUDIBLE_MIN). */
  outlined(): Set<string>;
  /** Whether your own microphone is picking up your voice right now. */
  selfTalking(): boolean;
  local(): { mic: boolean; cam: boolean };
  close(): void;
}

/** How long a peer's connection may stay down before they no longer look present. */
const LOST_AFTER_MS = 5000;
/** How long the polite side waits for the other side's first offer before making its own. */
const FIRST_OFFER_WAIT_MS = 1500;
/** How often a connection that is up reads the voice receiver's bytes, while no voice has been heard on the link. */
const VOICE_POLL_MS = 1000;
/** Clean sound from the microphone. Plain wishes, never `exact`: a browser that lacks one still opens the microphone. */
const MIC_WISHES: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

/** One message from the other side, waiting for the ones before it; `done` settles its `onSignal` promise. */
interface Waiting {
  data: object;
  done: () => void;
}

interface Peer {
  id: string;
  pc: RTCPeerConnection;
  polite: boolean;
  /** This connection's tag, on everything it sends; the other side's tag is `remoteGen` once its offer or answer was taken. */
  gen: string;
  remoteGen?: string;
  /** The peer sent a tagged message at some point (a new client). */
  tagged: boolean;
  /** The peer has only ever sent untagged messages: an old tab, whose messages are applied without tag checks. */
  legacy: boolean;
  /** A connection built to follow the other side's rebuild: it answers before it offers, like the polite side. */
  answering: boolean;
  /** The answer to my own offer is being applied, a second try included (the signaling state is still `have-local-offer`). */
  answerPending: boolean;
  /** Restarts and rebuilds tried for this link so far; carried over a rebuild, reset when the call connects. */
  attempt: number;
  /** The connection has been up at some point, so a path that comes back may resume with `restartIce`. */
  wasConnected: boolean;
  /** `restartIce` was already tried by the watchdog on this connection. */
  restarted: boolean;
  /** Checks that the connection came up (offering side only). */
  retryTimer?: number;
  /** The voice slot's receiver (slot 0), once its track arrived: its received bytes tell the first voice for browsers that never unmute the track. */
  voiceRx?: RTCRtpReceiver;
  /** The next read of the voice bytes; one at a time, never an interval. */
  voiceTimer?: number;
  /** A voice read is out. */
  voiceReading?: boolean;
  /** Looks again at an offer that nobody answered, once the call is up (either side). */
  offerWatch?: number;
  /** Times that offer was sent again; reset once it is answered. */
  offerRepeats: number;
  makingOffer: boolean;
  ignoreOffer: boolean;
  /** Makes a normal offer on this connection and sends it, then watches for its answer. Never throws. */
  offer: () => Promise<void>;
  /**
   * Messages not looked at yet, oldest first. The list belongs to the connection, not the person: a call the browser never
   * finishes on a closed connection must not hold up the next one.
   */
  waiting: Waiting[];
  /** A message is being applied, so the next one waits. */
  stepping: boolean;
  /** Whether my voice was last asked to go twice, whether or not the other side can take it so; unset until it was asked. */
  twice?: boolean;
  audioTx: RTCRtpTransceiver;
  videoTx: RTCRtpTransceiver;
  /** Screen slots, added after voice and camera on both sides. A share is a `replaceTrack` on them, never a renegotiation. */
  screenVideoTx: RTCRtpTransceiver;
  screenAudioTx: RTCRtpTransceiver;
  stream: MediaStream;
  /** What the peer shares. Kept apart from `stream`: a Web Audio source plays only the first audio track of its stream. */
  screen: MediaStream;
  /** The connection has been down long enough that the person should no longer look present. */
  lost: boolean;
  lostTimer?: number;
  /** Sender settings were re-applied once the connection first came up. */
  tuned?: boolean;
  /** The polite side holds back its first offer for a moment (see `open`). */
  offerTimer?: number;
  gain?: GainNode;
  /** Measures what you actually hear from this peer, after their distance volume (for jam ducking). */
  analyser?: AnalyserNode;
  samples?: Uint8Array<ArrayBuffer>;
  voice: VoiceDetector;
  /** Measures their voice before your distance volume, for the call tile outline. */
  heardAnalyser?: AnalyserNode;
  heardSamples?: Uint8Array<ArrayBuffer>;
  heard: VoiceDetector;
  /** The volume last asked for with `setGain` (0 until then). */
  gainTarget: number;
  /** Whether the call tile outline shows now: `heard` talking and `gainTarget` audible. */
  shown: boolean;
  source?: MediaStreamAudioSourceNode;
  audioEl?: HTMLAudioElement;
  /** The peer's screen sound: straight to the speakers, with no distance volume and no analyser. */
  screenSource?: MediaStreamAudioSourceNode;
  screenGain?: GainNode;
  screenEl?: HTMLAudioElement;
}

/** The result of asking the browser to share a screen. */
export type ShareResult =
  | { ok: true; video: MediaStreamTrack; audio: MediaStreamTrack | null; w: number; h: number }
  | { ok: false; error: 'cancelled' | 'os' | 'unsupported' };

/**
 * Opens the browser's picker for a screen, window or tab. Call it straight from the click handler: it needs a user gesture.
 */
export async function shareScreen(): Promise<ShareResult> {
  if (!window.isSecureContext || !navigator.mediaDevices?.getDisplayMedia) return { ok: false, error: 'unsupported' };
  const asked = performance.now();
  let stream: MediaStream;
  try {
    // The extra members are Chromium hints that TypeScript's DOM types do not know yet.
    const options = {
      video: { frameRate: { ideal: 30, max: 30 }, width: { max: 1920 }, height: { max: 1080 } },
      audio: true,
      selfBrowserSurface: 'include',
      surfaceSwitching: 'include',
      systemAudio: 'include',
    };
    stream = await navigator.mediaDevices.getDisplayMedia(options as DisplayMediaStreamOptions);
  } catch (err) {
    const name = (err as Error).name;
    // A refusal that comes back at once is the operating system's, not the person pressing Cancel.
    if (name === 'NotReadableError' || (name === 'NotAllowedError' && performance.now() - asked < 300)) return { ok: false, error: 'os' };
    return { ok: false, error: 'cancelled' };
  }
  const video = stream.getVideoTracks()[0];
  if (!video) {
    stream.getTracks().forEach((t) => t.stop());
    return { ok: false, error: 'cancelled' };
  }
  video.contentHint = 'detail'; // text first: keep it sharp, drop frames before blur
  const { width = 1280, height = 720 } = video.getSettings();
  return { ok: true, video, audio: stream.getAudioTracks()[0] ?? null, w: width, h: height };
}

/**
 * Browsers only offer cameras and microphones on a secure address (https, or localhost). On plain http at a LAN
 * address `navigator.mediaDevices` does not exist, so say so before asking.
 */
export function deviceSupportError(env: { isSecureContext: boolean; mediaDevices?: { getUserMedia?: unknown } }): 'insecure' | undefined {
  return env.isSecureContext && typeof env.mediaDevices?.getUserMedia === 'function' ? undefined : 'insecure';
}

export { deviceHelp };

/** The device-help line last shown in the chat, so a second refusal (mic, then camera) does not repeat it. */
export interface DeviceLineShown { text: string; at: number }

/** How long the same device-help line stays unrepeated; a retry after that (say, after fixing site settings) shows it again. */
export const DEVICE_LINE_QUIET_MS = 30_000;

/**
 * Whether to show a device-help line: not when the same line was shown within the quiet time (mic, then camera), but
 * again after it, so a later click still says why.
 */
export function shouldShowDeviceLine(last: DeviceLineShown | undefined, error: string | undefined, now: number): boolean {
  if (!last) return true;
  const text = deviceHelp(error);
  if (last.text !== text) return true;
  return now - last.at >= DEVICE_LINE_QUIET_MS;
}

/** One RTCPeerConnection per linked peer, using the "perfect negotiation" pattern. */
export class MeshTransport implements MediaTransport {
  onSignalOut: (to: string, data: unknown) => void = () => {};
  onChange: () => void = () => {};
  onSpeaking: (speaking: boolean) => void = () => {};
  onDeviceLost: (device: 'mic' | 'cam') => void = () => {};
  onTimings: (due: LinkTiming | null) => void = () => {};
  debugTimings = false;

  private ice: RTCIceServer[] = [];
  private peers = new Map<string, Peer>();
  private audioTrack: MediaStreamTrack | null = null;
  private videoTrack: MediaStreamTrack | null = null;
  private screenVideo: MediaStreamTrack | null = null;
  private screenAudio: MediaStreamTrack | null = null;
  /** The kind of each peer's current link: the camera and the screen go only to conversation peers. */
  private kinds = new Map<string, LinkKind>();
  private ctx: AudioContext | null = null;
  private videoAllowed = true;
  private meter: { timer: number; source: MediaStreamAudioSourceNode } | null = null;
  private speaking = false;
  private selfVoice = new VoiceDetector(HIGHLIGHT);
  private levelsTimer = 0;
  /** Per peer, so a flap does not reset it: how often one linked peer made us rebuild. */
  private follows = new FollowLimit();
  /** Connections the watchdog wants rebuilt, released a few a second so a big room does not re-offer to everyone at once. */
  private rebuilds = new RebuildQueue();
  private drainTimer?: number;
  /** This browser refused a description with my voice settings in it but took the original: from then on none is changed. */
  private voiceTuningOff = false;
  /** Since when each person's voice setting has differed from the rule, and who is due a normal offer to bring it up to date. */
  private voiceSwitch = new VoiceSwitch();
  /** The one timer for the whole page; set only while someone differs. */
  private switchTimer?: number;
  /** Connect steps per linked person. Kept here, not on `Peer`, so a rebuilt connection does not lose them. */
  private timings = new CallTimings();
  /** The one timer that brings the "Connecting…" text up, and the time (on `performance.now()`) it is set for. */
  private textTimer?: number;
  private textAt: number | null = null;

  setIceServers(servers: RTCIceServer[]) {
    const changed = JSON.stringify(servers) !== JSON.stringify(this.ice);
    this.ice = servers;
    if (!changed) return;
    for (const [id, peer] of this.peers) {
      try {
        // setConfiguration replaces the whole configuration, so an option added in open() must be passed here too.
        peer.pc.setConfiguration({ iceServers: servers });
      } catch (e) {
        console.warn(`relay login: connection to ${id} not updated (${e instanceof Error ? e.name : 'error'})`);
      }
    }
  }

  setLinks(links: Link[], selfId: string) {
    const want = new Set(links.map((l) => l.peer));
    // The kinds are updated before any track is applied, so a peer that stops being a conversation peer loses the camera
    // and the screen at once.
    this.kinds = new Map(links.map((l) => [l.peer, l.kind]));
    for (const id of [...this.peers.keys()]) {
      if (!want.has(id)) {
        this.drop(id);
        this.timingsChanged(this.timings.unlink(id, performance.now()));
      }
    }
    for (const id of want) {
      if (!this.peers.has(id)) {
        this.timings.link(id, performance.now());
        this.open(id, selfId < id);
      }
    }
    this.applyTracks();
    this.tuneScreen();
    this.watchVoice();
    this.onChange();
  }

  onSignal(from: string, data: unknown): Promise<void> {
    const peer = this.peers.get(from);
    if (!peer || typeof data !== 'object' || !data) return Promise.resolve();
    return new Promise((done) => {
      const entry = { data, done };
      if (peer.stepping && this.isFreshOffer(peer, data) && this.follows.allow(peer.id, Date.now())) {
        this.followAtOnce(peer, entry);
        return;
      }
      peer.waiting.push(entry);
      void this.takeWaiting(peer);
    });
  }

  /**
   * An offer from a connection of theirs that is not the one this connection knows, while a step on this one is still running.
   * It is the other side's fresh connection (the verdict is `acceptSignal`'s, the same one `judge` reaches when its turn comes).
   * Before their tag is known the offer queues as before: it may be this connection's first.
   */
  private isFreshOffer(peer: Peer, data: object): boolean {
    const incoming = data as IncomingSignal;
    return peer.remoteGen !== undefined && incoming.gen !== peer.remoteGen && this.verdictOf(peer, incoming) === 'follow';
  }

  /**
   * Follows the other side's rebuild without waiting for a step that may never finish: what waited in front of this offer was
   * for the connection they have closed, so it is settled and thrown away. The offer is the first step on the fresh connection
   * and whatever arrives later waits behind it. The old connection's loop ends by itself when its browser call returns: its list is empty.
   */
  private followAtOnce(peer: Peer, entry: Waiting) {
    this.noteSender(peer, entry.data as IncomingSignal);
    for (const w of peer.waiting.splice(0)) w.done();
    const fresh = this.rebuild(peer.id, { answering: true });
    fresh.waiting.push(entry);
    void this.takeWaiting(fresh);
  }

  /**
   * Takes a connection's messages one after the other, each judged when its turn comes; with nothing busy the first starts at
   * once. Without this the browser runs an offer that is already queued before the second half of the step ahead of it.
   */
  private async takeWaiting(peer: Peer) {
    if (peer.stepping) return;
    peer.stepping = true;
    // A connection that was dropped or replaced has an empty list, so its loop ends here by itself.
    for (let next = peer.waiting.shift(); next; next = peer.waiting.shift()) {
      const verdict = this.judge(peer, next.data);
      if (verdict === 'follow') {
        // The other side rebuilt. Build mine again to match and answer on the fresh one (never roll back: see `open`).
        // This loop goes on there, with this offer first and then whatever waited behind it.
        peer = this.rebuild(peer.id, { answering: true });
        peer.stepping = true;
      }
      if (verdict !== 'drop' && verdict !== 'ignore') await this.applySignal(peer, verdict, next.data);
      next.done();
    }
    peer.stepping = false;
  }

  /** What to do with a message, by the connection's state right now; also keeps what the message tells about the sender. */
  private judge(peer: Peer, data: object): AcceptVerdict {
    const incoming = data as IncomingSignal;
    const verdict = this.verdictOf(peer, incoming);
    this.noteSender(peer, incoming);
    if (verdict === 'ignore') peer.ignoreOffer = true;
    if (verdict === 'follow' && !this.follows.allow(peer.id, Date.now())) return 'drop';
    return verdict;
  }

  /** `acceptSignal`'s verdict by the connection's state right now; keeps nothing. */
  private verdictOf(peer: Peer, incoming: IncomingSignal): AcceptVerdict {
    // The payload came from another client through the server: nothing about its shape is known until `acceptSignal` looked.
    return acceptSignal({
      myGen: peer.gen,
      remoteGen: peer.remoteGen,
      polite: peer.polite,
      hasRemote: !!peer.pc.remoteDescription,
      stable: peer.pc.signalingState === 'stable',
      makingOffer: peer.makingOffer,
      answerPending: peer.answerPending,
      msg: incoming,
    });
  }

  /** Notes whether the sender tags its messages (a new client) or never has (an old tab). */
  private noteSender(peer: Peer, incoming: IncomingSignal) {
    if (typeof incoming.gen === 'string') {
      peer.tagged = true;
      peer.legacy = false;
    } else if (!peer.tagged) {
      peer.legacy = true;
    }
  }

  /** Applies one message that was taken; an offer's step includes our answer. Never throws. */
  private async applySignal(peer: Peer, verdict: AcceptVerdict, data: object) {
    // `acceptSignal` checked the tag, so it is a short string here; an untagged message has none.
    const remoteGen = verdict === 'legacy' ? undefined : (data as CallSignal).gen;
    // `description` and `candidate` are only used as the browser's own init objects, which `setRemoteDescription` and
    // `addIceCandidate` validate themselves.
    const { description, candidate } = data as CallSignal;
    const pc = peer.pc;
    try {
      if (description) {
        if (verdict === 'legacy') {
          // The same rule `acceptSignal` applies to tagged messages: only an offer or an answer is ever applied.
          if (description.type !== 'offer' && description.type !== 'answer') return;
          const collision = description.type === 'offer' && (peer.makingOffer || !(pc.signalingState === 'stable' || peer.answerPending));
          peer.ignoreOffer = !peer.polite && collision;
          if (peer.ignoreOffer) return;
        } else {
          peer.ignoreOffer = false;
        }
        // A second copy of an answer that was already taken: nothing to do.
        if (description.type === 'answer' && pc.signalingState === 'stable') return;
        if (remoteGen) peer.remoteGen = remoteGen;
        clearTimeout(peer.offerTimer);
        peer.offerTimer = undefined;
        const isAnswer = description.type === 'answer';
        if (isAnswer) peer.answerPending = true;
        try {
          await this.applyDescription(peer, description);
        } finally {
          if (isAnswer) peer.answerPending = false;
        }
        if (this.peers.get(peer.id) !== peer) return;
        if (description.type === 'offer') {
          await pc.setLocalDescription();
          this.send(peer, { description: pc.localDescription }); // only if this is still their connection
        }
      } else if (candidate) {
        try {
          await pc.addIceCandidate(candidate);
        } catch (err) {
          if (!peer.ignoreOffer) throw err;
        }
      }
    } catch (err) {
      // A connection that was replaced meanwhile fails its pending steps; that is not worth a warning.
      if (this.peers.get(peer.id) === peer) console.warn('call setup failed with', peer.id, err);
    }
  }

  /**
   * Gives the browser a received description, changed so that my voice costs almost nothing in silence and goes twice in a
   * small group (`tuneVoice`). Before my slot has a number (a first offer) there is nothing to change. If the browser refuses
   * the changed text, the original is applied instead, so the call connects as it would without any of this.
   */
  private async applyDescription(peer: Peer, description: RTCSessionDescriptionInit) {
    const pc = peer.pc;
    const mid = peer.audioTx.mid;
    if (this.voiceTuningOff || mid === null) return pc.setRemoteDescription(description);
    const twice = this.wantsTwice(peer);
    const sdp = description.sdp && tuneVoice(description.sdp, mid, { twice });
    if (sdp === description.sdp) {
      await pc.setRemoteDescription(description);
    } else {
      try {
        await pc.setRemoteDescription({ ...description, sdp });
      } catch (err) {
        if (this.peers.get(peer.id) !== peer) throw err;
        await pc.setRemoteDescription(description);
        // Only now is it known that the change was the problem: an ordinary failure fails the original too.
        this.voiceTuningOff = true;
        this.watchVoice();
        return;
      }
    }
    peer.twice = twice;
    this.watchVoice();
  }

  /** Whether the voice sent to this person should go twice: they are in my conversation, and it has at most 8 people with me. */
  private wantsTwice(peer: Peer): boolean {
    const people = 1 + [...this.kinds.values()].filter((k) => k === 'conversation').length;
    return voiceTwice(this.kinds.get(peer.id), people);
  }

  /**
   * Whether this person's voice setting is out of date: it was asked for one way and the rule now says the other. No description
   * is exchanged when a group grows past eight or a pod neighbour walks up, so nothing else would bring it up to date. Never
   * when the browser refused the change, and never when the last description received for my voice slot has no red to switch.
   */
  private voiceDiffers(peer: Peer): boolean {
    if (peer.twice === undefined || this.voiceTuningOff) return false;
    // The cheap comparison first: nearly always it settles this, and `hasRed` reads the whole description text.
    if (this.wantsTwice(peer) === peer.twice) return false;
    return hasRed(peer.pc.remoteDescription?.sdp ?? '', peer.audioTx.mid);
  }

  /** A switch offer may go only on a call that is up and idle: connected, stable, nothing being made or applied or waiting. */
  private readyToSwitch(peer: Peer | undefined): boolean {
    if (!peer) return false;
    const ice = peer.pc.iceConnectionState;
    return (ice === 'connected' || ice === 'completed') && peer.pc.signalingState === 'stable' && !peer.makingOffer && !peer.stepping && peer.waiting.length === 0;
  }

  /** Looks at everyone again and sets the one timer for the next time somebody is due. Call it when a rule input or `twice` changed. */
  private watchVoice() {
    this.syncVoice();
    this.armVoice();
  }

  private syncVoice() {
    const now = Date.now();
    for (const peer of this.peers.values()) this.voiceSwitch.set(peer.id, this.voiceDiffers(peer), peer.polite, now);
  }

  private armVoice() {
    clearTimeout(this.switchTimer);
    const wait = this.voiceSwitch.nextIn(Date.now());
    this.switchTimer = wait === null ? undefined : window.setTimeout(() => this.voiceTick(), wait);
  }

  /** The timer fired: at most one person gets a normal offer, which switches both directions at once. */
  private voiceTick() {
    this.switchTimer = undefined;
    this.syncVoice();
    const id = this.voiceSwitch.release(Date.now(), (who) => this.readyToSwitch(this.peers.get(who)));
    if (id !== null) void this.peers.get(id)?.offer();
    this.armVoice();
  }

  async setLocal(state: { mic: boolean; cam: boolean }) {
    let error: string | undefined;
    if ((state.mic && !this.audioTrack) || (state.cam && !this.videoTrack)) {
      const unsupported = deviceSupportError({ isSecureContext: window.isSecureContext, mediaDevices: navigator.mediaDevices });
      if (unsupported) {
        this.onChange();
        return { ok: false, error: unsupported };
      }
    }
    if (state.mic && !this.audioTrack) {
      const asked = performance.now();
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: MIC_WISHES });
        const ready = performance.now();
        this.audioTrack = s.getAudioTracks()[0] ?? null;
        this.watch(this.audioTrack, 'mic');
        void this.audioContext().resume();
        this.timings.mic(asked, ready);
        this.showMic(this.audioTrack);
      } catch (err) {
        error = (err as Error).name || 'Error';
      }
    }
    if (state.cam && !this.videoTrack) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240, frameRate: 24 } });
        this.videoTrack = s.getVideoTracks()[0] ?? null;
        this.watch(this.videoTrack, 'cam');
      } catch (err) {
        error = (err as Error).name || 'Error';
      }
    }
    if (!state.mic && this.audioTrack) {
      this.audioTrack.stop();
      this.audioTrack = null;
    }
    if (this.audioTrack) this.startMeter();
    else this.stopMeter();
    if (!state.cam && this.videoTrack) {
      this.videoTrack.stop();
      this.videoTrack = null;
    }
    this.applyTracks();
    this.onChange();
    return error ? { ok: false, error } : { ok: true };
  }

  setVideoAllowed(allowed: boolean) {
    if (allowed === this.videoAllowed) return;
    this.videoAllowed = allowed;
    this.applyTracks();
  }

  local() {
    return { mic: !!this.audioTrack, cam: !!this.videoTrack };
  }

  setGain(peer: string, gain: number) {
    const p = this.peers.get(peer);
    if (p) p.gainTarget = gain;
    if (p?.gain && this.ctx) p.gain.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.05);
  }

  streams() {
    // A peer whose connection is down shows as an avatar, not a frozen picture.
    return new Map([...this.peers].filter(([, p]) => !p.lost).map(([id, p]) => [id, p.stream]));
  }

  localVideo() {
    return this.videoTrack ? new MediaStream([this.videoTrack]) : null;
  }

  tileState(peer: string, micOn: boolean, now: number): TileCallState | null {
    const p = this.peers.get(peer);
    if (!p) return null;
    const hadLive = this.timings.hasLive(peer);
    const state = this.timings.tile(peer, { connectedOnce: p.wasConnected, lost: p.lost }, micOn, now);
    const due = this.timings.takeDue(peer); // the tile just went live: the record may be complete
    // The debug panel redraws only from `onTimings`, so the call that sets `live` tells it too (once, not on every call).
    if (due || (!hadLive && this.timings.hasLive(peer))) this.timingsChanged(due);
    this.armTextTimer(state.textAt, now);
    if (state.connecting && micOn && p.wasConnected && !p.lost) this.armVoicePoll(p);
    return state;
  }

  callTimings() {
    return { links: this.timings.list(), micMs: this.timings.micReadyMs() };
  }

  setScreen(video: MediaStreamTrack | null, audio: MediaStreamTrack | null) {
    if (this.screenVideo && this.screenVideo !== video) this.screenVideo.stop();
    if (this.screenAudio && this.screenAudio !== audio) this.screenAudio.stop();
    this.screenVideo = video;
    this.screenAudio = audio;
    this.applyTracks();
    this.tuneScreen();
    this.onChange();
  }

  screens() {
    return new Map(
      [...this.peers].filter(([, p]) => !p.lost && p.screen.getVideoTracks().length > 0).map(([id, p]) => [id, p.screen]),
    );
  }

  localScreen() {
    return this.screenVideo ? new MediaStream([this.screenVideo]) : null;
  }

  setScreenGain(peer: string, gain: number) {
    const p = this.peers.get(peer);
    if (p?.screenGain && this.ctx) p.screenGain.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.05);
  }

  talking() {
    return new Set([...this.peers].filter(([, p]) => !p.lost && p.voice.talking).map(([id]) => id));
  }

  outlined() {
    return new Set([...this.peers].filter(([, p]) => !p.lost && p.shown).map(([id]) => id));
  }

  selfTalking() {
    return this.selfVoice.talking;
  }

  close() {
    for (const id of [...this.peers.keys()]) this.drop(id);
    clearTimeout(this.drainTimer);
    this.drainTimer = undefined;
    this.rebuilds.clear();
    clearTimeout(this.switchTimer);
    this.switchTimer = undefined;
    this.voiceSwitch.clear();
    clearInterval(this.levelsTimer);
    this.levelsTimer = 0;
    this.stopMeter();
    this.audioTrack?.stop();
    this.videoTrack?.stop();
    this.screenVideo?.stop();
    this.screenAudio?.stop();
    this.audioTrack = this.videoTrack = this.screenVideo = this.screenAudio = null;
    clearTimeout(this.textTimer);
    this.textTimer = undefined;
    this.textAt = null;
    // Records still active end here without their console line; only links that end through `setLinks` get one.
    this.timings.clear();
  }

  // ------------------------------------------------------------ internals

  private audioContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      // Browsers keep audio paused until the page has seen a gesture.
      const resume = () => void this.ctx?.resume();
      window.addEventListener('pointerdown', resume, { once: true });
      window.addEventListener('keydown', resume, { once: true });
    }
    return this.ctx;
  }

  /** Tells `onTimings` about a record that is due, or (only with `debugTimings`) that some timing changed. */
  private timingsChanged(due: LinkTiming | null) {
    if (due || this.debugTimings) this.onTimings(due);
  }

  /** Only with `?calldebug`: redraws the readout and says what the browser granted. A failure here never reaches the microphone. */
  private showMic(track: MediaStreamTrack | null) {
    if (!this.debugTimings) return;
    try {
      if (typeof track?.getSettings === 'function') console.info('[calldebug] ' + formatMicGrant(track.getSettings()));
      this.timingsChanged(null);
    } catch (err) {
      console.warn('microphone debug output failed', err);
    }
  }

  /** Stamps one connect step, if this connection is still the person's current one. */
  private stamp(peer: Peer, step: TimingStep) {
    if (this.peers.get(peer.id) !== peer) return;
    if (step === 'sound') {
      // The first voice is in: no more reads for it.
      clearTimeout(peer.voiceTimer);
      peer.voiceTimer = undefined;
    }
    this.timingsChanged(this.timings.step(peer.id, step, performance.now()));
  }

  /** Arms the single timer for the earliest moment a tile's text is due; it only asks the panel to redraw. */
  private armTextTimer(textAt: number | null, now: number) {
    if (textAt === null) return;
    if (this.textTimer !== undefined && this.textAt !== null && this.textAt <= textAt) return;
    clearTimeout(this.textTimer);
    this.textAt = textAt;
    this.textTimer = window.setTimeout(() => {
      this.textTimer = undefined;
      this.textAt = null;
      this.onChange();
    }, Math.max(0, Math.ceil(textAt - now) + 1));
  }

  /**
   * Fallback for the first voice: some browsers never fire `unmute` on a remote voice track. It starts when a tile waits
   * for that voice (`tileState`), and then, once the connection is up and the voice slot's track has arrived, reads the
   * receiver's received bytes about once a second until the link has heard a voice (or been live). A person with no tile is
   * never read. One self re-arming timer per connection, never two reads at once, no time limit.
   */
  private armVoicePoll(peer: Peer) {
    if (peer.voiceTimer !== undefined || peer.voiceReading || !peer.voiceRx) return;
    const ice = peer.pc.iceConnectionState;
    if (ice !== 'connected' && ice !== 'completed') return;
    if (!this.voicePollWanted(peer)) return;
    peer.voiceTimer = window.setTimeout(() => void this.pollVoice(peer), VOICE_POLL_MS);
  }

  private voicePollWanted(peer: Peer): boolean {
    return this.peers.get(peer.id) === peer && typeof peer.voiceRx?.getStats === 'function' && this.timings.awaitsVoice(peer.id);
  }

  private async pollVoice(peer: Peer) {
    peer.voiceTimer = undefined;
    const rx = peer.voiceRx;
    if (!rx || !this.voicePollWanted(peer)) return;
    peer.voiceReading = true;
    try {
      const bytes = voiceBytes((await rx.getStats()).values());
      if (bytes > 0 && this.voicePollWanted(peer)) {
        this.stamp(peer, 'sound');
        this.onChange();
      }
    } catch {
      // a read that fails is ignored: it is tried again at the next second
    } finally {
      peer.voiceReading = false;
    }
    this.armVoicePoll(peer);
  }

  /** Only with `?calldebug`: whether the selected path is direct or goes through a relay. Read on every move to connected; the last read wins. */
  private async readRoute(peer: Peer) {
    let kind: RouteKind = 'unknown';
    try {
      const pc = peer.pc;
      if (typeof pc.getStats === 'function') kind = routeKind((await pc.getStats()).values());
    } catch {
      // no stats here: the route stays unknown
    }
    if (this.peers.get(peer.id) !== peer) return;
    this.timings.route(peer.id, kind);
    this.timingsChanged(null);
  }

  /**
   * Notices when a device ends by itself. Stopping a track ourselves does not fire `ended`, so this only
   * ever means the device went away (unplugged, or another app took it).
   */
  private watch(track: MediaStreamTrack | null, device: 'mic' | 'cam') {
    if (!track) return;
    track.onended = () => {
      if (device === 'mic' && this.audioTrack === track) {
        this.audioTrack = null;
        this.stopMeter();
      } else if (device === 'cam' && this.videoTrack === track) {
        this.videoTrack = null;
      } else {
        return; // an old track we had already replaced
      }
      this.applyTracks(); // the call carries on with whatever is left
      this.onDeviceLost(device);
      this.onChange();
    };
  }

  /** The camera for one peer: a pod neighbour who only overhears (ambient) gets an empty slot, as does a capped meeting. */
  private outgoingVideo(p: Peer) {
    return sendsCamera(this.kinds.get(p.id), this.videoAllowed) ? this.videoTrack : null;
  }

  private applyTracks() {
    for (const p of this.peers.values()) {
      void p.audioTx.sender.replaceTrack(this.audioTrack);
      void p.videoTx.sender.replaceTrack(this.outgoingVideo(p));
      this.applyScreen(p);
    }
  }

  /** Only people in your conversation get the screen; for anyone else the slots are empty. */
  private applyScreen(p: Peer) {
    const to = sendsScreen(this.kinds.get(p.id));
    void p.screenVideoTx.sender.replaceTrack(to ? this.screenVideo : null);
    void p.screenAudioTx.sender.replaceTrack(to ? this.screenAudio : null);
  }

  /**
   * Quality settings for the screen (research R5, R6): keep text sharp, split a fixed budget among viewers, and let voice
   * win when the line is tight. A browser that refuses a setting still shares.
   */
  private tuneScreen(only?: Peer) {
    if (!this.screenVideo) return;
    const viewers = [...this.peers.values()].filter((p) => this.kinds.get(p.id) === 'conversation');
    const bitrate = screenBitrate(viewers.length);
    for (const p of only ? viewers.filter((v) => v === only) : viewers) {
      this.setSenderParams(p.screenVideoTx.sender, { maxBitrate: bitrate, maxFramerate: 30 }, (params, enc) => {
        enc.priority = 'low';
        enc.networkPriority = 'low';
        params.degradationPreference = 'maintain-resolution';
      });
    }
  }

  /**
   * Applies encoding settings. If the browser refuses the whole set (it may not know `priority` or `degradationPreference`),
   * it retries with just the bitrate and frame rate, so the budget still holds. A browser that refuses both still shares.
   */
  private setSenderParams(
    sender: RTCRtpSender,
    core: { maxBitrate?: number; maxFramerate?: number },
    extra: (params: RTCRtpSendParameters, enc: RTCRtpEncodingParameters) => void,
  ) {
    const apply = (withExtra: boolean) => {
      const params = sender.getParameters();
      if (!params.encodings?.length) params.encodings = [{}];
      const enc = params.encodings[0];
      Object.assign(enc, core);
      if (withExtra) extra(params, enc);
      return sender.setParameters(params);
    };
    try {
      apply(true).catch(() => apply(false).catch(() => {}));
    } catch {
      try {
        apply(false).catch(() => {});
      } catch {
        // not supported here: the defaults are fine
      }
    }
  }

  /** Voice is the last thing to suffer when the connection is short of room. */
  private prioritizeVoice(peer: Peer) {
    this.setSenderParams(peer.audioTx.sender, {}, (_params, enc) => {
      enc.priority = 'high';
      enc.networkPriority = 'high';
    });
  }

  /** Screens are mostly text, so ask for VP9, then VP8 and H.264, ahead of the rest. */
  private preferCodecs(tx: RTCRtpTransceiver) {
    try {
      const codecs = RTCRtpReceiver.getCapabilities?.('video')?.codecs;
      if (!codecs || !tx.setCodecPreferences) return;
      const rank = (c: RTCRtpCodec) => {
        const i = ['video/vp9', 'video/vp8', 'video/h264'].indexOf(c.mimeType.toLowerCase());
        return i < 0 ? 3 : i;
      };
      tx.setCodecPreferences([...codecs].sort((a, b) => rank(a) - rank(b)));
    } catch {
      // keep the browser's own order
    }
  }

  /** Watches the microphone level, for the server's "speaking" flag and your own talking outline. */
  private startMeter() {
    if (this.meter || !this.audioTrack) return;
    const ctx = this.audioContext();
    const source = ctx.createMediaStreamSource(new MediaStream([this.audioTrack]));
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser); // not connected onward, so you never hear yourself
    const samples = new Uint8Array(analyser.fftSize);
    const speech = new VoiceDetector(SPEAKING);
    this.selfVoice.reset();
    const timer = window.setInterval(() => {
      analyser.getByteTimeDomainData(samples);
      const level = rmsLevel(samples);
      const now = performance.now();
      if (speech.update(level, now)) this.setSpeaking(speech.talking);
      if (this.selfVoice.update(level, now)) this.onChange(); // your own outline
    }, 100);
    this.meter = { timer, source };
  }

  private stopMeter() {
    if (!this.meter) return;
    clearInterval(this.meter.timer);
    this.meter.source.disconnect();
    this.meter = null;
    this.setSpeaking(false);
    if (this.selfVoice.talking) {
      this.selfVoice.reset();
      this.onChange();
    }
  }

  private setSpeaking(on: boolean) {
    if (on === this.speaking) return;
    this.speaking = on;
    this.onSpeaking(on);
  }

  /** Sends call-setup data for one connection, unless that connection was dropped meanwhile (a step after an `await`). */
  private send(peer: Peer, body: { description?: RTCSessionDescriptionInit | null; candidate?: RTCIceCandidateInit }) {
    if (this.peers.get(peer.id) !== peer) return;
    this.onSignalOut(peer.id, tagSignal(body, peer.gen, peer.remoteGen));
  }

  /**
   * Replaces a connection with a fresh one to the same person, same kind of link and same politeness. `answering` is for
   * following the other side's rebuild: the fresh connection waits for their offer like the polite side does.
   * Messages that still waited move to the fresh connection; the caller takes them there (`takeWaiting`).
   */
  private rebuild(id: string, opts: { answering: boolean }): Peer {
    const old = this.peers.get(id);
    if (!old) throw new Error(`no connection to rebuild for ${id}`);
    const kind = this.kinds.get(id);
    const waiting = old.waiting.splice(0);
    this.drop(id); // forgets the kind, which decides what camera and screen this person gets
    if (kind) this.kinds.set(id, kind);
    const fresh = this.open(id, old.polite, { answering: opts.answering, legacy: old.legacy, tagged: old.tagged, attempt: old.attempt });
    // The same linked person, so the same volume: a running call must not go silent until the next frame.
    fresh.gainTarget = old.gainTarget;
    fresh.waiting = waiting;
    this.timings.rebuilt(id, performance.now());
    this.onChange(); // the panel and the share stage pick up the new streams
    return fresh;
  }

  private open(id: string, polite: boolean, opts: { answering?: boolean; legacy?: boolean; tagged?: boolean; attempt?: number } = {}): Peer {
    const pc = new RTCPeerConnection({ iceServers: this.ice });
    const peer: Peer = {
      id,
      pc,
      polite,
      gen: makeGen(),
      tagged: opts.tagged ?? false,
      legacy: opts.legacy ?? false,
      answering: opts.answering ?? false,
      answerPending: false,
      attempt: opts.attempt ?? 0,
      wasConnected: false,
      restarted: false,
      offerRepeats: 0,
      makingOffer: false,
      ignoreOffer: false,
      offer: async () => {
        peer.offerTimer = undefined;
        try {
          peer.makingOffer = true;
          await pc.setLocalDescription();
          this.send(peer, { description: pc.localDescription });
          this.armOfferWatch(peer);
        } catch (err) {
          if (this.peers.get(id) === peer) console.warn('could not offer a call to', id, err);
        } finally {
          peer.makingOffer = false;
        }
      },
      waiting: [],
      stepping: false,
      // Both media slots always exist, so toggling the mic or camera never renegotiates.
      audioTx: pc.addTransceiver('audio', { direction: 'sendrecv' }),
      videoTx: pc.addTransceiver('video', { direction: 'sendrecv' }),
      screenVideoTx: pc.addTransceiver('video', { direction: 'sendrecv' }),
      screenAudioTx: pc.addTransceiver('audio', { direction: 'sendrecv' }),
      stream: new MediaStream(),
      screen: new MediaStream(),
      lost: false,
      voice: new VoiceDetector(HIGHLIGHT),
      heard: new VoiceDetector(HIGHLIGHT),
      gainTarget: 0,
      shown: false,
    };
    this.peers.set(id, peer);
    void peer.audioTx.sender.replaceTrack(this.audioTrack);
    void peer.videoTx.sender.replaceTrack(this.outgoingVideo(peer));
    this.applyScreen(peer);
    this.preferCodecs(peer.screenVideoTx);
    this.prioritizeVoice(peer);

    // Both sides add the same four slots and both want to offer at once. When the polite side's offer is rolled back, Chrome
    // answers the other offer with new slots instead of the ones it added, which leaves two sets and breaks the screen slots.
    // So the polite side waits to answer first, and offers on its own only if nothing arrives. A connection built to follow
    // the other side's rebuild waits the same way, whichever side it is.
    pc.onnegotiationneeded = () => {
      if ((polite || peer.answering) && !pc.remoteDescription) peer.offerTimer ??= window.setTimeout(() => void peer.offer(), FIRST_OFFER_WAIT_MS);
      else void peer.offer();
    };
    pc.onicecandidate = ({ candidate }) => {
      if (candidate) this.send(peer, { candidate });
    };
    pc.ontrack = ({ track, transceiver }) => {
      const slot = this.slotOf(peer, transceiver);
      if (slot === 2 || slot === 3) {
        peer.screen.addTrack(track);
        if (track.kind === 'audio') this.attachScreenAudio(peer);
        track.onmute = track.onunmute = () => this.onChange();
        this.onChange();
        return;
      }
      peer.stream.addTrack(track);
      if (track.kind === 'audio') this.attachAudio(peer);
      // Call timings: a remote track starts muted and unmutes on its first packets. Voice is slot 0, camera slot 1.
      const step: TimingStep | null = slot === 0 ? 'sound' : slot === 1 ? 'picture' : null;
      track.onmute = () => this.onChange();
      track.onunmute = () => {
        if (step) this.stamp(peer, step);
        this.onChange();
      };
      if (step && !track.muted) this.stamp(peer, step);
      if (slot === 0) {
        // `unmute` is the fast signal; the received bytes are the fallback for a browser that never fires it.
        peer.voiceRx = transceiver.receiver;
      }
      this.onChange();
    };
    pc.oniceconnectionstatechange = () => {
      const state = pc.iceConnectionState;
      if (state === 'failed') pc.restartIce();
      if (state === 'disconnected' || state === 'failed') {
        // Give a brief wobble a few seconds to recover before the person stops looking present.
        peer.lostTimer ??= window.setTimeout(() => {
          peer.lost = true;
          this.onChange();
        }, LOST_AFTER_MS);
        this.armWatchdog(peer);
      } else if (state === 'connected' || state === 'completed') {
        // It is up: the first check is no longer needed, and a later drop starts its own count.
        clearTimeout(peer.retryTimer);
        peer.retryTimer = undefined;
        this.rebuilds.remove(peer.id); // it came up while it waited its turn
        peer.wasConnected = true;
        peer.attempt = 0;
        peer.restarted = false;
        // An offer still unanswered when the path comes back may have been lost while it was down, and the offer watch gave up
        // while it was: look at it again, or this call waits for an answer for good (does nothing if a watch is already set).
        if (pc.signalingState === 'have-local-offer') this.armOfferWatch(peer);
        // Settings made before the connection was negotiated may not have taken: set them again once it is up.
        if (!peer.tuned) {
          peer.tuned = true;
          this.prioritizeVoice(peer);
          this.tuneScreen(peer);
        }
        clearTimeout(peer.lostTimer);
        peer.lostTimer = undefined;
        peer.lost = false;
      }
      this.onChange();
    };
    // Call timings (listen-only, after the handlers above): the path is found at ICE connected, the connection is up once
    // its DTLS is done. The route is read only with the debug flag. The original handler runs first, and the taps never
    // let a failure reach the call.
    const iceHandler = pc.oniceconnectionstatechange;
    pc.oniceconnectionstatechange = (e) => {
      iceHandler?.call(pc, e);
      try {
        const ice = pc.iceConnectionState;
        if (ice === 'connected' || ice === 'completed') {
          this.stamp(peer, 'path');
        }
      } catch (err) {
        console.warn('call timing step failed', err);
      }
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState !== 'connected') return;
      this.stamp(peer, 'up');
      if (this.debugTimings) void this.readRoute(peer);
    };
    this.armWatchdog(peer);
    return peer;
  }

  /**
   * Only the offering (impolite) side looks after a call that does not come up; the polite side follows its rebuilds. The
   * check runs after 6 s, then 12, 24 and 24 s, and stops after 4 tries.
   */
  private armWatchdog(peer: Peer) {
    if (peer.polite || peer.retryTimer !== undefined) return;
    peer.retryTimer = window.setTimeout(() => this.watchdog(peer), retryDelay(peer.attempt, Math.random()));
  }

  private watchdog(peer: Peer) {
    peer.retryTimer = undefined;
    if (this.peers.get(peer.id) !== peer) return;
    const step = watchdogStep({
      ice: peer.pc.iceConnectionState,
      polite: peer.polite,
      attempt: peer.attempt,
      wasConnected: peer.wasConnected,
      restarted: peer.restarted,
      hasRemote: !!peer.pc.remoteDescription,
      legacy: peer.legacy,
    });
    if (step === 'ok') {
      peer.attempt = 0;
      peer.restarted = false;
    } else if (step === 'restart') {
      peer.restarted = true;
      peer.attempt++;
      peer.pc.restartIce();
      this.armWatchdog(peer);
    } else if (step === 'rebuild') {
      this.rebuilds.push(peer.id);
      this.drainRebuilds();
    }
  }

  /**
   * An offer on a call that is already up (its own tracks, an ICE restart) can be lost like any message, and nothing else
   * looks at it: the connection stays up, so the connect watchdog is quiet. If it is still unanswered after the usual wait,
   * send the very same offer again: no new tag and no rollback, so the other side answers it as it answers any offer.
   * Before the call is up, or before there is a remote description, the connect watchdog and the follow rules own the recovery.
   */
  private armOfferWatch(peer: Peer) {
    if (peer.offerWatch !== undefined) return;
    peer.offerWatch = window.setTimeout(() => {
      peer.offerWatch = undefined;
      if (this.peers.get(peer.id) !== peer) return;
      const pc = peer.pc;
      if (pc.signalingState !== 'have-local-offer') {
        peer.offerRepeats = 0;
        return;
      }
      const up = pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed';
      if (!up || !pc.remoteDescription || peer.offerRepeats >= MAX_REBUILDS) return;
      peer.offerRepeats++;
      this.send(peer, { description: pc.localDescription });
      this.armOfferWatch(peer);
    }, retryDelay(peer.offerRepeats, Math.random()));
  }

  private drainRebuilds() {
    if (this.drainTimer !== undefined) return;
    const run = () => {
      this.drainTimer = undefined;
      for (const id of this.rebuilds.due(Date.now())) {
        const peer = this.peers.get(id);
        if (!peer) continue;
        // It may have connected while it waited: look again before closing a call that works.
        const ice = peer.pc.iceConnectionState;
        if (ice === 'connected' || ice === 'completed') continue;
        peer.attempt++;
        void this.takeWaiting(this.rebuild(id, { answering: false }));
      }
      if (this.rebuilds.size > 0) this.drainTimer = window.setTimeout(run, 250);
    };
    this.drainTimer = window.setTimeout(run, 0);
  }

  private attachAudio(peer: Peer) {
    if (peer.source) return;
    // Chromium only feeds a remote stream into Web Audio if it is also attached to a media element.
    const el = new Audio();
    el.muted = true;
    el.srcObject = peer.stream;
    void el.play().catch(() => {}); // muted, so no autoplay block; it only has to be running
    peer.audioEl = el;
    const ctx = this.audioContext();
    peer.source = ctx.createMediaStreamSource(peer.stream);
    peer.gain = ctx.createGain();
    // The volume last asked for, so a connection that comes up while no frame runs (hidden tab, build mode) is heard.
    // 0 is for a connection nobody asked a volume for.
    peer.gain.gain.value = peer.gainTarget;
    // This analyser sits after the volume: it measures what you hear, and jam ducking reads it.
    peer.analyser = ctx.createAnalyser();
    peer.analyser.fftSize = 512;
    peer.samples = new Uint8Array(peer.analyser.fftSize);
    peer.source.connect(peer.gain).connect(peer.analyser).connect(ctx.destination);
    // The call tile outline measures before the volume (so distance does not make a voice look quiet) and shows only
    // while you can hear them. Not connected onward, like the self meter.
    peer.heardAnalyser = ctx.createAnalyser();
    peer.heardAnalyser.fftSize = 512;
    peer.heardSamples = new Uint8Array(peer.heardAnalyser.fftSize);
    peer.source.connect(peer.heardAnalyser);
    this.watchLevels();
  }

  /**
   * Which of the other side's four slots (0 voice, 1 camera, 2 screen video, 3 screen audio) a transceiver is.
   * Chrome does not reuse the slots we added when it answers an offer, it makes new ones in the offer's order; so the
   * slot is the new transceiver's place among the ones we did not add. A browser that reuses ours is matched directly.
   */
  private slotOf(peer: Peer, tx: RTCRtpTransceiver): number {
    const own = [peer.audioTx, peer.videoTx, peer.screenVideoTx, peer.screenAudioTx];
    const mine = own.indexOf(tx);
    if (mine >= 0) return mine;
    return peer.pc.getTransceivers().filter((t) => !own.includes(t)).indexOf(tx);
  }

  private attachScreenAudio(peer: Peer) {
    if (peer.screenSource) return;
    // The same Chromium quirk as for voices: the stream must also sit in a media element for Web Audio to hear it.
    const el = new Audio();
    el.muted = true;
    el.srcObject = peer.screen;
    void el.play().catch(() => {});
    peer.screenEl = el;
    const ctx = this.audioContext();
    peer.screenSource = ctx.createMediaStreamSource(peer.screen);
    peer.screenGain = ctx.createGain();
    // No distance volume and no analyser: a shared screen is heard at the same level wherever you stand.
    peer.screenSource.connect(peer.screenGain).connect(ctx.destination);
  }

  /** One loop, ten times a second, reads every peer's level and updates who is talking. */
  private watchLevels() {
    if (this.levelsTimer) return;
    this.levelsTimer = window.setInterval(() => {
      const now = performance.now();
      let changed = false;
      for (const p of this.peers.values()) {
        if (!p.analyser || !p.samples) continue;
        p.analyser.getByteTimeDomainData(p.samples);
        if (p.voice.update(rmsLevel(p.samples), now)) changed = true;
        if (p.heardAnalyser && p.heardSamples) {
          p.heardAnalyser.getByteTimeDomainData(p.heardSamples);
          p.heard.update(rmsLevel(p.heardSamples), now);
        }
        // Also catches the volume crossing the floor while they talk.
        const shown = heardTalking(p.heard.talking, p.gainTarget);
        if (shown !== p.shown) {
          p.shown = shown;
          changed = true;
        }
      }
      if (changed) this.onChange();
    }, 100);
  }

  private drop(id: string) {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    for (const w of peer.waiting.splice(0)) w.done(); // thrown away: they were for this link
    clearTimeout(peer.lostTimer);
    clearTimeout(peer.offerTimer);
    clearTimeout(peer.retryTimer);
    clearTimeout(peer.offerWatch);
    clearTimeout(peer.voiceTimer);
    peer.voiceTimer = undefined;
    this.rebuilds.remove(id);
    this.voiceSwitch.forget(id);
    if (this.voiceSwitch.size === 0) {
      clearTimeout(this.switchTimer);
      this.switchTimer = undefined;
    }
    peer.pc.onnegotiationneeded = peer.pc.onicecandidate = peer.pc.ontrack = peer.pc.oniceconnectionstatechange = peer.pc.onconnectionstatechange = null;
    peer.pc.close();
    peer.source?.disconnect();
    peer.gain?.disconnect();
    peer.analyser?.disconnect();
    peer.heardAnalyser?.disconnect();
    peer.screenSource?.disconnect();
    peer.screenGain?.disconnect();
    if (peer.screenEl) peer.screenEl.srcObject = null;
    this.kinds.delete(id);
    if (![...this.peers.values()].some((p) => p.analyser)) {
      clearInterval(this.levelsTimer);
      this.levelsTimer = 0;
    }
    if (peer.audioEl) peer.audioEl.srcObject = null;
  }
}
