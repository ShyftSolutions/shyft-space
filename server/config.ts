/**
 * The server's settings, read from the environment once at start. Every default is today's behaviour, so
 * `npm run dev` with no settings runs as before. Each bad value gives one plain line naming the setting; a secret or a
 * value that failed as a URL is never repeated in it (it could hold a password), only what is wrong with it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseTrustProxy, type TrustProxy } from './client-address';
import { parseAllowedOrigins } from './origin';
import { parseFrameAncestors } from './safety-headers';
import { START_OFFICES, type StartOffice } from './layout-store';
import type { TurnConfig } from './turn';
import { missingSwitch, parseSignIn, type SignInConfig } from './sign-in';
import { DEFAULT_APPS, parseApps, type ReservationApp } from '../shared/reservations';

export type IceServer = { urls: string | string[]; username?: string; credential?: string };

export interface Config {
  /** PORT; 3001 when unset or empty, 0 picks a free port. */
  port: number;
  /** DATA_DIR: where saved state lives (`<root>/data` by default). */
  dataDir: string;
  /** SPRITES_DIR: the sprite folder (`<root>/sprites` by default). */
  spritesDir: string;
  /** QUAKE_DIR: the folder `npm run quake:setup` fills (`<root>/quake` by default); missing or empty = not installed. */
  quakeDir: string;
  /** START_OFFICE: the office a data folder without one starts with; `default` unless set. */
  startOffice: StartOffice;
  /** PUBLIC_URL, normalised: the address people open the office at. */
  publicUrl?: string;
  /** The origin of PUBLIC_URL; also in `allowedOrigins`. */
  publicOrigin?: string;
  /** TRUST_PROXY: the proxies whose X-Forwarded-For header counts for the per-address limit; null = off. */
  trustProxy: TrustProxy;
  /** LOG_NAMES: whether join/leave lines carry display names (on by default) or ids only. */
  logNames: boolean;
  /** APP_REVISION: the build's commit, `unknown` by default. */
  revision: string;
  /** ADMIN_TOKEN, as given. */
  adminToken?: string;
  /** ALLOWED_ORIGINS plus the origin of PUBLIC_URL. */
  allowedOrigins: string[];
  /** FRAME_ANCESTORS: origins besides the office itself that may show it in a frame (none by default). */
  frameAncestors: string[];
  /** MAX_SOCKETS: all open WebSocket connections; one more is refused with 503. Default 500. */
  maxSockets: number;
  /** MAX_SOCKETS_PER_ADDRESS: open connections from one client address (TRUST_PROXY counts); one more is refused with 429. Default 100. */
  maxSocketsPerAddress: number;
  /** STUN and, with TURN_URL and no TURN_SECRET, those addresses with their fixed login. */
  ice: IceServer[];
  /** With TURN_SECRET: the relay each page gets its own time-limited logins for (server/turn.ts). */
  turn?: TurnConfig;
  /** OFFICE_FAKE_DATE in ms: the server's clock starts there and runs on. */
  fakeDate?: number;
  /** OFFICE_HEMISPHERE: `south`, anything else `north`. */
  hemisphere: 'north' | 'south';
  /** SIGN_IN=oidc or portal and its companions; undefined = sign-in off (the default). */
  signIn?: SignInConfig;
  /** RESERVATION_APPS: what the reservation board offers; the six by default, null = the board is off (`off`). */
  reservationApps: ReservationApp[] | null;
}

export type ConfigResult = { ok: true; config: Config } | { ok: false; errors: string[] };

const REVISION = /^[A-Za-z0-9._-]{1,64}$/;
const TURN_TTL_DEFAULT_S = 86400;
const TURN_TTL_MIN_S = 600;
const TURN_TTL_MAX_S = 172800;
const TURN_SECRET_MIN = 32;
const SOCKETS_MAX = 10000;

/** Turns the environment into settings, or every problem with it. `root` is the repository folder. */
export function readConfig(env: Record<string, string | undefined>, root: string): ConfigResult {
  const errors: string[] = [];
  const set = (key: string): string | undefined => (env[key] === undefined || env[key] === '' ? undefined : env[key]);

  let port = 3001;
  const portText = set('PORT')?.trim();
  if (portText !== undefined) {
    const value = /^\d{1,5}$/.test(portText) ? Number(portText) : NaN;
    if (value >= 0 && value <= 65535) port = value;
    else errors.push(`PORT must be a whole number from 0 to 65535, not ${JSON.stringify(set('PORT'))}`);
  }

  const dataText = set('DATA_DIR');
  const dataDir = dataText === undefined ? path.join(root, 'data') : path.resolve(dataText);

  const spritesText = set('SPRITES_DIR');
  const spritesDir = spritesText === undefined ? path.join(root, 'sprites') : path.resolve(spritesText);
  if (spritesText !== undefined) {
    let isDir = false;
    try {
      isDir = fs.statSync(spritesDir).isDirectory();
    } catch {
      isDir = false;
    }
    if (!isDir) errors.push(`SPRITES_DIR must be an existing folder, not ${JSON.stringify(spritesText)}`);
  }

  // Not checked here: the game is optional, so a missing folder is never a reason not to start.
  const quakeText = set('QUAKE_DIR');
  const quakeDir = quakeText === undefined ? path.join(root, 'quake') : path.resolve(quakeText);

  let startOffice: StartOffice = 'default';
  const officeText = set('START_OFFICE');
  if (officeText !== undefined) {
    const known = START_OFFICES.find((name) => name === officeText.trim());
    if (known) startOffice = known;
    else errors.push(`START_OFFICE must be ${START_OFFICES.join(' or ')}, not ${JSON.stringify(officeText)}`);
  }

  let publicUrl: string | undefined;
  let publicOrigin: string | undefined;
  const publicText = set('PUBLIC_URL');
  if (publicText !== undefined) {
    let url: URL | undefined;
    try {
      url = new URL(publicText.trim());
    } catch {
      errors.push('PUBLIC_URL is not a valid URL (expected something like https://office.example)');
    }
    if (url) {
      if (url.protocol !== 'http:' && url.protocol !== 'https:') errors.push('PUBLIC_URL must start with http:// or https://');
      else if (url.username || url.password) errors.push('PUBLIC_URL must not contain a user name or password');
      else if (url.search || url.hash || publicText.includes('?') || publicText.includes('#')) errors.push('PUBLIC_URL must not contain a query (?) or a fragment (#)');
      else {
        publicUrl = url.href;
        publicOrigin = url.origin;
      }
    }
  }

  const half = missingSwitch(env);
  if (half) errors.push(half);
  const signInResult = parseSignIn(env, publicUrl);
  errors.push(...signInResult.errors);

  const trust = parseTrustProxy(env.TRUST_PROXY);
  if (!trust.ok) errors.push(trust.error);

  let logNames = true;
  const namesText = set('LOG_NAMES');
  if (namesText !== undefined) {
    const value = namesText.trim().toLowerCase();
    if (value === '0' || value === 'false' || value === 'no') logNames = false;
    else if (value !== '1' && value !== 'true' && value !== 'yes') errors.push(`LOG_NAMES must be 1, true, yes, 0, false or no, not ${JSON.stringify(namesText)}`);
  }

  let revision = 'unknown';
  const revisionText = set('APP_REVISION');
  if (revisionText !== undefined) {
    if (REVISION.test(revisionText)) revision = revisionText;
    else errors.push('APP_REVISION must be 1 to 64 letters, digits, dots, dashes or underscores');
  }

  const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);
  if (publicOrigin && !allowedOrigins.includes(publicOrigin)) allowedOrigins.push(publicOrigin);

  // MAX_SOCKETS and MAX_SOCKETS_PER_ADDRESS: whole numbers from 1 to 10000.
  const count = (key: string, fallback: number): number => {
    const text = set(key)?.trim();
    if (text === undefined) return fallback;
    const value = /^\d{1,5}$/.test(text) ? Number(text) : NaN;
    if (value >= 1 && value <= SOCKETS_MAX) return value;
    errors.push(`${key} must be a whole number from 1 to ${SOCKETS_MAX}, not ${JSON.stringify(set(key))}`);
    return fallback;
  };
  const maxSockets = count('MAX_SOCKETS', 500);
  const maxSocketsPerAddress = count('MAX_SOCKETS_PER_ADDRESS', 100);

  const frame = parseFrameAncestors(env.FRAME_ANCESTORS);
  if (!frame.ok) errors.push(frame.error);

  // TURN_URL: one address, or several separated by commas, each stun:, stuns:, turn: or turns:. Never repeated in an
  // error (it could hold a password).
  let turnUrls: string[] | undefined;
  const turnUrlText = set('TURN_URL');
  if (turnUrlText !== undefined) {
    const list = turnUrlText.split(',').map((u) => u.trim());
    if (list.every((u) => /^(turns?|stuns?):\S+$/i.test(u))) turnUrls = list;
    else errors.push('TURN_URL must be one or more addresses separated by commas, each starting with turn:, turns:, stun: or stuns:');
  }
  const isRelay = (u: string) => /^turns?:/i.test(u);

  // TURN_SECRET: the relay's shared secret; every welcome then carries a fresh login that lasts TURN_TTL_S. Empty or
  // only spaces counts as unset.
  let turn: TurnConfig | undefined;
  const turnSecret = set('TURN_SECRET')?.trim() || undefined;
  if (turnSecret !== undefined) {
    let ttlS = TURN_TTL_DEFAULT_S;
    const ttlText = set('TURN_TTL_S')?.trim();
    if (ttlText !== undefined) {
      const value = /^\d{1,7}$/.test(ttlText) ? Number(ttlText) : NaN;
      if (value >= TURN_TTL_MIN_S && value <= TURN_TTL_MAX_S) ttlS = value;
      else errors.push(`TURN_TTL_S must be a whole number of seconds from ${TURN_TTL_MIN_S} to ${TURN_TTL_MAX_S}, not ${JSON.stringify(set('TURN_TTL_S'))}`);
    }
    // Every member sees logins made with it, so a short secret could be guessed from one of them offline.
    if (turnSecret.length < TURN_SECRET_MIN) {
      errors.push(`TURN_SECRET must be at least ${TURN_SECRET_MIN} characters; make one with \`openssl rand -hex 32\``);
    }
    if (turnUrlText === undefined) errors.push('TURN_SECRET needs TURN_URL, the relay address the logins are for');
    else if (set('TURN_USER') !== undefined || set('TURN_PASS') !== undefined) {
      errors.push('TURN_SECRET and TURN_USER/TURN_PASS are two ways to log in to the relay: choose one way and leave the other unset');
    } else if (turnUrls && !turnUrls.every(isRelay)) {
      errors.push('TURN_URL may hold only turn: or turns: addresses when TURN_SECRET is set');
      turnUrls = undefined;
    }
    if (turnUrls) turn = { urls: turnUrls, secret: turnSecret, ttlS };
  } else if (turnUrls?.some(isRelay) && (set('TURN_USER') === undefined || set('TURN_PASS') === undefined)) {
    // Browsers refuse every call, not only relayed ones, when a turn: address comes without a login.
    errors.push('TURN_URL has a relay address, which needs a login: set both TURN_USER and TURN_PASS, or TURN_SECRET');
  }

  // Today's list: Google's STUN server, plus TURN_URL with its fixed login (if any) when TURN_SECRET is not set.
  const ice: IceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
  if (turnUrls && !turnSecret) {
    ice.push({ urls: turnUrls.length === 1 ? (env.TURN_URL as string) : turnUrls, username: env.TURN_USER, credential: env.TURN_PASS });
  }

  // OFFICE_FAKE_DATE starts the server's clock at that date and time and lets it run on (for checking seasons and daylight).
  let fakeDate: number | undefined;
  if (env.OFFICE_FAKE_DATE) {
    const parsed = Date.parse(env.OFFICE_FAKE_DATE);
    if (Number.isNaN(parsed)) errors.push(`OFFICE_FAKE_DATE is not a date: ${JSON.stringify(env.OFFICE_FAKE_DATE)}`);
    else fakeDate = parsed;
  }
  const hemisphere = env.OFFICE_HEMISPHERE === 'south' ? 'south' : 'north';

  // RESERVATION_APPS: `id:Name,id:Name,…` (1 to 12), or `off`; unset is the six the team has always had. A change needs a restart.
  let reservationApps: ReservationApp[] | null = DEFAULT_APPS.map((a) => ({ ...a }));
  const appsText = set('RESERVATION_APPS');
  if (appsText !== undefined) {
    const parsed = parseApps(appsText);
    if ('errors' in parsed) errors.push(...parsed.errors);
    else reservationApps = parsed.apps;
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    config: {
      port,
      dataDir,
      spritesDir,
      quakeDir,
      startOffice,
      publicUrl,
      publicOrigin,
      trustProxy: trust.ok ? trust.trust : null,
      logNames,
      revision,
      adminToken: env.ADMIN_TOKEN,
      allowedOrigins,
      frameAncestors: frame.ok ? frame.origins : [],
      maxSockets,
      maxSocketsPerAddress,
      ice,
      turn,
      fakeDate,
      hemisphere,
      signIn: signInResult.signIn,
      reservationApps,
    },
  };
}
