import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, WebSocket, type RawData } from 'ws';
import os from 'node:os';
import { currentCatalog, setCustomObjects, setStudioItems } from '../shared/catalog';
import {
  AREAS, MAP_H, MAP_W, SPAWN, areaAt, areaById, deskAt, deskById, getWorld, isBlocking, nearestFreeTile, nearestFreeTileNear, setWorld, validateOffice,
} from '../shared/map';
import { compileWorld } from '../shared/world';
import type { ClientMsg, ItemInfo, Look, PlayerState, PlayerStatus, ReservationsWelcome, ReserveRefusal, ServerMsg } from '../shared/protocol';
import { isMemberId, isUuid } from '../shared/member';
import { LINK_DWELL_MS, positionContext } from '../shared/proximity';
import { INK_RATE_MSGS, INK_RATE_POINTS, validateInk, validateInkAllow, validateInkClear } from '../shared/ink';
import { shareKeeps, validateShareMsg, type SharePlace } from '../shared/screen-share';
import { awayText, cleanStatus, devicesOff, shownStatus } from '../shared/status';
import { handleApi, type ApiContext } from './api';
import { clientAddress, type TrustProxy } from './client-address';
import { cleanName } from './clean-name';
import { who } from './log-format';
import { LayoutStore, type StartOffice } from './layout-store';
import { ObjectsStore } from './objects';
import { Helper, type Drafter } from './helper';
import { ItemsStore } from './items';
import { pinnedVersions } from '../shared/items-edit';
import { CART_PER_SECOND } from '../shared/cart';
import { JUMP_COOLDOWN_MS } from '../shared/jump';
import { LinkEngine } from './links';
import { MatchEngine } from './arena';
import { DESK_LOOK_MESSAGES, clampDeskLook, validateDeskLook, type DeskLookError, type LookDesk } from '../shared/desk-look';
import { seasonOf } from '../shared/season';
import { JamEngine, REFUSALS, type JamTimings, type TitleLookup } from './jam';
import { PointingEngine, type PointingTimings } from './pointing';
import { PointingStore } from './pointing-store';
import { DEFAULT_APPS, readReserve, type ReservationApp } from '../shared/reservations';
import { ReservationBoard, ReservationStore, bookingFirstName } from './reservations';
import { boardIdentity } from './board';
import { REFUSAL_TEXT as POINTING_REFUSAL_TEXT } from '../shared/pointing';
import type { Timings } from '../shared/arena';
import { freshAllowance, spendAllowance, type Allowance } from '../shared/movement';
import { ShareRegistry } from './shares';
import { OfficeState } from './office';
import { loadQuake, quakeRoute } from './quake';
import { loadSprites, noSprites, validateAvatarChoice } from './sprites';
import { StateStore, loadState, refuseNewerState } from './store';
import { loadCharacter } from './characters';
import { Cooldown, RateWindow, type Limit } from './rate';
import { safetyHeaders } from './safety-headers';
import { DEFAULT_LOOK, validateLook } from '../shared/wardrobe';
import { COMPANION_MESSAGES, Trail, type CompanionError } from '../shared/pets';
import { CompanionBook, type PlantChange } from './companions';
import { originAllowed } from './origin';
import { relayIce, type TurnConfig } from './turn';
import { renderPage, stripPrefix } from './page';
import { appRoles, isOpenPath, meAnswer, overStay, SIGNED_OUT_CLOSE, type Identity, type SignInConfig } from './sign-in';
import type { SignInRuntime } from './oidc';

export { cleanName };

export interface ServerOptions {
  port: number;
  /** Where the built client lives; only used in production. */
  distDir?: string;
  /** Persistent state (desk claims etc). */
  dataDir?: string;
  spritesDir?: string;
  /** The office a data folder without one starts with (default `default`); an office that exists is never touched. */
  startOffice?: StartOffice;
  /** The folder `npm run quake:setup` filled. Unset, missing or empty: the game is not installed. */
  quakeDir?: string;
  /** Opening the app with ?admin=<token> grants the admin role. Empty disables it. */
  adminToken?: string;
  ice?: { urls: string | string[]; username?: string; credential?: string }[];
  /**
   * TURN_SECRET's relay: every welcome adds one fresh time-limited login for it after `ice` (server/turn.ts), and every
   * half of its lifetime each page is sent a new one.
   */
  turn?: TurnConfig;
  /** How often links are recomputed regardless of movement. */
  tickMs?: number;
  /**
   * Moves within the same area and desk, and changes of who is talking, recompute links at most once per this many ms
   * (the first at once, the rest together at the end of the window). Default 50; 0 recomputes on every one.
   */
  linkCoalesceMs?: number;
  /** How long a new open-floor pair waits before it links. Default `LINK_DWELL_MS`; 0 links at once, as before. */
  linkDwellMs?: number;
  /** The link rules' clock, in ms; tests drive it. Default `performance.now`. */
  linkNow?: () => number;
  /** Most custom-object uploads one member may make in a minute. Default 10. */
  uploadsPerMinute?: number;
  /** Least time between one member's publishes. Default 2 s. */
  publishCooldownMs?: number;
  /** Least time between one member's draft saves. Default 0.5 s. */
  draftCooldownMs?: number;
  /** The service the item helper asks for drafts; none means the helper is unavailable. */
  drafter?: Drafter;
  /** How long the helper waits for an answer. Default 60 s. */
  helperTimeoutMs?: number;
  /** Most item saves one member may make in a minute. Default 20. */
  itemSavesPerMinute?: number;
  /** Least time between one member's studio draft saves. Default 1 s. */
  studioDraftCooldownMs?: number;
  /** Least time between one member's knocks. Default 5 s. */
  knockCooldownMs?: number;
  /** Least time between two desk invitations to the same guest from one member. Default 5 s. */
  inviteCooldownMs?: number;
  /** Least time between two rings of the same person. Default 5 s. */
  ringCooldownMs?: number;
  /** Least time between two waves at the same person. Default 2 s. */
  waveCooldownMs?: number;
  /** How often idle connections are pinged. One that misses a whole round is dropped, so a dead one goes within twice this. */
  pingMs?: number;
  /** Phase lengths for Office Arena; tests shorten them. */
  arenaTimings?: Timings;
  /** Web origins allowed to connect besides the office's own address (ALLOWED_ORIGINS, for a proxy that rewrites Host). */
  allowedOrigins?: string[];
  /** Fixed team spawn points for Office Arena, instead of ones worked out from the layout. For tests. */
  arenaSpawns?: Record<'blue' | 'orange', { x: number; y: number }[]>;
  /** How often Jam Rooms are ticked and how long the gap between songs is; tests shorten both. */
  jamTimings?: JamTimings;
  /** Looks up a song's title; tests replace it so nothing touches the network. */
  jamLookup?: TitleLookup;
  /** The clock Jam Rooms use, in ms; tests drive it. */
  jamNow?: () => number;
  /** How often Pointing Rooms are ticked; tests shorten it. */
  pointingTimings?: PointingTimings;
  /** The clock Pointing Rooms use, in ms; tests drive it. */
  pointingNow?: () => number;
  /** What the reservation board offers (RESERVATION_APPS); undefined = the six by default, null = the board is off. */
  reservationApps?: ReservationApp[] | null;
  /** The clock the reservation board uses, in ms; tests drive it. Default the office's clock (OFFICE_FAKE_DATE moves it). */
  reservationsNow?: () => number;
  /** How often ended bookings are dropped from the reservation board; tests shorten it. Default 60 s. */
  reservationsSweepMs?: number;
  /** The office's clock: where it starts (default: now) and which hemisphere the seasons follow. */
  clock?: { startAt?: number; hemisphere?: 'north' | 'south'; now?: () => number; seasonCheckMs?: number };
  /**
   * Outside a match, refuse a move longer than the distance allowance (shared/movement.ts). Default on. The wall check
   * has no switch. The shared test helper turns this off, since most tests stand people where they need them with a jump.
   */
  moveSpeedCheck?: boolean;
  /** The office's version, shown by `/health` (package.json `version` in production). Default `0.0.0`. */
  version?: string;
  /** The build's commit, shown by `/health` as `commit` (APP_REVISION). Default `unknown`. */
  revision?: string;
  /** TRUST_PROXY: the proxies whose X-Forwarded-For counts for the per-address limit. Default off (the peer address). */
  trustProxy?: TrustProxy;
  /** Character lookups per address and minute on the join screen. Default 300. */
  characterIpPerMinute?: number;
  /** LOG_NAMES: join, leave and flood lines carry display names (default) or ids only. */
  logNames?: boolean;
  /**
   * SIGN_IN: who people are comes from a signed cookie (`oidc`; README, Signing in) or from the token a company portal
   * sends with every request (`portal`; server/portal.ts). Unset = off, today's behaviour.
   */
  signIn?: SignInConfig & { now?: () => number; answerWaitMs?: number; /** How often pages past the longest stay are looked for. Default 60 s. */ sweepMs?: number };
  /** Loads the sign-in module; tests replace it. Only called when `signIn` is set to `oidc`. */
  signInLoader?: () => Promise<typeof import('./oidc')>;
  /** The same for `portal`. */
  portalLoader?: () => Promise<typeof import('./portal')>;
  /** PUBLIC_URL: when it is https, every answer also carries HSTS (server/safety-headers.ts). */
  publicUrl?: string;
  /** FRAME_ANCESTORS: origins besides the office itself that may show it in a frame. Default none. */
  frameAncestors?: string[];
  /** MAX_SOCKETS: all open sockets; one more is refused with 503. Default 500. */
  maxSockets?: number;
  /** MAX_SOCKETS_PER_ADDRESS: open sockets from one client address (as `trustProxy` reads it); one more is refused with 429. Default 100. */
  maxSocketsPerAddress?: number;
}

export interface RunningServer {
  port: number;
  /** The office this start put in a data folder that had none; undefined when there was already one. */
  startedWith?: StartOffice;
  /** How long recomputing everyone's links takes, for load checks. */
  linkStats(): { lastMs: number; peakMs: number };
  /** How many moves were refused since the start, by reason: into a wall or furniture, or too far for the time. */
  moveStats(): { wall: number; speed: number };
  /** Pointing Rooms: how long the last and the slowest clock run took, snapshot board texts built, live sessions. */
  pointingStats(): { lastTickMs: number; peakTickMs: number; boardBuilds: number; sessions: number };
  /** Board-only pages (protocol.ts `board`) connected now; for tests that a closed one leaves nothing behind. */
  boardStats(): { open: number };
  close(): Promise<void>;
}

/** The pages besides the office's own, by the address they answer at, and their file in the build. */
const PAGE_ROUTES: Record<string, string> = {
  '/reservations': 'reservations.html',
  '/reservations/': 'reservations.html',
  '/reservations.html': 'reservations.html',
};

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

/**
 * Call-setup frames bigger than this are dropped. With the voice, camera and screen slots one SDP is about 16 KB in Chrome,
 * and about 26 KB when both sides offer at once, so the limit leaves room (the socket's own limit is 64 KB).
 */
/**
 * One call-setup message may be this big: a Chrome offer with four media slots is about 16 KB, and 26 KB when both sides offer.
 * With the socket's own 64 KB limit this bounds what one connection can make the server relay.
 */
const MAX_RTC_BYTES = 48 * 1024;
/** A refused socket behind a portal is cut this long after its goodbye, and at most this many wait at once. */
const REFUSED_GRACE_MS = 2000;
const MAX_REFUSED = 20;
const NOT_SIGNED_IN_PAGE = "You're not signed in. Open the office from the portal to sign in.";
const CANNOT_CHECK_PAGE = "Shyft sign-in can't be reached right now. Try again in a minute.";
/** On close, how long pages get to answer the goodbye before they are cut (well inside the 10 s the process allows). */
const CLOSE_GRACE_MS = 2000;
/** A frame's size on the wire, in bytes: the size and weight limits count these, not decoded characters. */
const frameBytes = (raw: RawData) =>
  Array.isArray(raw) ? raw.reduce((n, b) => n + b.length, 0) : raw instanceof ArrayBuffer ? raw.byteLength : raw.length;
/** Per connection, per second. */
const PER_SECOND = {
  /** Call setup: someone joining a 50-person meeting sends an answer and a dozen candidates to each, about 650 in the first second. The size limit is the real guard. */
  rtc: { count: 1000, weight: 1024 * 1024 },
  /**
   * Call setup from one sender to one receiver, so a linked person cannot flood one neighbour with offers. Joining a room is
   * one answer and about 12 candidates per person, far below this. Keyed `rtcPair:<from>><to>`; expired keys are swept.
   */
  rtcPair: { count: 100, weight: 256 * 1024 },
  /** Character changes: each is a broadcast and a save. */
  avatar: { count: 4 },
  /** Starting, stopping or resizing a screen share. */
  share: { count: 4 },
  /** Pen ink (weight is points). */
  ink: { count: INK_RATE_MSGS, weight: INK_RATE_POINTS },
  /** Office Arena controls and purchases; a shot is limited by its gear's fire rate instead. */
  arena: { count: 10 },
  fire: { count: 30 },
  /** Getting into a go-cart or putting it away: each tells everyone. */
  cart: { count: CART_PER_SECOND },
  /** Status preferences. */
  statusPrefs: { count: 4 },
  /** Adopting, changing or placing a pet or plant: each is a broadcast and a save. */
  companion: { count: 4 },
  /** Moves: the browser and the load bots send about 15 a second; each is a broadcast and a link update. */
  move: { count: 60 },
  /** Chat lines (there is a per-minute limit as well, CHAT_PER_MINUTE). */
  chat: { count: 5 },
  /** Claiming, releasing, locking or unlocking a desk: each tells everyone. */
  desk: { count: 4 },
  /** Desk invitations, to anyone (the same guest also waits inviteCooldownMs). */
  deskInvite: { count: 2 },
  /** Status changes. */
  status: { count: 4 },
  /** Mic, camera and speaking changes. */
  media: { count: 20 },
  /** Rings and waves, to anyone (the same person also has a cooldown). */
  ring: { count: 1 },
  wave: { count: 2 },
  /** Every message type without a line of its own. */
  other: { count: 20 },
} satisfies Record<string, Limit>;
/** The answer to a chat line from a connection whose place is not known yet (see `Conn.arrived`). */
const NOT_ARRIVED = 'Still connecting. Send that again in a moment.';
/** Most chat lines from one connection in a minute. */
const CHAT_PER_MINUTE: Limit = { count: 60 };
/** Most reservation requests (books and cancels, answered or refused) from one member in a minute. */
const RESERVE_PER_MINUTE: Limit = { count: 30 };

/**
 * Which PER_SECOND line each message type is counted against before it is handled. Kinds with a limit of their own in their
 * handler that still answer every message (a refusal, an error) count as `other` too, so the answers are limited as well;
 * null only for kinds whose own limit drops silently. A type missing here (a new one, or junk) counts as `other`.
 */
const FLOOD_LIMIT: Record<ClientMsg['t'], keyof typeof PER_SECOND | null> = {
  join: null,
  board: null, // a board connection is counted against its own line in its own branch of handle()
  state: 'move',
  chat: 'chat',
  desk: 'desk',
  deskInvite: 'deskInvite',
  status: 'status',
  media: 'media',
  ring: 'other', // and 1 a second in its handler, after the per-person cooldown has given its answer
  wave: 'wave',
  walkToDesk: 'other',
  admit: 'other',
  ringReply: 'other',
  admin: 'other',
  knock: 'other',
  jump: null,
  cart: 'other', // and CART_PER_SECOND in its handler, which answers with how things stand
  deskLook: 'other',
  statusPrefs: null,
  avatar: null,
  share: null,
  arena: null,
  fire: null,
  buy: null,
  jam: 'other',
  jamTrack: 'other',
  jamFail: 'other',
  pointing: 'other', // and per minute in its handler (POINTING_LIMITS)
  ink: null,
  inkClear: null,
  inkAllow: null,
  pet: 'other',
  plant: 'other',
  care: 'other',
  reserve: 'other',
  rtc: null,
};

const cleanLook = (l: unknown): Look => validateLook(l, DEFAULT_LOOK);
const num = (v: unknown, lo: number, hi: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

/** Which page a connection belongs to, and which of that page's connections it is (protocol.ts, `join`). */
interface PageKey {
  key: string;
  attempt: number;
}
/** The page a join names. The key and the count only mean something together: with either one missing or wrong there is none. */
const pageKey = (page: unknown, pageTry: unknown): PageKey | null =>
  isUuid(page) && Number.isSafeInteger(pageTry) && (pageTry as number) >= 1 ? { key: page.toLowerCase(), attempt: pageTry as number } : null;

/**
 * A board-only page's connection (protocol.ts `board`). It is never a person in the office: it lives in `boards` only,
 * never in `conns`, `byId` or `sessions`, so no office fan-out can reach it. It gets its `boardWelcome` and the board's
 * own frames (`broadcastBoard`), and may send only `reserve`.
 */
interface BoardConn {
  ws: WebSocket;
  memberId: string;
  /** The first name its bookings show. */
  name: string;
  /** No member id: may look, may not book. */
  guest: boolean;
  /** `b<n>`: its per-second flood keys, since it has no player id. */
  floodKey: string;
}

/** Who a `reserve` comes from, an office connection or a board page: the owner and name always from the connection. */
interface Booker {
  ws: WebSocket;
  memberId: string;
  name: string;
  /** The per-minute key it is counted under: one per member, shared by the office and the page. */
  floodKey: string;
  /** How the log names it. */
  label: string;
}
/** The per-minute reservation key of a member. */
const reserveKey = (memberId: string) => `reserve:${memberId}`;

interface Conn {
  ws: WebSocket;
  p: PlayerState;
  isAdmin: boolean;
  /** Token this connection sends to the HTTP API. */
  session: string;
  /** How far this person may still move, in a match or not (re-anchored at every move the server makes). */
  allowance: Allowance;
  /** Whether the connection has made its first real move: that one is a placement (a reconnect keeps its spot). */
  placed: boolean;
  /**
   * Whether the server knows where this person is: it has accepted a first place from this connection, or put them
   * somewhere itself for a match. Until then they stand where the server put a newcomer, which need not be where their
   * page shows them, so they are in no call and their chat lines are refused: a line typed inside a private room must not
   * be read from the spawn point by the whole office.
   */
  arrived: boolean;
  /** The page this connection belongs to, when its join named one. Never passed on, saved or logged. */
  page: PageKey | null;
  /** Places the server has just sent this person to (desk walk, ring): the browser's move there is a placement. */
  sentTo: { x: number; y: number; until: number }[];
  /** The status the member set (or Available). Automatic rules never change it; `p.status` is what everyone sees. */
  chosen: PlayerStatus;
  /** Show Available as In a meeting while in one (the member's setting). */
  autoMeeting: boolean;
  /** Whether the member is in a meeting right now, as of the last tick. */
  inMeeting: boolean;
  /** Where this person has just walked: their pet follows it (feature 014). */
  trail: Trail;
}

/**
 * Wraps a timer's or a handler's body: an error thrown in it is logged with where it came from and the office keeps
 * going (thrown from a timer it would otherwise stop the server for everyone).
 */
function guarded<A extends unknown[]>(source: string, fn: (...args: A) => void): (...args: A) => void {
  return (...args) => {
    try {
      fn(...args);
    } catch (err) {
      console.error(`${source} failed:`, err);
    }
  };
}

export function startServer(opts: ServerOptions): Promise<RunningServer> {
  const distDir = opts.distDir ?? path.resolve(import.meta.dirname, '../dist');
  const ice = opts.ice ?? [{ urls: 'stun:stun.l.google.com:19302' }];
  /** The list for one page. With a relay secret each call makes a new login, so a list is never sent to two pages. */
  const iceList = () => (opts.turn ? [...ice, relayIce(opts.turn, Date.now())] : ice);

  let sprites = opts.spritesDir ? loadSprites(opts.spritesDir) : noSprites();
  const serveQuake = quakeRoute(opts.quakeDir ? loadQuake(opts.quakeDir) : null, opts.frameAncestors ?? []);
  const startedAt = Date.now();
  const logNames = opts.logNames ?? true;
  /** Set as the first step of close(): the office is stopping and takes no new work. */
  let draining = false;

  /**
   * `/health` (the process answers) and `/ready` (it takes new people; 503 once it is stopping), for the container
   * platform's probes. Read from memory only, never cached.
   */
  function serveProbe(name: 'health' | 'ready', req: http.IncomingMessage, res: http.ServerResponse) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' }).end();
      return;
    }
    const body =
      name === 'health'
        ? { ok: true, version: opts.version ?? '0.0.0', commit: opts.revision ?? 'unknown', uptime_s: Math.floor((Date.now() - startedAt) / 1000) }
        : draining
          ? { ok: false, draining: true }
          : { ok: true };
    res.writeHead(name === 'ready' && draining ? 503 : 200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify(body));
  }

  /** Serves the sprite index, valid sheets, the guide template and the format doc. Nothing else. */
  function serveSprites(name: string, res: http.ServerResponse) {
    const send = (type: string, body: Buffer | string) => {
      res.writeHead(200, { 'content-type': type, 'cache-control': portal ? 'private, no-cache' : 'no-cache' }).end(body);
    };
    if (name === 'index.json') return send('application/json', JSON.stringify(sprites.index));
    if (name === 'template.png' || name === 'FORMAT.md') {
      const file = opts.spritesDir ? path.join(opts.spritesDir, name) : '';
      if (file && fs.existsSync(file)) return send(name.endsWith('.png') ? 'image/png' : 'text/markdown; charset=utf-8', fs.readFileSync(file));
    } else {
      const m = /^([a-z0-9-]+)\.png$/.exec(name);
      const bytes = m && sprites.files.get(m[1]);
      if (bytes) return send('image/png', bytes);
    }
    res.writeHead(404).end();
  }

  /** Serves the sheets of validated custom objects. The version in the URL changes when a sheet does, so they cache for long. */
  function serveObjects(name: string, res: http.ServerResponse) {
    const m = /^([a-z0-9-]+)\.png$/.exec(name);
    const bytes = m && objects.file(m[1]);
    if (!bytes) {
      res.writeHead(404).end();
      return;
    }
    // With sign-in on they sit behind it, so no shared cache may keep them.
    const cache = `${signIn ? 'private' : 'public'}, max-age=31536000, immutable`;
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': cache }).end(bytes);
  }

  /** Set before the server listens, and only when sign-in is on (server/oidc.ts is loaded only then). */
  let signIn: SignInRuntime | undefined;
  /** Who a socket is, from the upgrade request's cookie, while sign-in is on. */
  const upgradeIds = new WeakMap<http.IncomingMessage, Identity>();
  const socketIds = new WeakMap<WebSocket, Identity>();
  /** Behind a portal: its settings, and the office's path there. The path comes from the setting, never from a header. */
  const portal = opts.signIn?.mode === 'portal' ? opts.signIn : undefined;
  const prefix = portal ? `/apps/${portal.slug}` : '';
  // No HSTS behind a portal: the header would speak for the portal's address and every other app on it.
  const safety = Object.entries(safetyHeaders({ publicUrl: portal ? undefined : opts.publicUrl, frameAncestors: opts.frameAncestors ?? [] }));

  // Serves the built client in production; during development Vite serves it.
  const server = http.createServer((req, res) => {
    // First, so every answer has them: files, the API, the probes and errors alike.
    for (const [name, value] of safety) res.setHeader(name, value);
    req.url = stripPrefix(req.url ?? '/', prefix);
    answer(res, () => serveHttp(req, res));
  });

  /** One bad request must never take the office down for everyone. */
  function answer(res: http.ServerResponse, serve: () => void) {
    try {
      serve();
    } catch (err) {
      console.warn('http request failed:', (err as Error).message);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  }

  function serveHttp(req: http.IncomingMessage, res: http.ServerResponse) {
    let urlPath: string;
    try {
      urlPath = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    } catch {
      res.writeHead(400).end(); // malformed percent-encoding
      return;
    }
    // Before every other route: the page fallback below answers any path.
    if (urlPath === '/health' || urlPath === '/ready') return serveProbe(urlPath === '/health' ? 'health' : 'ready', req, res);
    if (portal && urlPath === '/.well-known/app-roles') return serveAppRoles(req, res);
    if (!signIn?.prepare) return serveKnown(req, res, urlPath);
    // Behind a portal everything else needs its token, the page and its files too. Checking it may wait for the
    // portal's keys; from then on this request's person is a lookup.
    void signIn.prepare(req).then((check) => {
      if (res.destroyed) return; // gone while it was checked
      answer(res, () => (check === 'ok' ? serveKnown(req, res, urlPath) : refuseHttp(req, res, urlPath, check)));
    });
  }

  function serveAppRoles(req: http.IncomingMessage, res: http.ServerResponse) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405, { allow: 'GET, HEAD' }).end();
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify(appRoles(portal!.slug, portal!.adminRole)));
  }

  /** Behind a portal: no good token (401), or one that cannot be checked now (503, so nobody is told to sign in again). */
  function refuseHttp(req: http.IncomingMessage, res: http.ServerResponse, urlPath: string, check: 'refused' | 'unavailable') {
    const status = check === 'refused' ? 401 : 503;
    const forPage = isOpenPath(urlPath) && urlPath !== '/api/me';
    const body = forPage
      ? check === 'refused' ? NOT_SIGNED_IN_PAGE : CANNOT_CHECK_PAGE
      : JSON.stringify(check === 'unavailable' ? { error: 'sign-in-unavailable' } : urlPath === '/api/me' ? meAnswer('on', null, undefined).body : { error: 'signed-out' });
    res.writeHead(status, { 'content-type': forPage ? 'text/plain; charset=utf-8' : 'application/json', 'cache-control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  /** A built page (the office's or the board's), with its addresses and sign-in filled in; always checked for a new version. */
  function servePage(file: string, res: http.ServerResponse) {
    fs.readFile(file, 'utf8', (err, html) => {
      if (err) return void res.destroy();
      res
        .writeHead(200, { 'content-type': MIME['.html'], 'cache-control': portal ? 'private, no-cache' : 'no-cache' })
        .end(renderPage(html, prefix, opts.signIn?.mode ?? ''));
    });
  }

  /** Every route but the open ones above. */
  function serveKnown(req: http.IncomingMessage, res: http.ServerResponse, urlPath: string) {
    if (urlPath === '/api/me' && (req.method === 'GET' || req.method === 'HEAD')) {
      const me = signIn ? signIn.me(req) : meAnswer('off', null, undefined);
      res.writeHead(me.status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(req.method === 'HEAD' ? undefined : JSON.stringify(me.body));
      return;
    }
    if (signIn?.route(req, res, urlPath)) return;
    if (signIn && !isOpenPath(urlPath) && !signIn.identifyHttp(req)) {
      res.writeHead(401, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ error: 'signed-out' }));
      return;
    }
    if (urlPath.startsWith('/sprites/')) return serveSprites(urlPath.slice('/sprites/'.length), res);
    if (urlPath.startsWith('/objects/')) return serveObjects(urlPath.slice('/objects/'.length), res);
    if (urlPath === '/quake' || urlPath.startsWith('/quake/')) return serveQuake(urlPath, req, res);
    if (urlPath.startsWith('/api/')) {
      // While stopping, reads still answer; a change would come after the last save and be lost.
      if (draining && req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(503, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ error: 'restarting' }));
        return;
      }
      void handleApi(req, res, new URL(req.url ?? '/', 'http://x'), apiContext);
      return;
    }
    // The board page has its own address and its own built page; without it the office is never served in its place.
    const ownPage = PAGE_ROUTES[urlPath];
    if (ownPage) {
      const file = path.join(distDir, ownPage);
      if (!fs.existsSync(file)) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }).end('Not found');
        return;
      }
      return servePage(file, res);
    }
    let file = path.join(distDir, urlPath);
    // Inside dist itself: a bare prefix check would also let in a sibling such as dist-old/.
    if (file !== distDir && !file.startsWith(distDir + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(distDir, 'index.html');
    if (!fs.existsSync(file)) {
      res.writeHead(200, { 'content-type': 'text/plain' }).end('Shyft Office server is running. Use `npm run dev` and open the Vite URL.');
      return;
    }
    if (file === path.join(distDir, 'index.html')) return servePage(file, res);
    // Vite's hashed assets never change under their name.
    const headers: Record<string, string> = { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' };
    // Behind a portal the files need its token too, so no shared cache may keep them.
    if (file.startsWith(path.join(distDir, 'assets') + path.sep)) headers['cache-control'] = `${portal ? 'private' : 'public'}, max-age=31536000, immutable`;
    res.writeHead(200, headers);
    // A file that cannot be read (removed mid-request, a disk error) ends this one response, not the server.
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  }

  // Only pages from the office's own address may connect (see server/origin.ts). Each refused origin is logged once.
  // Behind a portal pages come from the portal's address, and the portal rewrites Host.
  const allowedOrigins = [...(opts.allowedOrigins ?? []), ...(portal ? [new URL(portal.issuerUrl).origin] : [])];
  const refusedOrigins = new Set<string>();
  // Open sockets, all and per client address. ws finishes an accepted upgrade at once, so the counts are exact.
  const maxSockets = opts.maxSockets ?? 500;
  const maxSocketsPerAddress = opts.maxSocketsPerAddress ?? 100;
  const socketsByAddress = new Map<string, number>();
  /** What the per-address limits count: the client's address or, behind a portal (which names none), the person. */
  const limitKey = (req: http.IncomingMessage) =>
    (portal && signIn?.identifyHttp(req)?.memberId) || clientAddress(req.socket.remoteAddress, req.headers['x-forwarded-for'], trustProxy);
  /**
   * Behind a portal: upgrades without a good token. A browser cannot read why an upgrade was refused, so the socket is
   * opened and closed with 4401. It does nothing else and does not count against the limits; only a few wait at once.
   */
  const refusedUpgrades = new WeakSet<http.IncomingMessage>();
  const refusedSockets = new Set<WebSocket>();
  function closeRefused(ws: WebSocket) {
    ws.on('error', () => {}); // first: a broken or oversized frame must not reach the process or the log
    refusedSockets.add(ws);
    const cut = setTimeout(() => ws.terminate(), REFUSED_GRACE_MS);
    cut.unref();
    ws.on('close', () => {
      clearTimeout(cut);
      refusedSockets.delete(ws);
    });
    ws.close(SIGNED_OUT_CLOSE, 'sign in');
  }
  /** One line per reason a minute at most. */
  const limitLog = new Cooldown(60_000);
  const verifyClient = (info: { origin?: string; req: http.IncomingMessage }, done: (ok: boolean, code?: number) => void) => {
    if (draining) return done(false, 503); // the office is stopping: the page reconnects to the next process
    const origin = info.req.headers.origin;
    const host = info.req.headers.host;
    if (!originAllowed(origin, host, allowedOrigins)) {
      if (origin !== undefined && !refusedOrigins.has(origin) && refusedOrigins.size < 1000) {
        refusedOrigins.add(origin);
        console.warn(`connection refused: origin ${JSON.stringify(origin.slice(0, 200))} is not host ${JSON.stringify((host ?? '').slice(0, 200))} (set ALLOWED_ORIGINS if a proxy rewrites Host)`);
      }
      return done(false, 403);
    }
    if (!signIn?.prepare) return admit(info.req, done);
    void signIn.prepare(info.req).then((check) => {
      if (draining || check === 'unavailable') return done(false, 503);
      if (check === 'ok') return admit(info.req, done);
      if (refusedSockets.size >= MAX_REFUSED) return done(false, 401);
      refusedUpgrades.add(info.req);
      done(true);
    });
  };
  /** The last step of an upgrade, all in one go: who it is, the limits, and the answer. */
  const admit = (req: http.IncomingMessage, done: (ok: boolean, code?: number) => void) => {
    if (signIn) {
      const identity = signIn.identifyUpgrade(req);
      if (!identity) return done(false, 401);
      upgradeIds.set(req, identity);
    }
    if (wss.clients.size - refusedSockets.size >= maxSockets) {
      if (limitLog.ready('total')) console.warn(`connection refused: ${maxSockets} connections are open, the most MAX_SOCKETS allows (raise MAX_SOCKETS if the office needs more)`);
      return done(false, 503);
    }
    const address = limitKey(req);
    if ((socketsByAddress.get(address) ?? 0) >= maxSocketsPerAddress) {
      if (limitLog.ready('address')) {
        const from = portal ? ` from one person (${address})` : logNames ? ` from ${JSON.stringify(address.slice(0, 100))}` : ' from one address';
        const advice = portal ? '' : ' (raise MAX_SOCKETS_PER_ADDRESS if many people share one address, and set TRUST_PROXY behind a proxy)';
        console.warn(`connection refused: ${maxSocketsPerAddress} connections are open${from}, the most MAX_SOCKETS_PER_ADDRESS allows${advice}`);
      }
      return done(false, 429);
    }
    done(true);
  };
  // Before the WebSocket server's own listener, which compares the path: it must see the bare one.
  const bareUpgrade = (req: http.IncomingMessage) => {
    req.url = stripPrefix(req.url ?? '/', prefix);
  };
  if (prefix) server.on('upgrade', bareUpgrade);
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024, verifyClient });
  const conns = new Map<WebSocket, Conn>();
  const byId = new Map<string, Conn>();
  const sessions = new Map<string, Conn>();
  /** Board-only pages: never in the three maps above, so nothing that reaches people in the office reaches them. */
  const boards = new Map<WebSocket, BoardConn>();
  const alive = new WeakSet<WebSocket>();
  let nextId = 1;
  let nextEphemeral = 1;
  let nextBoard = 1;

  function send(ws: WebSocket, msg: ServerMsg) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }
  const sendTo = (id: string, msg: ServerMsg) => {
    const c = byId.get(id);
    if (c) send(c.ws, msg);
  };
  /** Per-connection limits, keyed `<what>:<player id>`; see PER_SECOND. */
  const perSecond = new RateWindow(1000);
  /** Jam Room limits, per minute: adding songs is the costly one (it asks the provider for a title). */
  const perMinute = new RateWindow(60_000);
  const JAM_LIMITS = { add: { count: 6 }, other: { count: 20 } } satisfies Record<string, Limit>;
  /** Pointing Room limits, per minute: ops that make something, comments, snapshots and reports asked for (the largest
   *  frames), and everything else. */
  const POINTING_LIMITS = { edit: { count: 90 }, create: { count: 15 }, comment: { count: 20 }, sync: { count: 6 } } satisfies Record<string, Limit>;
  const POINTING_CREATE = new Set(['new', 'addTask', 'newTag', 'samples']);
  /** "Too many changes" goes to a member at most once every 10 s. */
  const pointingRateCooldown = new Cooldown(10_000);
  const within = (what: keyof typeof PER_SECOND, id: string, weight = 0) => perSecond.take(`${what}:${id}`, PER_SECOND[what], weight);
  /** One jump at a time per person. */
  const jumpCooldown = new Cooldown(JUMP_COOLDOWN_MS - 50);
  /** "Slow down" goes to a drawer at most once a second. */
  const inkSlowCooldown = new Cooldown(1000);
  /** One knock per member at a time, whichever room (the client's area id is never part of the key). */
  const knockCooldown = new Cooldown(opts.knockCooldownMs ?? 5_000);
  /** The same guest is sent one invitation from a member at a time. */
  const inviteCooldown = new Cooldown(opts.inviteCooldownMs ?? 5_000);
  /** A connection that goes over a limit is logged at most once a minute per kind. */
  const floodLog = new Cooldown(60_000);
  /** A message kind whose handling throws is logged at most once a minute per connection, so one sender cannot flood the log. */
  const failLog = new Cooldown(60_000);
  /** Numbers each socket, for keys that must hold before a connection has joined. */
  let socketCount = 0;

  function broadcast(msg: ServerMsg, except?: WebSocket) {
    const data = JSON.stringify(msg);
    for (const ws of conns.keys()) {
      if (ws !== except && ws.readyState === WebSocket.OPEN) ws.send(data);
    }
  }
  /** The reservation board's own frames: to everyone in the office and every board page. Nothing else goes to a page. */
  function broadcastBoard(msg: Extract<ServerMsg, { t: 'reservation' | 'reservationsGone' }>) {
    broadcast(msg);
    const data = JSON.stringify(msg);
    for (const ws of boards.keys()) {
      if (ws.readyState === WebSocket.OPEN) ws.send(data);
    }
  }

  function setCart(c: Conn, on: boolean) {
    if (on) c.p.cart = true;
    else delete c.p.cart;
  }

  const dataDir = opts.dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-data-'));
  // A state file written by a newer build stops the start before anything else in data/ is touched.
  if (opts.dataDir) refuseNewerState(opts.dataDir);
  // Custom objects first: a layout may place them. Then the published layout, before saved desk claims, which are matched against its desks.
  const objects = ObjectsStore.load(path.join(dataDir, 'objects'));
  setCustomObjects(objects.list());
  const items = ItemsStore.load(path.join(dataDir, 'items'));
  setStudioItems(items.records(), items.olderRecords()); // before the layouts: a layout may place them, or pin a copy to an older version
  const layouts = LayoutStore.load(dataDir, currentCatalog, opts.startOffice);
  items.prune(pinnedVersions(layouts.current.layout));
  items.pruneDrafts();
  const draftPruner = setInterval(guarded('studio draft pruning', () => items.pruneDrafts()), 24 * 60 * 60 * 1000);
  draftPruner.unref();
  setWorld(compileWorld(layouts.current.layout, currentCatalog()));
  layouts.pruneDrafts();
  const pruner = setInterval(guarded('office draft pruning', () => layouts.pruneDrafts()), 24 * 60 * 60 * 1000);
  pruner.unref();
  try {
    validateOffice();
  } catch (err) {
    console.warn('office check:', (err as Error).message); // a published office may break these rules (a pod with no desks); it still opens
  }
  const store = opts.dataDir ? new StateStore(opts.dataDir) : null;
  const loaded = opts.dataDir ? loadState(opts.dataDir) : undefined;
  const office: OfficeState = new OfficeState(() => [...conns.values()].map((c) => c.p), {
    state: loaded,
    onChange: () => store?.save(office.persistState()),
  });
  const helper = new Helper({ drafter: opts.drafter, enabled: () => office.helperEnabled, timeoutMs: opts.helperTimeoutMs });
  /** Tells everyone who can build how the helper is, now and again when a cool-down after a failure ends. */
  let helperTimer: NodeJS.Timeout | undefined;
  const broadcastHelper = () => {
    const status = helper.status();
    const cooling = status === 'unavailable' && helper.retryAt() !== undefined;
    for (const o of conns.values()) if (canBuild(o)) send(o.ws, { t: 'helper', status, ...(cooling ? { cooling } : {}) });
    clearTimeout(helperTimer);
    const at = helper.retryAt();
    if (at) {
      helperTimer = setTimeout(guarded('helper status', broadcastHelper), at - Date.now() + 50);
      helperTimer.unref();
    }
  };
  const itemInfos = (): ItemInfo[] => items.list().map((i) => ({
    id: `item:${i.id}`, name: i.def.name, group: i.def.group, ...(i.def.season ? { season: i.def.season } : {}), kind: i.def.kind, by: i.by.name, version: i.version,
  }));
  const canBuild = (c: Conn) => !c.p.memberId.startsWith('eph-') && (c.isAdmin || office.buildingEnabled);
  const trustProxy = opts.trustProxy ?? null;
  const apiContext: ApiContext = {
    clientAddress: limitKey,
    characterIpPerMinute: opts.characterIpPerMinute ?? 300,
    signedInMember: opts.signIn ? (req) => signIn?.identifyHttp(req)?.memberId : undefined,
    sessionOfSignedIn: Boolean(portal),
    layouts,
    objects,
    objectsChanged: () => {
      setCustomObjects(objects.list());
      broadcast({ t: 'objects', objects: objects.list() });
    },
    items,
    helper,
    helperChanged: () => broadcastHelper(),
    itemsChanged: (reshape = true) => {
      setStudioItems(items.records(), items.olderRecords());
      // Placed copies take the new shape now, on the server too: what is solid changes without waiting for a publish.
      // Not when a publish follows (it recompiles, with misfit copies pinned to their old shape).
      if (reshape) {
        setWorld(compileWorld(layouts.current.layout, currentCatalog()));
        moveOutOfBlocked();
      }
      broadcast({ t: 'items', items: itemInfos() });
      if (reshape) links.update();
    },
    itemSavesPerMinute: opts.itemSavesPerMinute ?? 20,
    studioDraftCooldownMs: opts.studioDraftCooldownMs ?? 1000,
    uploadsPerMinute: opts.uploadsPerMinute ?? 10,
    catalog: () => currentCatalog(),
    character: (memberId) => loadCharacter(office.characters, memberId, sprites.index),
    caller: (token) => {
      const c = token ? sessions.get(token) : undefined;
      return c && { memberId: c.p.memberId, name: c.p.name, isAdmin: c.isAdmin, guest: c.p.memberId.startsWith('eph-'), inMatch: arena.isPlayer(c.p.id), playerId: c.p.id };
    },
    buildingEnabled: () => office.buildingEnabled,
    applyPublish: (layout, by) => applyPublish(layout, by),
    publishCooldownMs: opts.publishCooldownMs ?? 2000,
    draftCooldownMs: opts.draftCooldownMs ?? 500,
    pointingImport: (playerId, rows) => pointing.importRows(playerId, rows),
    stopping: () => draining,
  };
  const shares = new ShareRegistry();
  const links = new LinkEngine(() => [...conns.values()].filter((c) => c.arrived).map((c) => c.p), sendTo, {
    office: () => office.linkInput(),
    shares: (members) => shares.sharesOf(members),
    coalesceMs: opts.linkCoalesceMs ?? 50,
    dwellMs: opts.linkDwellMs ?? LINK_DWELL_MS,
    now: opts.linkNow,
  });
  /** The person's place is known from now on (`Conn.arrived`): they can be linked, and are always told their first links. */
  const arrive = (c: Conn) => {
    if (c.arrived) return;
    c.arrived = true;
    links.welcome(c.p.id);
  };
  /** Where a player stands for the screen-share rules, or null once they are gone. */
  const placeOf = (id: string): SharePlace | null => {
    const p = byId.get(id)?.p;
    if (!p) return null;
    return {
      context: positionContext(p.x, p.y, p.id, office.linkInput()),
      inConversation: links.conversationMembers(p.id).length > 0,
      atDesk: deskAt(p.x, p.y) !== null,
      dnd: devicesOff(p.status),
    };
  };
  /**
   * Works out the status everyone sees for one connection (its chosen status, an expired one reverted, or an automatic
   * In a meeting) and, when it changed, applies its effects and tells everyone. Never turns a device on.
   */
  const applyShown = (c: Conn, now: number) => {
    const next = shownStatus(c.chosen, c.inMeeting, c.autoMeeting, now);
    if (JSON.stringify(next) === JSON.stringify(c.p.status)) return;
    c.p.status = next;
    if (devicesOff(next)) {
      if (c.p.mic || c.p.cam) {
        if (c.p.mic) links.noteSpeaking(c.p.id, false); // no talking with the mic off
        c.p.mic = false;
        c.p.cam = false;
        broadcast({ t: 'presence', id: c.p.id, mic: false, cam: false });
      }
      if (shares.stop(c.p.id)) send(c.ws, { t: 'shareState', on: false, reason: next.kind === 'dnd' ? 'dnd' : 'status' });
    }
    broadcast({ t: 'presence', id: c.p.id, status: next });
    if (office.deskOf(c.p.memberId)) broadcastOffice();
  };
  /** Connections of the same signed-in member (tabs). A guest is just themselves. */
  const tabsOf = (c: Conn): Conn[] =>
    c.p.memberId.startsWith('eph-') ? [c] : [...conns.values()].filter((o) => o.p.memberId === c.p.memberId);
  links.beforeUpdate = () => {
    const now = Date.now();
    // In a meeting: sharing a screen, in a conversation of 3 or more, or in a private area with someone else.
    // Contexts are counted once per tick so this stays linear in the number of players.
    const contexts = new Map<string, string>();
    const perArea = new Map<string, number>();
    const input = office.linkInput(); // once: it walks every locked desk and every person
    for (const c of conns.values()) {
      const ctx = positionContext(c.p.x, c.p.y, c.p.id, input);
      contexts.set(c.p.id, ctx);
      if (ctx.startsWith('area:')) perArea.set(ctx, (perArea.get(ctx) ?? 0) + 1);
    }
    for (const c of conns.values()) {
      const ctx = contexts.get(c.p.id)!;
      c.inMeeting =
        shares.has(c.p.id) || links.conversationMembers(c.p.id).length >= 3 || (ctx.startsWith('area:') && (perArea.get(ctx) ?? 0) > 1);
      applyShown(c, now);
    }
    // A share ends when its sharer's place no longer keeps it; only the sharer is told.
    for (const { sharer, reason } of shares.sweep(placeOf)) sendTo(sharer, { t: 'shareState', on: false, reason });
  };
  links.start(opts.tickMs ?? 200);

  // Moves refused by the move checks (code QA Q17), by reason; a line in the log at most once a minute when there are new
  // ones, and the totals when the server stops.
  const speedCheck = opts.moveSpeedCheck ?? true;
  const moveRefused = { wall: 0, speed: 0 };
  let moveRefusedLogged = 0;
  const logMoveRefused = (always: boolean) => {
    const total = moveRefused.wall + moveRefused.speed;
    if (total === moveRefusedLogged && !(always && total > 0)) return;
    moveRefusedLogged = total;
    console.log(`move checks: refused since start: ${moveRefused.wall} into a wall, ${moveRefused.speed} too far for the time`);
  };
  const moveLogTimer = setInterval(guarded('move check log', () => logMoveRefused(false)), 60_000);
  moveLogTimer.unref();
  // An open page's relay login is replaced at half its lifetime, long before it stops working.
  const relayTimer = opts.turn && setInterval(guarded('relay login refresh', () => {
    for (const ws of conns.keys()) send(ws, { t: 'ice', ice: iceList() });
  }), opts.turn.ttlS * 500);
  relayTimer?.unref();
  const MATCH_REFUSED = 'Not during a match';
  const arena = new MatchEngine({
    pose: (id) => {
      const p = byId.get(id)?.p;
      return p ? { x: p.x, y: p.y, a: p.a, mode: p.mode } : null;
    },
    send: sendTo,
    broadcast: (msg) => broadcast(msg),
    teleport: (id, x, y, a, back) => {
      const c = byId.get(id);
      if (!c) return;
      arrive(c);
      c.p.x = x;
      c.p.y = y;
      c.p.a = a;
      c.allowance = freshAllowance(x, y, Date.now());
      syncJam(c);
      syncPointing(c);
      send(c.ws, { t: 'teleport', x, y, a, reason: 'arena', ...(back ? { back: true as const } : {}) });
      broadcast({ t: 'state', id, x, y, a, mode: c.p.mode, moving: false }, c.ws);
      if (areaAt(x, y)?.id !== undefined) broadcastOffice();
    },
    world: () => getWorld(),
    enabled: () => office.arenaEnabled,
    changed: () => {
      links.update();
      syncJamAll(); // players in a match are never listeners
      syncPointingAll(); // nor Pointing Room participants
    },
    timings: opts.arenaTimings,
    spawns: opts.arenaSpawns,
  });
  office.inArena = (id) => arena.isPlayer(id);
  office.matchPlayers = () => arena.players();
  const arenaTimer = setInterval(guarded('arena tick', () => arena.tick()), opts.arenaTimings ? 20 : 100);
  arenaTimer.unref();
  const jam = new JamEngine({
    send: sendTo,
    nameOf: (id) => byId.get(id)?.p.name ?? 'Someone',
    memberOf: (id) => byId.get(id)?.p.memberId ?? id,
    inArena: (id) => arena.isPlayer(id),
    rooms: () => new Map(AREAS.filter((a) => a.jam).map((a) => [a.id, a.name])),
    now: opts.jamNow,
    lookup: opts.jamLookup,
    timings: opts.jamTimings,
  });
  /** The Jam Room a player stands in, if it is one and they are not in a match. */
  const jamRoomFor = (c: Conn): string | null => {
    if (arena.isPlayer(c.p.id)) return null;
    const area = areaAt(c.p.x, c.p.y);
    return area?.jam ? area.id : null;
  };
  /** Makes the player a listener of the Jam Room they stand in, or not a listener of any. */
  function syncJam(c: Conn) {
    const want = jamRoomFor(c);
    if (want === jam.roomOf(c.p.id)) return;
    if (want === null || !jam.enter(c.p.id, want)) jam.leave(c.p.id);
  }
  const syncJamAll = () => {
    for (const c of conns.values()) syncJam(c);
  };
  const jamTimer = setInterval(guarded('jam tick', () => jam.tick()), jam.tickMs);
  jamTimer.unref();

  // Pointing Rooms: sessions on disk in data/pointing/, the board only for people inside the room.
  const pointingNow = opts.pointingNow ?? Date.now;
  const pointingLoad = PointingStore.load(path.join(dataDir, 'pointing'), pointingNow());
  const pointing = new PointingEngine({
    send: sendTo,
    sendText: (id, text) => {
      const c = byId.get(id);
      if (c && c.ws.readyState === WebSocket.OPEN) c.ws.send(text);
    },
    nameOf: (id) => byId.get(id)?.p.name ?? 'Someone',
    memberOf: (id) => byId.get(id)?.p.memberId ?? id,
    isGuest: (id) => (byId.get(id)?.p.memberId ?? 'eph-').startsWith('eph-'),
    isAdmin: (id) => !!byId.get(id)?.isAdmin,
    inArena: (id) => arena.isPlayer(id),
    rooms: () => new Map(AREAS.filter((a) => a.pointing).map((a) => [a.id, a.name])),
    now: pointingNow,
    timings: opts.pointingTimings,
    store: pointingLoad.store,
    sessions: pointingLoad.sessions,
  });
  /** The Pointing Room a player stands in, if it is one and they are not in a match. */
  const pointingRoomFor = (c: Conn): string | null => {
    if (arena.isPlayer(c.p.id)) return null;
    const area = areaAt(c.p.x, c.p.y);
    return area?.pointing ? area.id : null;
  };
  /** Puts the player in the Pointing Room they stand in, or in none. */
  function syncPointing(c: Conn) {
    const want = pointingRoomFor(c);
    if (want === pointing.roomOf(c.p.id)) return;
    if (want === null || !pointing.enter(c.p.id, want)) pointing.leave(c.p.id);
  }
  const syncPointingAll = () => {
    for (const c of conns.values()) syncPointing(c);
  };
  const pointingTimer = setInterval(guarded('pointing tick', () => pointing.tick()), pointing.tickMs);
  pointingTimer.unref();

  /** Rings waiting for an answer, keyed `<ringer>><recipient>`, and when each was last sent. */
  const rings = new Map<string, number>();
  const lastWave = new Map<string, number>();
  /** How long a place the server sent someone to (desk walk, ring) counts as a placement for their move there. */
  const SENT_TO_MS = 10_000;
  const RING_TTL_MS = 60_000;
  const RING_COOLDOWN_MS = opts.ringCooldownMs ?? 5_000;
  const WAVE_COOLDOWN_MS = opts.waveCooldownMs ?? 2_000;
  const broadcastOffice = () => broadcast({ t: 'office', ...office.snapshot() });

  // The office's clock (tests and OFFICE_FAKE_DATE start it elsewhere) and the season it shows.
  const clockOffset = opts.clock?.now ? 0 : opts.clock?.startAt !== undefined ? opts.clock.startAt - Date.now() : 0;
  const officeNow = opts.clock?.now ?? (() => Date.now() + clockOffset);
  const hemisphere = opts.clock?.hemisphere ?? 'north';
  const seasonNow = () => seasonOf(new Date(officeNow()), hemisphere);
  let lastSeason = seasonNow();
  const seasonTimer = setInterval(guarded('season check', () => {
    const now = seasonNow();
    if (now !== lastSeason) {
      lastSeason = now;
      broadcast({ t: 'season', season: now });
    }
  }), opts.clock?.seasonCheckMs ?? 3_600_000);
  seasonTimer.unref();

  // Reservation board: bookings in data/reservations.json, the same board for everyone; off with RESERVATION_APPS=off.
  // (`book` is the pets' book, so this one is the reservation board.)
  const reservationApps = opts.reservationApps === undefined ? DEFAULT_APPS : opts.reservationApps;
  const reservationsNow = opts.reservationsNow ?? officeNow;
  const reservationBoard = reservationApps
    ? (() => {
        const { store: resStore, bookings } = ReservationStore.load(dataDir, reservationsNow());
        return new ReservationBoard({ apps: reservationApps, store: resStore, bookings, now: reservationsNow });
      })()
    : null;
  /** The first name a member books under: the signed-in account's name, else the name they joined with. */
  const bookingName = (c: Conn): string => {
    return bookingFirstName(socketIds.get(c.ws)?.name ?? c.p.name);
  };
  /** The board as a connection is given it, the office's `welcome` and a page's `boardWelcome` alike; undefined when it is off. */
  const welcomeBoard = (name: string, guest: boolean): ReservationsWelcome | undefined =>
    reservationBoard
      ? {
          apps: reservationBoard.apps,
          bookings: reservationBoard.views(),
          me: guest ? null : name,
          ...(reservationBoard.readOnly ? { readOnly: true as const } : {}),
        }
      : undefined;
  const reservationTimer = reservationBoard
    ? setInterval(guarded('reservations sweep', () => {
        const ids = reservationBoard.sweep();
        if (ids.length) broadcastBoard({ t: 'reservationsGone', ids });
      }), opts.reservationsSweepMs ?? 60_000)
    : undefined;
  reservationTimer?.unref();

  // ------------------------------------------------------------ pets and plants (feature 014)
  const book = new CompanionBook({
    records: loaded?.companions,
    now: officeNow,
    tzOffsetMin: () => -new Date(officeNow()).getTimezoneOffset(),
    deskOf: (memberId) => office.deskOf(memberId),
    // A pet follows its owner's oldest open tab, unless they are in a match or listening in a Jam Room: then it rests.
    follower: (memberId) => {
      let first: Conn | undefined;
      for (const o of conns.values()) if (o.p.memberId === memberId && (!first || Number(o.p.id) < Number(first.p.id))) first = o;
      if (!first || arena.isPlayer(first.p.id) || jam.roomOf(first.p.id) !== null) return undefined;
      return { id: first.p.id, trail: first.trail, x: first.p.x, y: first.p.y };
    },
    online: () => new Set([...conns.values()].map((o) => o.p.memberId)),
    onChange: () => office.save(),
  });
  office.companions = () => book.persist();
  /** What each pet's view last said about where it is (following whom, or its rest spot), so a change is sent once. */
  const petSigs = new Map<string, string>();
  const petSig = (v: { follow?: string; rest: { x: number; y: number } }) => `${v.follow ?? ''}|${v.rest.x},${v.rest.y}`;
  const broadcastPet = (owner: string) => {
    const view = book.petView(owner);
    if (!view) return;
    petSigs.set(owner, petSig(view));
    broadcast({ t: 'petUpsert', pet: view });
  };
  /** A plant changed: everyone sees placed plants; an unplaced one is only in its owner's panel. */
  const sendPlant = (ch: PlantChange & { removed?: true }) => {
    if (ch.removed) return broadcast({ t: 'plantGone', id: ch.plant.id });
    const view = book.plantView(ch.owner, ch.plant);
    if (view.spot) return broadcast({ t: 'plantUpsert', plant: view });
    if (ch.wasPlaced) broadcast({ t: 'plantGone', id: ch.plant.id });
    for (const o of conns.values()) if (o.p.memberId === ch.owner) send(o.ws, { t: 'plantUpsert', plant: view });
  };
  // Every link tick: plants follow desk changes, and a pet whose owner came, went, joined a match or a jam, or changed desk
  // is told to everyone. Watching the result covers every way those can change.
  // Links are also recomputed on every move, so this runs at most about five times a second.
  const statusTick = links.beforeUpdate;
  let companionsAt = 0;
  links.beforeUpdate = () => {
    statusTick();
    const t = Date.now();
    if (t - companionsAt < 150) return;
    companionsAt = t;
    for (const ch of book.reconcileDesks()) sendPlant(ch);
    for (const view of book.views().pets) {
      if (petSigs.get(view.owner) === petSig(view)) continue;
      petSigs.set(view.owner, petSig(view));
      broadcast({ t: 'petUpsert', pet: view });
    }
  };

  /** Desk looks: shown to everyone, for every claimed desk that has one. */
  const broadcastLooks = () => broadcast({ t: 'deskLooks', looks: office.looksByDesk() });
  /** The desk a look is checked against: the member's desk as the office has it now. */
  const lookDeskFor = (deskId: string): LookDesk | null => {
    const world = getWorld();
    const desk = world.desks.find((d) => d.id === deskId);
    const placed = world.objects.find((o) => o.obj.id === deskId);
    if (!desk || !placed) return null;
    const chair = world.objects.find((o) => o.item.tile === 'h' && desk.seat.x >= o.x && desk.seat.x < o.x + o.w && desk.seat.y >= o.y && desk.seat.y < o.y + o.d);
    return { obj: placed.obj, item: placed.item, chairItem: chair?.item, tiles: desk.tiles };
  };
  const looksCooldown = new Cooldown(1000);
  const REMOVED_TEXT = (memberId: string) =>
    `Your desk was removed in the latest office update.${office.deskLookOf(memberId) ? ' Your desk decorations are saved for your next desk.' : ''}`;
  const sendAdminState = (c: Conn) => {
    if (!c.isAdmin) return;
    const areaAllowed: Record<string, string[]> = {};
    for (const a of AREAS) if (a.restricted) areaAllowed[a.id] = office.allowedFor(a.id);
    send(c.ws, {
      t: 'adminState', areaAllowed, buildingEnabled: office.buildingEnabled, helperEnabled: office.helperEnabled, arenaEnabled: office.arenaEnabled,
    });
  };

  wss.on('connection', (ws, req) => {
    if (refusedUpgrades.has(req)) return closeRefused(ws);
    const socketNo = ++socketCount;
    const identity = upgradeIds.get(req);
    if (signIn && !identity) {
      // Fail closed: with sign-in on, a member id never comes from the page.
      ws.close(SIGNED_OUT_CLOSE, 'sign in');
      return;
    }
    if (signIn && identity) {
      const runtime = signIn;
      socketIds.set(ws, identity);
      runtime.socketOpened(ws, identity);
      ws.on('close', () => runtime.socketClosed(ws));
    }
    const address = limitKey(req);
    socketsByAddress.set(address, (socketsByAddress.get(address) ?? 0) + 1);
    ws.on('close', () => {
      const left = (socketsByAddress.get(address) ?? 1) - 1;
      if (left > 0) socketsByAddress.set(address, left);
      else socketsByAddress.delete(address);
    });
    alive.add(ws);
    ws.on('pong', () => alive.add(ws));
    // ws closes the socket itself after an error (an oversized or malformed frame); without a listener
    // the error would be thrown and stop the whole server.
    ws.on('error', (err) => console.warn('socket error:', err.message));

    ws.on('message', (raw) => {
      if (draining) return; // after the last save nothing is applied or answered
      let msg: ClientMsg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      // Valid JSON is not necessarily an object: `null`, `7` or `"hi"` must be ignored, not crash the server.
      if (typeof msg !== 'object' || msg === null || Array.isArray(msg)) return;
      try {
        handle(ws, msg, frameBytes(raw));
      } catch (err) {
        const t = String((msg as { t?: unknown }).t).slice(0, 40);
        if (failLog.ready(`${socketNo}:${t}`)) console.warn(`message ${t} failed:`, (err as Error).message);
      }
    });

    ws.on('close', guarded('disconnect', () => onClose(ws)));
  });

  /** The browser follows a server-sent teleport with a move there: that move is a placement, not a walk. */
  function expectArrival(c: Conn, x: number, y: number) {
    const now = Date.now();
    c.sentTo = [...c.sentTo.filter((s) => s.until > now), { x, y, until: now + SENT_TO_MS }].slice(-4);
  }

  /** Moves anyone the current world has left inside a wall or furniture to the nearest free tile, and tells them. */
  function moveOutOfBlocked() {
    const taken = new Set<string>();
    for (const c of conns.values()) {
      if (isBlocking(Math.floor(c.p.x), Math.floor(c.p.y))) continue;
      taken.add(`${Math.floor(c.p.x)},${Math.floor(c.p.y)}`);
    }
    for (const c of conns.values()) {
      if (!isBlocking(Math.floor(c.p.x), Math.floor(c.p.y))) continue;
      const spot = nearestFreeTile(c.p.x, c.p.y, taken);
      taken.add(`${Math.floor(spot.x)},${Math.floor(spot.y)}`);
      c.p.x = spot.x;
      c.p.y = spot.y;
      c.allowance = freshAllowance(spot.x, spot.y, Date.now());
      send(c.ws, { t: 'teleport', ...spot, reason: 'layout' });
    }
  }

  /**
   * Makes a checked layout the office everyone shares: the world is recompiled, anyone left inside a wall or
   * furniture is moved to a free tile, and every client is told to fetch the new revision.
   */
  function applyPublish(layout: import('../shared/layout').Layout, by: import('./layout-store').Publisher) {
    const rev = layouts.publish(layout, by);
    items.prune(pinnedVersions(rev.layout)); // an older version nobody is pinned to any more is not kept
    setStudioItems(items.records(), items.olderRecords()); // and no longer known: a layout pinned to it would not fit after a restart
    setWorld(compileWorld(rev.layout, currentCatalog()));
    // Desks that are gone lose their claim; each holder hears about it, now if online, otherwise on their next join.
    for (const { memberId, deskId } of office.reconcile().released) {
      const online = [...conns.values()].filter((c) => c.p.memberId === memberId);
      if (!online.length) office.addDeskNotice(memberId, 'removed');
      for (const c of online) send(c.ws, { t: 'notify', kind: 'deskRemoved', deskId, text: REMOVED_TEXT(memberId) });
    }
    broadcastLooks(); // a desk that moved keeps its look; one that is gone loses it (it stays saved with the member)
    moveOutOfBlocked();
    jam.roomsChanged(); // rooms that stopped being Jam Rooms close, then people standing in new ones join
    syncJamAll();
    pointing.roomsChanged(); // rooms no longer ticked end their session (report kept), then people in new ones join
    syncPointingAll();
    broadcast({ t: 'layout', rev: rev.rev, by: { name: by.name }, at: rev.at });
    broadcastOffice();
    links.update();
    return rev;
  }

  /** Tells the sender of a ring or wave when the target's status keeps conversations away ("Sam is at lunch · back at 1"). */
  function tellAway(ws: WebSocket, target: Conn) {
    const text = awayText(target.p.name, target.p.status, Date.now());
    if (text === null) return;
    send(ws, { t: 'notify', kind: 'awayInfo', from: target.p.id, text });
  }

  function handle(ws: WebSocket, msg: ClientMsg, rawLength: number) {
    // A board page first: it is in no other map, so the join branch below would take it for a new person.
    const boardPage = boards.get(ws);
    if (boardPage) {
      if (!within('other', boardPage.floodKey)) {
        if (floodLog.ready(`other:${boardPage.floodKey}`)) console.log(`rate limit: ${boardLabel(boardPage)} sent too many messages; extra ones are dropped`);
        return;
      }
      if (msg.t !== 'reserve') return; // a page books and cancels, nothing else (a later join or board included)
      const { memberId, name } = boardPage;
      return handleReserve({ ws, memberId, name, floodKey: reserveKey(memberId), label: boardLabel(boardPage) }, msg);
    }
    const conn = conns.get(ws);
    if (msg.t === 'board') {
      if (conn) return; // a joined connection stays what it is
      const id = boardIdentity(!!signIn, socketIds.get(ws), msg, () => `eph-${nextEphemeral++}`);
      if (id === 'refuse') return ws.close(SIGNED_OUT_CLOSE, 'sign in');
      const b: BoardConn = { ws, ...id, floodKey: `b${nextBoard++}` };
      boards.set(ws, b);
      const reservations = welcomeBoard(b.name, b.guest);
      send(ws, { t: 'boardWelcome', now: reservationsNow(), memberId: b.guest ? null : b.memberId, ...(reservations ? { reservations } : {}) });
      return;
    }

    if (msg.t === 'join') {
      if (conn) return;
      // With sign-in on, the member id is the signed-in account's and the name defaults to its name; the page's id is ignored,
      // also below, where a page key finds its old connection. Behind a portal the name is always the account's.
      const identity = socketIds.get(ws);
      // Members without a valid id are guests for this session and cannot claim desks.
      const memberId = identity ? identity.memberId : isUuid(msg.memberId) ? msg.memberId.toLowerCase() : `eph-${nextEphemeral++}`;
      const page = pageKey(msg.page, msg.pageTry);
      // The same page may be here already: after a network change it opens a new connection long before the old one is
      // found dead. Both the page and the member must match, so a second tab or another member never takes a place over.
      const earlier = page === null ? [] : [...conns.values()].filter((o) => o.page?.key === page.key && o.p.memberId === memberId);
      // Two connections of one page can reach the server in the wrong order. The page has given this one up: it must not
      // push out the newer one.
      if (page && earlier.some((o) => o.page!.attempt >= page.attempt)) return ws.terminate();
      const old = earlier.at(-1);
      // It goes on where the old connection stood, except from a match that has begun: that one ends for the person, and it
      // had moved them away from where they were. In the lobby nobody has been moved yet, so they are still at their place.
      const moved = old && arena.isPlayer(old.p.id) && arena.summary().match?.phase !== 'lobby';
      const place = old && !moved ? old.p : null;
      const look = cleanLook(msg.look);
      const p: PlayerState = {
        id: String(nextId++),
        name: cleanName(portal ? '' : msg.name, identity && cleanName(identity.name)),
        look,
        memberId,
        avatar: validateAvatarChoice(msg.avatar, sprites.index, look),
        status: { kind: 'available' },
        mic: false,
        cam: false,
        x: place?.x ?? SPAWN.x,
        y: place?.y ?? SPAWN.y,
        a: place?.a ?? -Math.PI / 2,
        mode: place?.mode ?? '2d',
        moving: false,
      };
      const c: Conn = {
        ws,
        p,
        isAdmin: identity?.admin === true || (!!opts.adminToken && typeof msg.admin === 'string' && msg.admin === opts.adminToken),
        session: crypto.randomBytes(16).toString('hex'),
        allowance: freshAllowance(p.x, p.y, Date.now()),
        placed: false,
        arrived: false,
        page,
        sentTo: [],
        chosen: { kind: 'available' },
        autoMeeting: true,
        inMeeting: false,
        trail: new Trail(),
      };
      c.trail.push(p.x, p.y, officeNow());
      // A second tab of the same member, and a page that comes back, starts with the status they chose in the first.
      const otherTab = old ?? (p.memberId.startsWith('eph-') ? undefined : [...conns.values()].find((o) => o.p.memberId === p.memberId));
      if (otherTab) {
        c.chosen = otherTab.chosen;
        c.autoMeeting = otherTab.autoMeeting;
        p.status = shownStatus(c.chosen, false, c.autoMeeting, Date.now());
      }
      // From here on no list, head count, broadcast or link rule sees an old connection of this page. It is cleaned up and
      // closed at the end, whatever goes wrong in between: nothing else would close a socket that is in no list.
      for (const o of earlier) conns.delete(o.ws);
      conns.set(ws, c);
      try {
        if (old && !place) {
          // What depended on standing where they were (a lock at their desk, a let-in) ends, as when walking away.
          office.noteMove(p.memberId, areaAt(old.p.x, old.p.y)?.id ?? null, areaAt(p.x, p.y)?.id ?? null);
          office.afterMove(p);
        }
        // With sign-in on, a page left open by someone else (their id in the message, this cookie) joins as the signed-in account
        // but must not save that person's look as the account's character.
        const leftOpenByOther = identity !== undefined && isUuid(msg.memberId) && msg.memberId.toLowerCase() !== p.memberId;
        if (!leftOpenByOther) office.saveCharacter(p.memberId, p.avatar);
        byId.set(p.id, c);
        sessions.set(c.session, c);
        send(ws, {
          t: 'welcome',
          id: p.id,
          players: [...conns.values()].map((o) => o.p).filter((o) => o !== p),
          office: office.snapshot(),
          sprites: sprites.index,
          ice: iceList(),
          isAdmin: c.isAdmin,
          session: c.session,
          layoutRev: layouts.current.rev,
          deskLooks: office.looksByDesk(),
          season: seasonNow(),
          tzOffsetMin: -new Date(officeNow()).getTimezoneOffset(),
          now: officeNow(),
          canBuild: canBuild(c),
          objects: objects.list(),
          items: itemInfos(),
          ...(canBuild(c) ? { helper: helper.status(), ...(helper.retryAt() !== undefined && helper.status() === 'unavailable' ? { helperCooling: true } : {}) } : {}),
          companions: book.views(p.memberId),
          ...(reservationBoard ? { reservations: welcomeBoard(bookingName(c), p.memberId.startsWith('eph-')) } : {}),
        });
        sendAdminState(c);
        // Back after being away: once, who looked after their pet and plants meanwhile.
        if (!otherTab && !p.memberId.startsWith('eph-')) {
          const entries = book.arrived(p.memberId, p.name);
          if (entries.length) send(ws, { t: 'careSummary', entries });
        }
        // Someone who lost their desk when the office was redesigned or updated hears about it once, on their first join.
        if (otherTab) send(ws, { t: 'presence', id: p.id, status: p.status });
        const deskNotice = office.takeDeskNotice(p.memberId);
        if (deskNotice) send(ws, { t: 'notify', kind: deskNotice === 'reset' ? 'deskReset' : 'deskRemoved', ...(deskNotice === 'removed' ? { text: REMOVED_TEXT(p.memberId) } : {}) });
        broadcast({ t: 'join', player: p }, ws);
        if (!earlier.length) broadcastOffice(); // a page that comes back is told of with its old connection gone, below
        send(ws, arena.summary());
        syncJam(c); // a spawn inside a Jam Room makes them a listener straight away
        syncPointing(c);
        console.log(`+ ${who(p, logNames)} (${conns.size} online)`);
        for (const o of earlier) office.moveKnocks(o.p.id, p.id);
      } finally {
        try {
          // After the new one has entered: the songs of a Jam Room go with its last listener, a Pointing Room's clock starts.
          for (const o of earlier) retire(o);
        } finally {
          // Also when a step above failed: the others must not go on with the head counts and links of the old connection.
          if (earlier.length) {
            broadcastOffice();
            links.update();
          }
        }
      }
      return;
    }
    if (!conn) return;
    const me = conn.p;

    // Over its limit a message is dropped without a reply, as the limited kinds always were.
    const limit = typeof msg.t === 'string' && Object.hasOwn(FLOOD_LIMIT, msg.t) ? FLOOD_LIMIT[msg.t] : 'other';
    if (limit && !within(limit, me.id)) {
      if (floodLog.ready(`${limit}:${me.id}`)) console.log(`rate limit: ${who(me, logNames)} sent too many "${limit}" messages; extra ones are dropped`);
      return;
    }

    if (msg.t === 'state') {
      const nx = num(msg.x, 0, MAP_W, me.x);
      const ny = num(msg.y, 0, MAP_H, me.y);
      const inMatch = arena.isPlayer(me.id);
      const moved = Math.hypot(nx - me.x, ny - me.y) > 0.001;
      // How far the move may go: outside a match a placement (the connection's first real move, a move onto the spawn
      // point, or onto a place the server just sent them to) starts a full allowance there; anything else spends from it.
      let allowance: Allowance | null = null;
      if (moved) {
        // A move into a wall or furniture, or (outside a match) longer than the allowance, is refused: the person is sent
        // back to where the server has them. The 'layout' reason is borrowed (no protocol value of its own): the browser
        // takes that position without a notice and sends it back, which is a move of length 0 and always fine.
        const refuse = (why: 'wall' | 'speed') => {
          moveRefused[why]++;
          send(ws, { t: 'teleport', x: me.x, y: me.y, reason: 'layout' });
        };
        if (isBlocking(Math.floor(nx), Math.floor(ny))) return refuse('wall');
        if (!inMatch) {
          const now = Date.now();
          conn.sentTo = conn.sentTo.filter((s) => s.until > now);
          const near = (s: { x: number; y: number }) => Math.hypot(nx - s.x, ny - s.y) <= 0.01;
          if (!conn.placed || near(SPAWN) || conn.sentTo.some(near)) allowance = freshAllowance(nx, ny, now);
          else {
            allowance = spendAllowance(conn.allowance, { x: nx, y: ny }, now);
            if (!allowance && speedCheck) return refuse('speed');
            allowance ??= freshAllowance(nx, ny, now);
          }
        }
      }
      if (inMatch && moved) {
        // A match player cannot move while frozen (buy phase, tagged out) or from the top-down view, and cannot move faster than
        // running: the same distance allowance as outside a match, so moves that arrive in a bunch on an uneven connection pass.
        if (arena.frozen(me.id) || msg.mode !== '3d') {
          send(ws, { t: 'correct', x: me.x, y: me.y, reason: 'arena' });
          return;
        }
        allowance = spendAllowance(conn.allowance, { x: nx, y: ny }, Date.now());
        if (!allowance) {
          moveRefused.speed++;
          send(ws, { t: 'correct', x: me.x, y: me.y, reason: 'arena' });
          return;
        }
      }
      const denied = office.checkEntry(me, me.x, me.y, nx, ny);
      if (denied) {
        // Keep the old position and snap the client back.
        send(ws, {
          t: 'correct', x: me.x, y: me.y, reason: denied,
          ...(denied === 'locked' ? { deskId: deskAt(nx, ny)?.id } : denied === 'arena' ? {} : { areaId: areaAt(nx, ny)?.id }),
        });
        return;
      }
      const before = areaAt(me.x, me.y)?.id ?? null;
      const deskBefore = deskAt(me.x, me.y)?.id ?? null;
      if (moved) conn.placed = true;
      // A message that names no place leaves the person where the server had them: it does not say where they are.
      if (Number.isFinite(msg.x) && Number.isFinite(msg.y)) arrive(conn);
      if (allowance) {
        conn.allowance = allowance;
        conn.sentTo = conn.sentTo.filter((s) => Math.hypot(nx - s.x, ny - s.y) > 0.01);
      }
      me.x = nx;
      me.y = ny;
      conn.trail.push(nx, ny, officeNow());
      me.a = num(msg.a, -1e6, 1e6, me.a);
      me.mode = msg.mode === '3d' ? '3d' : '2d';
      me.moving = !!msg.moving;
      const after = areaAt(me.x, me.y)?.id ?? null;
      if (before !== after) {
        office.noteMove(me.memberId, before, after);
        syncJam(conn);
        syncPointing(conn);
        broadcastOffice();
      }
      const unlocked = office.afterMove(me);
      if (unlocked) broadcastOffice(); // leaving your desk unlocks it
      broadcast({ t: 'state', id: me.id, x: me.x, y: me.y, a: me.a, mode: me.mode, moving: me.moving }, ws);
      // A step into or out of an area or a desk can cross a privacy edge: its links are worked out at once, before any
      // call setup that follows. Steps within the same place are batched in busy moments (linkCoalesceMs).
      if (unlocked || before !== after || deskBefore !== (deskAt(me.x, me.y)?.id ?? null)) links.update();
      else links.markDirty();
    } else if (msg.t === 'jump') {
      // Only for show, but still limited: one jump at a time per person, told to everyone who is sent their moves.
      if (!jumpCooldown.ready(me.id)) return;
      broadcast({ t: 'jump', id: me.id }, ws);
    } else if (msg.t === 'cart') {
      // Only for show: no place, speed or door rule reads it.
      if (typeof msg.on !== 'boolean') return;
      if (msg.on === !!me.cart) return;
      if ((msg.on && arena.isPlayer(me.id)) || !within('cart', me.id)) {
        send(ws, { t: 'cart', id: me.id, on: !!me.cart }); // the browser already shows the change: tell it how things stand
        return;
      }
      setCart(conn, msg.on);
      broadcast({ t: 'cart', id: me.id, on: msg.on }, ws);
    } else if (msg.t === 'desk') {
      const fail = (error: string) => send(ws, { t: 'notify', kind: 'error', text: error });
      if (msg.op === 'claim') {
        const r = office.claim(me, typeof msg.deskId === 'string' ? msg.deskId : undefined);
        if (!r.ok) return fail(r.error);
      } else if (msg.op === 'unclaim') {
        office.unclaim(me.memberId);
      } else if (msg.op === 'lock') {
        const from = positionContext(me.x, me.y, me.id, office.linkInput());
        const r = office.lock(me);
        if (!r.ok) return fail(r.error);
        // The owner did not move and locking only narrows who can see: their own share goes on in the desk's new
        // context (who sees it still follows the links). Anyone else's share at the desk is left to the rules, as before.
        shares.rebase(me.id, from, positionContext(me.x, me.y, me.id, office.linkInput()));
      } else if (msg.op === 'unlock') {
        // Unlocking widens the audience, so a share never carries over it: it ends, as a share begun behind the lock
        // must never reach the neighbours.
        office.unlock(me.memberId);
      } else {
        return;
      }
      broadcastOffice();
      if (msg.op === 'claim' || msg.op === 'unclaim') broadcastLooks(); // the holder's look appears or goes with the claim
      links.update();
    } else if (msg.t === 'deskLook') {
      const refuse = (code: DeskLookError) => send(ws, { t: 'deskLookError', code, message: DESK_LOOK_MESSAGES[code] });
      if (me.memberId.startsWith('eph-')) return refuse('not-member');
      if (!looksCooldown.ready(`desklook:${me.memberId}`)) return refuse('rate');
      const deskId = office.deskOf(me.memberId);
      const target = deskId ? lookDeskFor(deskId) : null;
      if (!deskId || !target) return refuse('no-desk');
      if (msg.look === null) office.setDeskLook(me.memberId, null);
      else {
        const look = clampDeskLook(msg.look);
        if (!look) return refuse('unknown-item');
        const bad = validateDeskLook(look, target, currentCatalog());
        if (bad) return refuse(bad);
        office.setDeskLook(me.memberId, look);
      }
      broadcastLooks();
    } else if (msg.t === 'deskInvite') {
      if (!isMemberId(msg.memberId)) {
        send(ws, { t: 'notify', kind: 'error', text: 'That is not someone you can invite.' });
        return;
      }
      const guestId = msg.memberId.toLowerCase(); // ids are stored in lower case
      const invited = office.invite(me, guestId);
      if (!invited.ok) {
        send(ws, { t: 'notify', kind: 'error', text: invited.error });
        return;
      }
      if (!inviteCooldown.ready(`${me.memberId}>${guestId}`)) return; // invited already: the guest is not told again so soon
      const guest = [...conns.values()].find((c) => c.p.memberId === guestId);
      if (guest) sendTo(guest.p.id, { t: 'notify', kind: 'deskInvite', from: me.id, deskId: invited.deskId, text: me.name });
      else send(ws, { t: 'notify', kind: 'error', text: 'They are not online right now.' });
    } else if (msg.t === 'walkToDesk') {
      if (arena.isPlayer(me.id)) return void send(ws, { t: 'notify', kind: 'error', text: MATCH_REFUSED });
      const own = office.deskOf(me.memberId);
      const deskId = typeof msg.deskId === 'string' ? msg.deskId : own;
      const desk = deskId ? deskById(deskId) : undefined;
      const fail = (error: string) => send(ws, { t: 'notify', kind: 'error', text: error });
      if (!desk) return fail(deskId ? 'That desk does not exist.' : 'You have not claimed a desk yet.');
      if (desk.id === own) {
        expectArrival(conn, desk.seat.x + 0.5, desk.seat.y + 0.5);
        send(ws, { t: 'teleport', x: desk.seat.x + 0.5, y: desk.seat.y + 0.5, reason: 'desk' });
      } else if (office.isGuestOf(desk.id, me.memberId)) {
        const taken = new Set([...conns.values()].map((c) => `${Math.floor(c.p.x)},${Math.floor(c.p.y)}`));
        const spot = nearestFreeTileNear(desk.seat.x + 0.5, desk.seat.y + 0.5, taken);
        if (!spot) return fail('There is no room at that desk right now.');
        expectArrival(conn, spot.x, spot.y);
        send(ws, { t: 'teleport', ...spot, reason: 'desk' });
      } else {
        fail('You were not invited to that desk.');
      }
    } else if (msg.t === 'knock') {
      // Only a knock on a real room is counted: a mistaken one still gets its answer and does not hold up the next.
      const areaId = typeof msg.areaId === 'string' ? msg.areaId : '';
      const room = !!areaById(areaId)?.restricted;
      if (room && !knockCooldown.ready(me.memberId)) return;
      const knock = room ? office.knock(areaId, me) : null;
      if (!knock) {
        send(ws, { t: 'notify', kind: 'error', text: 'You cannot knock there.' });
        return;
      }
      for (const id of office.occupants(knock.areaId)) {
        sendTo(id, { t: 'notify', kind: 'knock', from: me.id, memberId: me.memberId, areaId: knock.areaId, text: me.name });
      }
    } else if (msg.t === 'admit') {
      const knock = typeof msg.areaId === 'string' && typeof msg.memberId === 'string'
        ? office.admit(msg.areaId, msg.memberId, !!msg.allow, me)
        : null;
      if (knock) sendTo(knock.playerId, { t: 'notify', kind: 'knockResult', areaId: knock.areaId, ok: !!msg.allow });
    } else if (msg.t === 'admin') {
      if (!conn.isAdmin) return;
      if (msg.op === 'reloadSprites') {
        if (!opts.spritesDir) return;
        sprites = loadSprites(opts.spritesDir);
        broadcast({ t: 'sprites', sprites: sprites.index }, ws);
        send(ws, { t: 'sprites', sprites: sprites.index, rejected: sprites.rejected, warnings: sprites.warnings });
        // Anyone wearing a sheet that is gone (or changed layer) goes back to the built-in character.
        for (const c of conns.values()) {
          const fixed = validateAvatarChoice(c.p.avatar, sprites.index, c.p.look);
          if (JSON.stringify(fixed) !== JSON.stringify(c.p.avatar)) {
            c.p.avatar = fixed;
            broadcast({ t: 'presence', id: c.p.id, avatar: fixed });
          }
        }
      } else if (msg.op === 'podMode') {
        if (office.setPodMode(String(msg.podId), msg.mode)) {
          broadcastOffice();
          links.update();
        }
      } else if (msg.op === 'building' && typeof msg.enabled === 'boolean') {
        if (office.buildingEnabled !== msg.enabled) {
          office.buildingEnabled = msg.enabled;
          office.save();
        }
        for (const o of conns.values()) send(o.ws, { t: 'building', enabled: office.buildingEnabled, canBuild: canBuild(o) });
      } else if (msg.op === 'helper' && typeof msg.enabled === 'boolean') {
        // Only with a service set up: with no key it stays unavailable and cannot be switched on.
        if (!msg.enabled || helper.configured) {
          if (office.helperEnabled !== msg.enabled) {
            office.helperEnabled = msg.enabled;
            office.save();
          }
          broadcastHelper();
          for (const o of conns.values()) sendAdminState(o); // every admin's switch shows the new setting
        }
      } else if (msg.op === 'arena' && typeof msg.enabled === 'boolean') {
        if (office.arenaEnabled !== msg.enabled) {
          office.arenaEnabled = msg.enabled;
          office.save();
        }
        if (!msg.enabled) arena.shutdown();
        broadcast(arena.summary()); // everyone's Arena panel shows the switch, with or without a match
        for (const o of conns.values()) sendAdminState(o);
      } else if (msg.op === 'areaAllowed' && areaById(String(msg.areaId)) && Array.isArray(msg.memberIds)) {
        const ids = msg.memberIds.filter(isUuid).slice(0, 200);
        office.setAreaAllowed(msg.areaId, ids.map((m) => m.toLowerCase()));
        sendAdminState(conn);
      }
    } else if (msg.t === 'reserve') {
      handleReserve({ ws, memberId: me.memberId, name: bookingName(conn), floodKey: reserveKey(me.memberId), label: who(me, logNames) }, msg);
    } else if (msg.t === 'chat') {
      // Per member, kept after they leave (swept once old), so reconnecting does not start a new minute. A guest gets a new
      // id with each connection, so for guests this stays per connection.
      if (!perMinute.take(`chat:${me.memberId}`, CHAT_PER_MINUTE)) return;
      const text = String(msg.text ?? '').trim().slice(0, 300);
      if (!text) return;
      // Refused, not kept for later: the page chose who should read it before it knew of any conversation.
      if (!conn.arrived) return void send(ws, { t: 'notify', kind: 'error', text: NOT_ARRIVED });
      // Chat follows where the sender stands, not who they are talking to: someone alone in a
      // meeting room still chats inside the room and never to the office. Nothing is stored, so
      // people who join later never see earlier messages.
      const input = office.linkInput();
      const ctx = positionContext(me.x, me.y, me.id, input);
      if (ctx !== 'open') {
        const out: ServerMsg = { t: 'chat', id: me.id, name: me.name, text, zone: ctx, scope: ctx.startsWith('desk:') ? 'desk' : 'area' };
        for (const c of conns.values()) {
          if (positionContext(c.p.x, c.p.y, c.p.id, input) === ctx) send(c.ws, out);
        }
      } else if (msg.to === 'nearby') {
        const members = links.conversationMembers(me.id);
        if (members.length < 2) {
          send(ws, { t: 'notify', kind: 'error', text: 'No one is nearby to hear that.' });
          return;
        }
        const out: ServerMsg = { t: 'chat', id: me.id, name: me.name, text, zone: null, scope: 'nearby' };
        for (const id of members) sendTo(id, out);
      } else {
        broadcast({ t: 'chat', id: me.id, name: me.name, text, zone: null, scope: 'office' });
      }
    } else if (msg.t === 'media') {
      // Do Not Disturb and the away statuses keep mic and camera off, even if a client asks otherwise.
      const off = devicesOff(me.status);
      const was = { mic: me.mic, cam: me.cam };
      me.mic = !!msg.mic && !off;
      me.cam = !!msg.cam && !off;
      // Talking only counts with the mic on; it decides who sends video in big meetings and is never passed on.
      if (msg.speaking !== undefined || (was.mic && !me.mic)) {
        links.noteSpeaking(me.id, me.mic && !!msg.speaking);
        links.markDirty();
      }
      // Everyone hears about a mic or camera change, and about a device request the status refused. A message that
      // only says who is talking sends nothing (Principle III).
      const changed = was.mic !== me.mic || was.cam !== me.cam;
      const refused = msg.speaking === undefined && ((!!msg.mic && !me.mic) || (!!msg.cam && !me.cam));
      if (changed || refused) broadcast({ t: 'presence', id: me.id, mic: me.mic, cam: me.cam }, ws);
    } else if (msg.t === 'status') {
      const next = cleanStatus(msg, Date.now());
      if (!next) {
        send(ws, { t: 'notify', kind: 'error', text: 'That status is not valid, or has already run out.' });
        return;
      }
      // A tab that reconnects re-sends what it remembers; another tab may have changed it since, so that one wins.
      const sibling = msg.resume === true ? tabsOf(conn).find((o) => o !== conn) : undefined;
      const now = Date.now();
      if (sibling) {
        conn.chosen = sibling.chosen;
        applyShown(conn, now);
      } else {
        // One member, one status: every tab of a signed-in member takes it.
        for (const tab of tabsOf(conn)) {
          tab.chosen = next;
          applyShown(tab, now);
        }
      }
      links.update();
    } else if (msg.t === 'statusPrefs') {
      if (typeof msg.autoMeeting !== 'boolean' || !within('statusPrefs', me.id)) return;
      for (const tab of tabsOf(conn)) tab.autoMeeting = msg.autoMeeting;
    } else if (msg.t === 'ring') {
      const target = typeof msg.to === 'string' ? byId.get(msg.to) : undefined;
      const key = `${me.id}>${msg.to}`;
      const fail = (text: string) => send(ws, { t: 'notify', kind: 'error', text });
      if (!target || target.p.id === me.id) return fail('You cannot ring them.');
      if (Date.now() - (rings.get(key) ?? 0) < RING_COOLDOWN_MS) return fail('Give them a moment before ringing again.');
      if (!within('ring', me.id)) return; // one ring a second to anyone: the rest are dropped
      rings.set(key, Date.now());
      sendTo(target.p.id, { t: 'notify', kind: 'ring', from: me.id, text: me.name });
      tellAway(ws, target);
    } else if (msg.t === 'ringReply') {
      const ringer = typeof msg.from === 'string' ? byId.get(msg.from) : undefined;
      const key = `${msg.from}>${me.id}`;
      const sentAt = rings.get(key);
      if (!ringer || sentAt === undefined) return; // no one rang us
      rings.delete(key);
      if (Date.now() - sentAt > RING_TTL_MS) return;
      const tell = (ok: boolean, text?: string) =>
        sendTo(ringer.p.id, { t: 'notify', kind: 'ringResult', from: me.id, ok, ...(text ? { text } : {}) });
      if (!msg.accept) return tell(false, `${me.name} is not coming over.`);
      if (arena.isPlayer(me.id)) {
        send(ws, { t: 'notify', kind: 'error', text: MATCH_REFUSED });
        return tell(false, `${me.name} is in a match.`);
      }
      const taken = new Set([...conns.values()].map((c) => `${Math.floor(c.p.x)},${Math.floor(c.p.y)}`));
      const spot = nearestFreeTileNear(ringer.p.x, ringer.p.y, taken);
      if (!spot) return tell(false, 'There is no room beside you.');
      // Accepting never gets someone into a room or desk they would otherwise be turned away from.
      const denied = office.checkEntry(me, me.x, me.y, spot.x, spot.y);
      if (denied) {
        send(ws, { t: 'notify', kind: 'error', text: `You cannot join ${ringer.p.name} there.` });
        return tell(false, `${me.name} cannot get in where you are.`);
      }
      expectArrival(conn, spot.x, spot.y);
      send(ws, { t: 'teleport', ...spot, reason: 'ring' });
      tell(true);
    } else if (msg.t === 'wave') {
      const target = typeof msg.to === 'string' ? byId.get(msg.to) : undefined;
      const key = `${me.id}>${msg.to}`;
      if (!target || target.p.id === me.id || Date.now() - (lastWave.get(key) ?? 0) < WAVE_COOLDOWN_MS) return;
      lastWave.set(key, Date.now());
      sendTo(target.p.id, { t: 'notify', kind: 'wave', from: me.id, text: me.name, reply: !!msg.reply });
      tellAway(ws, target);
    } else if (msg.t === 'avatar') {
      // Each change is a broadcast and a save: past a few a second the rest are dropped.
      if (!within('avatar', me.id)) return;
      if (arena.isPlayer(me.id)) {
        send(ws, { t: 'notify', kind: 'error', text: MATCH_REFUSED });
        send(ws, { t: 'presence', id: me.id, avatar: me.avatar });
        return;
      }
      me.avatar = validateAvatarChoice(msg.avatar, sprites.index, me.look);
      office.saveCharacter(me.memberId, me.avatar);
      broadcast({ t: 'presence', id: me.id, avatar: me.avatar }); // the sender too, in case we corrected it
    } else if (msg.t === 'share') {
      if (!within('share', me.id)) return;
      const now = Date.now();
      const share = validateShareMsg(msg);
      if (!share) return;
      if (!share.on) {
        shares.stop(me.id);
        send(ws, { t: 'shareState', on: false, reason: 'stopped' });
        links.update();
        return;
      }
      if (devicesOff(me.status)) return void send(ws, { t: 'shareState', on: false, reason: me.status.kind === 'dnd' ? 'dnd' : 'status' });
      if (arena.isPlayer(me.id)) {
        send(ws, { t: 'notify', kind: 'error', text: MATCH_REFUSED });
        return void send(ws, { t: 'shareState', on: false, reason: 'arena' });
      }
      // A share the rules would end at the next tick (alone on the open floor, away from a desk) is not accepted at all.
      const origin = positionContext(me.x, me.y, me.id, office.linkInput());
      const place = placeOf(me.id);
      if (!shares.has(me.id) && place && !shareKeeps(origin, place)) {
        return void send(ws, { t: 'shareState', on: false, reason: 'left' });
      }
      const started = shares.start(me.id, share, origin, links.conversationMembers(me.id), now);
      send(ws, started.ok ? { t: 'shareState', on: true, shareId: started.shareId } : { t: 'shareState', on: false, reason: started.reason });
      links.update();
    } else if (msg.t === 'arena') {
      if (!within('arena', me.id)) return;
      const fail = (text: string | null) => text && send(ws, { t: 'notify', kind: 'error', text });
      if (msg.op === 'start' || msg.op === 'join') {
        // A refused start or join changes nothing: asked before the share is touched.
        const no = arena.refusal(msg.op, me.id);
        if (no) return void fail(no);
        // Joining stops a screen share first: the share cannot go on inside a match.
        if (shares.stop(me.id)) {
          send(ws, { t: 'shareState', on: false, reason: 'arena' });
          links.update();
        }
        // Nobody plays in a go-cart: it goes before the match is told of them.
        if (me.cart) {
          setCart(conn, false);
          broadcast({ t: 'cart', id: me.id, on: false });
        }
        const wasPlayer = arena.isPlayer(me.id);
        const error = msg.op === 'start' ? arena.start(me.id) : arena.join(me.id);
        // The match speed check spends from where they stand as they come into the match, not from where they entered the office.
        if (!error && !wasPlayer) conn.allowance = freshAllowance(me.x, me.y, Date.now());
        fail(error);
      } else if (msg.op === 'leave') fail(arena.leave(me.id));
      else if (msg.op === 'begin') fail(arena.begin(me.id));
      else if (msg.op === 'stop') fail(arena.stop(me.id, conn.isAdmin));
      else if (msg.op === 'reset') fail(arena.reset(me.id));
    } else if (msg.t === 'fire') {
      if (!within('fire', me.id) || !Number.isFinite(msg.a) || !Number.isInteger(msg.seq)) return;
      arena.fire(me.id, msg.a, msg.seq);
    } else if (msg.t === 'buy') {
      if (!within('arena', me.id) || typeof msg.item !== 'string') return;
      const refused = arena.buy(me.id, msg.item);
      if (refused) send(ws, { t: 'notify', kind: 'error', text: refused });
    } else if (msg.t === 'jam' || msg.t === 'jamTrack' || msg.t === 'jamFail') {
      const adding = msg.t === 'jam' && msg.op === 'add';
      if (!perMinute.take(adding ? `jam-add:${me.id}` : `jam:${me.id}`, adding ? JAM_LIMITS.add : JAM_LIMITS.other)) {
        if (adding) send(ws, { t: 'notify', kind: 'error', text: REFUSALS.rate });
        return;
      }
      jam.handle(me.id, msg);
    } else if (msg.t === 'pointing') {
      const op = (msg as { op?: unknown }).op;
      const kind = op === 'comment' ? 'comment' : op === 'sync' || op === 'report' ? 'sync' : typeof op === 'string' && POINTING_CREATE.has(op) ? 'create' : 'edit';
      if (!perMinute.take(`pointing-${kind}:${me.id}`, POINTING_LIMITS[kind])) {
        if (pointingRateCooldown.ready(me.id)) send(ws, { t: 'pointingRefused', code: 'rate', text: POINTING_REFUSAL_TEXT.rate });
        return;
      }
      pointing.handle(me.id, msg);
    } else if (msg.t === 'ink' || msg.t === 'inkClear' || msg.t === 'inkAllow') {
      handleInk(ws, me, msg);
    } else if (msg.t === 'pet' || msg.t === 'plant') {
      const refuse = (code: CompanionError) => send(ws, { t: 'companionError', code, message: COMPANION_MESSAGES[code] });
      if (me.memberId.startsWith('eph-')) return refuse('not-member');
      if (!within('companion', me.id)) return refuse('rate');
      const member = { memberId: me.memberId, name: me.name };
      if (msg.t === 'pet') {
        const err =
          msg.op === 'adopt' ? book.adopt(member, msg.kind, msg.color, msg.name)
          : msg.op === 'edit' ? book.editPet(me.memberId, { name: msg.name, color: msg.color })
          : msg.op === 'remove' ? book.removePet(me.memberId)
          : 'bad';
        if (err) return refuse(err);
        if (msg.op === 'remove') {
          petSigs.delete(me.memberId);
          broadcast({ t: 'petGone', owner: me.memberId });
        } else {
          broadcastPet(me.memberId);
        }
      } else {
        const op = msg.op;
        const r =
          op === 'add' ? book.addPlant(member, msg.kind, msg.name)
          : op === 'place' || op === 'move' || op === 'unplace' || op === 'remove' || op === 'rename'
            ? book.plantOp(me.memberId, op, msg.id, op === 'rename' ? msg.name : undefined)
            : { error: 'bad' as const };
        if ('error' in r) return refuse(r.error);
        sendPlant(r);
      }
    } else if (msg.t === 'care') {
      const r = book.care({ id: me.id, memberId: me.memberId, name: me.name, x: me.x, y: me.y, inMatch: arena.isPlayer(me.id) }, msg.target, msg.action);
      if (!r.ok) return void send(ws, { t: 'companionError', code: r.code, message: COMPANION_MESSAGES[r.code] });
      const target = 'pet' in msg.target ? { pet: msg.target.pet } : { plant: msg.target.plant };
      broadcast({
        t: 'care', target, action: msg.action, by: me.name, at: r.at, react: r.react,
        ...(r.wateredDays !== undefined ? { wateredDays: r.wateredDays } : {}), ...(r.grew ? { grew: true } : {}),
      });
    } else if (msg.t === 'rtc') {
      // Call setup only travels between people who are currently linked.
      if (rawLength > MAX_RTC_BYTES) return;
      const rtcFlood = () => {
        if (floodLog.ready(`rtc:${me.id}`)) console.log(`rate limit: ${who(me, logNames)} sent too many "rtc" messages; extra ones are dropped`);
      };
      if (!within('rtc', me.id, rawLength)) return rtcFlood();
      if (typeof msg.to !== 'string' || !links.hasLink(me.id, msg.to)) return;
      if (!perSecond.take(`rtcPair:${me.id}>${msg.to}`, PER_SECOND.rtcPair, rawLength)) return rtcFlood();
      sendTo(msg.to, { t: 'rtc', from: me.id, data: msg.data });
    }
  }

  /**
   * A book or cancel on the reservation board. Malformed requests are dropped; every other one is answered with its `req`.
   * Check, change, save and broadcast happen in this one synchronous turn, so two overlapping books can never both win.
   */
  function handleReserve(booker: Booker, raw: Extract<ClientMsg, { t: 'reserve' }>) {
    const op = readReserve(raw);
    if (!op) return;
    const { ws, memberId } = booker;
    const refuse = (code: ReserveRefusal) => send(ws, { t: 'reserveResult', req: op.req, ok: false, code });
    // Per member, kept after they leave (swept once old), so a reconnect, a second tab or a board page does not start a new minute.
    if (!perMinute.take(booker.floodKey, RESERVE_PER_MINUTE)) return refuse('limit');
    if (!reservationBoard) return refuse('off');
    if (memberId.startsWith('eph-')) return refuse('guest');
    if (reservationBoard.readOnly) return refuse('read-only');
    if (op.op === 'book') {
      const result = reservationBoard.book(memberId, booker.name, op);
      if (!result.ok) {
        return send(ws, { t: 'reserveResult', req: op.req, ok: false, code: result.code, ...(result.conflict ? { conflict: result.conflict } : {}) });
      }
      broadcastBoard({ t: 'reservation', booking: result.booking });
      send(ws, { t: 'reserveResult', req: op.req, ok: true, id: result.booking.id });
      console.log(`reservation: ${booker.label} booked ${op.app} from ${new Date(op.start).toISOString()} for ${op.hours} h`);
    } else {
      const result = reservationBoard.cancel(memberId, op.id);
      if (!result.ok) return refuse(result.code);
      broadcastBoard({ t: 'reservationsGone', ids: [op.id] });
      send(ws, { t: 'reserveResult', req: op.req, ok: true, id: op.id });
      console.log(`reservation: ${booker.label} cancelled a booking`);
    }
  }
  /** A board page in the log: its connection number, with its first name only when LOG_NAMES is on. */
  const boardLabel = (b: BoardConn) => `board page ${who({ id: b.floodKey, name: b.name }, logNames)}`;

  /**
   * Pen ink on a share. The server keeps no stroke: it checks who may draw, and passes the ink on to the other members of the
   * sharer's conversation at once (not on the link tick).
   */
  function handleInk(ws: WebSocket, me: PlayerState, msg: Extract<ClientMsg, { t: 'ink' | 'inkClear' | 'inkAllow' }>) {
    const points = msg.t === 'ink' && Array.isArray(msg.pts) ? msg.pts.length / 2 : 0;
    if (!within('ink', me.id, points)) {
      if (inkSlowCooldown.ready(me.id)) send(ws, { t: 'inkSlow' });
      return;
    }

    const parsed = msg.t === 'ink' ? validateInk(msg) : msg.t === 'inkClear' ? validateInkClear(msg) : validateInkAllow(msg);
    if (!parsed) return;
    const rec = shares.byId(parsed.shareId);
    if (!rec) return;
    const isSharer = me.id === rec.sharer;
    const members = links.conversationMembers(rec.sharer);
    if (!isSharer && !members.includes(me.id)) return;
    const others = members.filter((id) => id !== me.id);

    if (msg.t === 'inkAllow') {
      if (!isSharer) return;
      const allow = parsed as { shareId: string; on: boolean };
      shares.setDrawing(me.id, allow.on);
      if (!allow.on) for (const id of others) sendTo(id, { t: 'inkClear', from: me.id, shareId: rec.shareId, scope: 'all' });
      links.update();
    } else if (msg.t === 'inkClear') {
      const clear = parsed as { shareId: string; scope: 'mine' | 'all' };
      if (clear.scope === 'all' && !isSharer) return;
      for (const id of others) sendTo(id, { t: 'inkClear', from: me.id, shareId: rec.shareId, scope: clear.scope });
    } else {
      if (!rec.drawing && !isSharer) return;
      for (const id of others) sendTo(id, { t: 'ink', from: me.id, ...(parsed as ReturnType<typeof validateInk> & object) });
    }
  }

  /** Takes a connection out of everything that knows it by its player id. The member's own state (desk, let-ins) stays. */
  function forget(c: Conn) {
    jam.leave(c.p.id, true);
    pointing.leave(c.p.id, true);
    conns.delete(c.ws);
    byId.delete(c.p.id);
    perMinute.forget(`jam:${c.p.id}`);
    perMinute.forget(`jam-add:${c.p.id}`);
    for (const kind of Object.keys(POINTING_LIMITS)) perMinute.forget(`pointing-${kind}:${c.p.id}`);
    pointingRateCooldown.forget(c.p.id);
    for (const what of Object.keys(PER_SECOND)) perSecond.forget(`${what}:${c.p.id}`);
    jumpCooldown.forget(c.p.id);
    inkSlowCooldown.forget(c.p.id);
    shares.stop(c.p.id);
    book.forgetCarer(c.p.id);
    sessions.delete(c.session);
    if (arena.isPlayer(c.p.id)) arena.leave(c.p.id); // the connection is already gone, so no one is teleported
    links.remove(c.p.id);
    for (const key of [...rings.keys(), ...lastWave.keys()]) {
      if (key.startsWith(`${c.p.id}>`) || key.endsWith(`>${c.p.id}`)) {
        rings.delete(key);
        lastWave.delete(key);
      }
    }
  }

  /**
   * Ends a connection whose page has come back on a new one. The member is still here, so their desk, invitations and
   * let-ins stay. Its socket is cut without a goodbye (nobody answers on it), and its `close` finds nothing left to do.
   */
  function retire(c: Conn) {
    try {
      forget(c);
    } finally {
      c.ws.terminate();
      broadcast({ t: 'leave', id: c.p.id });
      console.log(`- ${who(c.p, logNames)} (${conns.size} online)`);
    }
  }

  function onClose(ws: WebSocket) {
    // Before the early return below: a board page is in no other map, and each page load or reconnect would leave one entry.
    const page = boards.get(ws);
    if (page) {
      boards.delete(ws);
      for (const what of Object.keys(PER_SECOND)) perSecond.forget(`${what}:${page.floodKey}`);
    }
    const c = conns.get(ws);
    if (!c) return;
    forget(c);
    // Two tabs of one browser share a member id: only forget the member when their last tab goes.
    if (![...conns.values()].some((o) => o.p.memberId === c.p.memberId)) {
      office.leave(c.p.memberId);
      if (!c.p.memberId.startsWith('eph-')) book.departed(c.p.memberId);
    }
    broadcast({ t: 'leave', id: c.p.id });
    broadcastOffice();
    links.update();
    console.log(`- ${who(c.p, logNames)} (${conns.size} online)`);
  }

  // With sign-in on: a page signed in more than a day ago is asked to sign in again, at the first sweep when its person
  // is not in a call (a call is never cut). One sweep a minute over the open sockets; no timer with sign-in off.
  const signInNow = opts.signIn?.now ?? Date.now;
  const staySweep = opts.signIn
    ? setInterval(guarded('sign-in stay', () => {
        const t = signInNow();
        for (const ws of wss.clients) {
          const identity = socketIds.get(ws);
          if (!identity || !overStay(identity, t)) continue;
          const c = conns.get(ws);
          if (c && links.conversationMembers(c.p.id).length > 0) continue;
          ws.close(SIGNED_OUT_CLOSE, 'sign in again');
        }
      }), opts.signIn.sweepMs ?? 60_000)
    : undefined;
  staySweep?.unref();

  // Drop connections that stop answering pings (closed laptops, dead Wi-Fi).
  const pinger = setInterval(guarded('ping', () => {
    for (const ws of wss.clients) {
      if (refusedSockets.has(ws)) continue; // closing already, and cut soon
      if (!alive.has(ws)) {
        ws.terminate();
        continue;
      }
      alive.delete(ws);
      ws.ping();
    }
  }), opts.pingMs ?? 5000);
  pinger.unref();

  /**
   * Stops the office. From the first line it takes no new work: new sockets and API writes get 503, socket messages
   * are dropped, so nothing is confirmed that the save below does not keep. Then the saves, in the order they always
   * ran; then every page gets close code 1012 (it reconnects to the next process); after at most 2 s the pages that did
   * not answer are cut, and so is any HTTP request still open (an item-helper draft waiting on its service).
   */
  let closing: Promise<void> | undefined;
  async function shutDown(): Promise<void> {
    draining = true;
    links.stop();
    store?.flush(false); // the last attempt
    clearInterval(pinger);
    clearInterval(staySweep);
    clearInterval(pruner);
    clearInterval(arenaTimer);
    clearInterval(jamTimer);
    pointing.close(); // the last saves (later ones are ignored), then the clock stops
    clearInterval(pointingTimer);
    clearInterval(reservationTimer);
    reservationBoard?.close(); // every change was written when it was made; this retries one that failed
    clearInterval(seasonTimer);
    clearInterval(moveLogTimer);
    clearInterval(relayTimer);
    logMoveRefused(true);
    const open = [...wss.clients];
    for (const ws of open) ws.close(1012, 'office restarting');
    await new Promise<void>((resolve) => {
      const grace = setTimeout(resolve, CLOSE_GRACE_MS);
      const check = () => {
        if (open.every((ws) => ws.readyState === WebSocket.CLOSED)) {
          clearTimeout(grace);
          resolve();
        }
      };
      for (const ws of open) ws.once('close', check);
      check();
    });
    for (const ws of wss.clients) ws.terminate();
    server.closeAllConnections();
    server.off('upgrade', bareUpgrade); // alone it would leave a late upgrade hanging
    await new Promise<void>((resolve) => wss.close(() => server.close(() => resolve())));
  }

  return new Promise((resolve, reject) => {
    // The WebSocket server re-emits the HTTP server's errors (listen failures included) and would throw
    // them if nobody listened, so listen there.
    const fail = (err: unknown) => {
      links.stop();
      clearInterval(pinger);
      clearInterval(staySweep);
      clearInterval(pruner);
      clearInterval(arenaTimer);
      clearInterval(jamTimer);
      clearInterval(pointingTimer);
      clearInterval(reservationTimer);
      reservationBoard?.close();
      clearInterval(seasonTimer);
      clearInterval(moveLogTimer);
      clearInterval(relayTimer);
      reject(err); // e.g. the port is already in use
    };
    wss.once('error', fail);
    const listen = () =>
      server.listen(opts.port, () => {
        const port = (server.address() as AddressInfo).port;
        resolve({
          port,
          startedWith: layouts.startedWith,
          linkStats: () => links.stats(),
          moveStats: () => ({ ...moveRefused }),
          pointingStats: () => pointing.stats(),
          boardStats: () => ({ open: boards.size }),
          close: () => (closing ??= shutDown()),
        });
      });
    if (!opts.signIn) {
      listen();
      return;
    }
    // Sign-in on: its module (and its library) is loaded now, before the first request can arrive.
    const config = opts.signIn;
    if (config.mode === 'portal') {
      Promise.resolve()
        .then(opts.portalLoader ?? (() => import('./portal')))
        .then((mod) => {
          signIn = mod.createPortal(config);
          listen();
        })
        .catch(fail);
      return;
    }
    const load = opts.signInLoader ?? (() => import('./oidc'));
    Promise.resolve()
      .then(load)
      .then((mod) => {
        signIn = mod.createSignIn({
          ...config,
          clientAddress: (req) => apiContext.clientAddress(req),
          allowedOrigins,
        });
        listen();
      }, fail);
  });
}
