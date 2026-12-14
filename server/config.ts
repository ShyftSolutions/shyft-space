/**
 * The server's settings, read from the environment once at start. Every default is today's behaviour, so
 * `npm run dev` with no settings runs as before. Each bad value gives one plain line naming the setting; a secret or a
 * value that failed as a URL is never repeated in it (it could hold a password), only what is wrong with it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseTrustProxy, type TrustProxy } from './client-address';
import { parseAllowedOrigins } from './origin';

export type IceServer = { urls: string | string[]; username?: string; credential?: string };

export interface Config {
  /** PORT; 3001 when unset or empty, 0 picks a free port. */
  port: number;
  /** DATA_DIR: where saved state lives (`<root>/data` by default). */
  dataDir: string;
  /** SPRITES_DIR: the sprite folder (`<root>/sprites` by default). */
  spritesDir: string;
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
  /** STUN and, with TURN_URL, the TURN relay. */
  ice: IceServer[];
  /** OFFICE_FAKE_DATE in ms: the server's clock starts there and runs on. */
  fakeDate?: number;
  /** OFFICE_HEMISPHERE: `south`, anything else `north`. */
  hemisphere: 'north' | 'south';
}

export type ConfigResult = { ok: true; config: Config } | { ok: false; errors: string[] };

const REVISION = /^[A-Za-z0-9._-]{1,64}$/;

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

  // Today's list: Google's STUN server, plus a TURN relay when TURN_URL is set.
  const ice: IceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
  if (env.TURN_URL) ice.push({ urls: env.TURN_URL, username: env.TURN_USER, credential: env.TURN_PASS });

  // OFFICE_FAKE_DATE starts the server's clock at that date and time and lets it run on (for checking seasons and daylight).
  let fakeDate: number | undefined;
  if (env.OFFICE_FAKE_DATE) {
    const parsed = Date.parse(env.OFFICE_FAKE_DATE);
    if (Number.isNaN(parsed)) errors.push(`OFFICE_FAKE_DATE is not a date: ${JSON.stringify(env.OFFICE_FAKE_DATE)}`);
    else fakeDate = parsed;
  }
  const hemisphere = env.OFFICE_HEMISPHERE === 'south' ? 'south' : 'north';

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    config: {
      port,
      dataDir,
      spritesDir,
      publicUrl,
      publicOrigin,
      trustProxy: trust.ok ? trust.trust : null,
      logNames,
      revision,
      adminToken: env.ADMIN_TOKEN,
      allowedOrigins,
      ice,
      fakeDate,
      hemisphere,
    },
  };
}
