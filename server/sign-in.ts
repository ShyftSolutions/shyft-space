/**
 * Signing in (pure rules): the settings, the signed cookies, which paths need a sign-in and what `/api/me` answers.
 * Nothing here talks to the network; `server/oidc.ts` does that and is loaded only when sign-in is on.
 *
 * A cookie value is `base64url(JSON payload) + "." + base64url(HMAC-SHA256(secret, purpose + "." + payloadPart))`.
 * The purpose (`session` or `flow`) is part of what is signed, so one kind can never be used as the other.
 */
import crypto from 'node:crypto';
import { isUuid } from '../shared/member';

/** Who a signed-in connection is. `iat` is when the person signed in, `exp` when that sign-in stops opening connections. */
export type Identity = { memberId: string; name: string; sid: string; iat: number; exp: number };

export type SignInConfig = {
  mode: 'oidc';
  /** Exactly as given (trailing slash included): the provider's discovered issuer must match it. */
  issuerUrl: string;
  clientId: string;
  clientSecret: string;
  sessionSecret: string;
  /** The office's normalised PUBLIC_URL. */
  publicUrl: string;
};

export type Purpose = 'session' | 'flow';
export type Note = 'signed-out' | 'failed';

export type SessionPayload = { v: 1; sub: string; name: string; sid: string; iat: number; exp: number };
export type FlowPayload = { v: 1; state: string; nonce: string; verifier: string; exp: number };

/** A sign-in opens new connections for 12 hours. */
export const SESSION_MS = 12 * 60 * 60 * 1000;
/** The browser keeps the cookie 24 hours, so an open page's pictures and API calls keep working past the 12. */
export const COOKIE_MAX_AGE_S = 24 * 60 * 60;
/** A sign-in started at the provider must come back within 10 minutes. */
export const FLOW_MS = 10 * 60 * 1000;
/** The close code a socket gets when its sign-in ends (signed out, or the longest stay is over). */
export const SIGNED_OUT_CLOSE = 4401;
/** The longest a page stays in on one sign-in: after a day it is asked to sign in again, never during a call. */
export const MAX_STAY_MS = 24 * 60 * 60 * 1000;

/** Whether a sign-in began more than the longest stay ago. */
export const overStay = (identity: { iat: number }, now: number) => now - identity.iat > MAX_STAY_MS;

const MAX_COOKIE_VALUE = 3 * 1024;
const MAX_NAME = 64;
const MAX_COOKIE_PAIRS = 50;
const B64U = /^[A-Za-z0-9_-]+$/;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const CLIENT_ID = /^[\x21-\x7e]{1,200}$/;
const COOKIE_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

// --- settings -----------------------------------------------------------------------------------------------

/** Checks a URL setting: https, or http on a loopback host only; no user, password, query or fragment. */
function urlProblem(name: string, text: string): string | undefined {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return `${name} is not a valid URL`;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return `${name} must start with https://`;
  if (url.protocol === 'http:' && !LOOPBACK_HOSTS.has(url.hostname)) return `${name} must use https:// (http:// only on localhost, 127.0.0.1 or [::1])`;
  if (url.username || url.password) return `${name} must not contain a user name or password`;
  if (url.search || url.hash || text.includes('?') || text.includes('#')) return `${name} must not contain a query (?) or a fragment (#)`;
  return undefined;
}

/**
 * Reads SIGN_IN and its companions. Unset, empty or `off` = off, and then the OIDC settings are ignored entirely.
 * `publicUrl` is the office's PUBLIC_URL as config.ts normalised it (undefined when unset or refused there).
 * Each problem is one line naming the setting; secrets and URL values are never repeated.
 */
export function parseSignIn(
  env: Record<string, string | undefined>,
  publicUrl: string | undefined,
): { signIn?: SignInConfig; errors: string[] } {
  const mode = (env.SIGN_IN ?? '').trim().toLowerCase();
  if (mode === '' || mode === 'off') return { errors: [] };
  if (mode !== 'oidc') return { errors: ['SIGN_IN must be off or oidc'] };

  const errors: string[] = [];
  const issuerUrl = (env.OIDC_ISSUER_URL ?? '').trim();
  if (!issuerUrl) errors.push('OIDC_ISSUER_URL must be set when SIGN_IN=oidc');
  else {
    const problem = urlProblem('OIDC_ISSUER_URL', issuerUrl);
    if (problem) errors.push(problem);
  }
  const clientId = (env.OIDC_CLIENT_ID ?? '').trim();
  if (!clientId) errors.push('OIDC_CLIENT_ID must be set when SIGN_IN=oidc');
  else if (!CLIENT_ID.test(clientId)) errors.push('OIDC_CLIENT_ID must be 1 to 200 visible characters with no spaces');
  const clientSecret = env.OIDC_CLIENT_SECRET ?? '';
  if (!clientSecret) errors.push('OIDC_CLIENT_SECRET must be set when SIGN_IN=oidc');
  const sessionSecret = env.SESSION_SECRET ?? '';
  if (!sessionSecret) errors.push('SESSION_SECRET must be set when SIGN_IN=oidc (at least 32 characters)');
  else if (sessionSecret.length < 32) errors.push('SESSION_SECRET must be at least 32 characters');
  if (publicUrl === undefined) {
    // When PUBLIC_URL was given but refused, config.ts has already said why.
    if (!env.PUBLIC_URL) errors.push('PUBLIC_URL must be set when SIGN_IN=oidc');
  } else {
    const problem = urlProblem('PUBLIC_URL', publicUrl);
    if (problem) errors.push(`${problem} when SIGN_IN=oidc`);
  }
  if (errors.length > 0 || publicUrl === undefined) return { errors };
  return { signIn: { mode: 'oidc', issuerUrl, clientId, clientSecret, sessionSecret, publicUrl }, errors };
}

// --- sealed values ------------------------------------------------------------------------------------------

const macOf = (purpose: Purpose, payloadPart: string, secret: string) =>
  crypto.createHmac('sha256', secret).update(`${purpose}.${payloadPart}`).digest();

export function seal(purpose: Purpose, payload: object, secret: string): string {
  const part = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${part}.${macOf(purpose, part, secret).toString('base64url')}`;
}

/** The payload if `value` was sealed for `purpose` with `secret` and has `v: 1`; null otherwise. Expiry is the caller's. */
export function open(purpose: Purpose, value: string, secret: string): Record<string, unknown> | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_COOKIE_VALUE) return null;
  const parts = value.split('.');
  if (parts.length !== 2) return null;
  const [part, macText] = parts;
  if (!B64U.test(part) || !B64U.test(macText)) return null;
  const given = Buffer.from(macText, 'base64url');
  const expected = macOf(purpose, part, secret);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null;
  if ((payload as { v?: unknown }).v !== 1) return null;
  return payload as Record<string, unknown>;
}

const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

/** A new sign-in for `sub` (lower-cased), starting at `now`. */
export function newSession(sub: string, name: string, now: number): SessionPayload {
  return { v: 1, sub: sub.toLowerCase(), name: clampName(name), sid: crypto.randomBytes(16).toString('hex'), iat: now, exp: now + SESSION_MS };
}

export const sealSession = (s: SessionPayload, secret: string) => seal('session', s, secret);
export const sealFlow = (f: FlowPayload, secret: string) => seal('flow', f, secret);

export function openSession(value: string, secret: string): SessionPayload | null {
  const p = open('session', value, secret);
  if (!p) return null;
  if (!isUuid(p.sub) || p.sub !== p.sub.toLowerCase()) return null;
  if (typeof p.name !== 'string' || p.name.length > MAX_NAME * 2) return null;
  if (typeof p.sid !== 'string' || !/^[0-9a-f]{32}$/.test(p.sid)) return null;
  if (!isTime(p.iat) || !isTime(p.exp)) return null;
  return { v: 1, sub: p.sub, name: p.name, sid: p.sid, iat: p.iat, exp: p.exp };
}

export function openFlow(value: string, secret: string): FlowPayload | null {
  const p = open('flow', value, secret);
  if (!p) return null;
  if (!isText(p.state, 200) || !isText(p.nonce, 200) || !isText(p.verifier, 200) || !isTime(p.exp)) return null;
  return { v: 1, state: p.state, nonce: p.nonce, verifier: p.verifier, exp: p.exp };
}

// --- cookies ------------------------------------------------------------------------------------------------

const isHttps = (publicUrl: string) => publicUrl.startsWith('https:');

export function cookieNames(publicUrl: string): { session: string; flow: string; note: string } {
  return isHttps(publicUrl)
    ? { session: '__Host-shyft-office', flow: '__Secure-shyft-office-flow', note: 'shyft-office-note' }
    : { session: 'shyft-office-session', flow: 'shyft-office-flow', note: 'shyft-office-note' };
}

function cookie(publicUrl: string, name: string, value: string, path: string, maxAge: number | undefined): string {
  const parts = [`${name}=${value}`, 'HttpOnly', 'SameSite=Lax', `Path=${path}`];
  if (maxAge !== undefined) parts.push(`Max-Age=${maxAge}`);
  if (isHttps(publicUrl)) parts.push('Secure');
  return parts.join('; ');
}

export const setSessionCookie = (publicUrl: string, value: string) => cookie(publicUrl, cookieNames(publicUrl).session, value, '/', COOKIE_MAX_AGE_S);
export const clearSessionCookie = (publicUrl: string) => cookie(publicUrl, cookieNames(publicUrl).session, '', '/', 0);
export const setFlowCookie = (publicUrl: string, value: string) => cookie(publicUrl, cookieNames(publicUrl).flow, value, '/auth', FLOW_MS / 1000);
export const clearFlowCookie = (publicUrl: string) => cookie(publicUrl, cookieNames(publicUrl).flow, '', '/auth', 0);
/** The note lasts for the browser session: it tells the page why it is signed out. */
export const setNoteCookie = (publicUrl: string, note: Note) => cookie(publicUrl, cookieNames(publicUrl).note, note, '/', undefined);
export const clearNoteCookie = (publicUrl: string) => cookie(publicUrl, cookieNames(publicUrl).note, '', '/', 0);

/** A Cookie header as name → value. The first value of a name wins; malformed pairs are skipped; at most 50 pairs. */
export function parseCookieHeader(header: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (typeof header !== 'string') return out;
  let seen = 0;
  for (const raw of header.split(';')) {
    if (seen >= MAX_COOKIE_PAIRS) break;
    seen++;
    const at = raw.indexOf('=');
    if (at < 0) continue;
    const name = raw.slice(0, at).trim();
    if (!COOKIE_NAME.test(name)) continue;
    if (!out.has(name)) out.set(name, raw.slice(at + 1).trim());
  }
  return out;
}

/** Reads the note cookie, if it holds a known note. */
export function noteOf(cookies: Map<string, string>, publicUrl: string): Note | undefined {
  const v = cookies.get(cookieNames(publicUrl).note);
  return v === 'signed-out' || v === 'failed' ? v : undefined;
}

// --- gates and answers --------------------------------------------------------------------------------------

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** Whether a (decoded) path is served without a sign-in: everything but /api (except /api/me), /sprites and /objects. */
export function isOpenPath(path: string): boolean {
  if (path === '/api/me') return true;
  return !under(path, '/api') && !under(path, '/sprites') && !under(path, '/objects');
}

export type MeBody =
  | { signIn: 'off' }
  | { signIn: 'on'; signedIn: false; note?: Note }
  | { signIn: 'on'; signedIn: true; memberId: string; name: string };

/** What `GET /api/me` answers: off, signed out (401, with the note) or who you are. */
export function meAnswer(mode: 'off' | 'on', identity: Identity | null, note: Note | undefined): { status: number; body: MeBody } {
  if (mode === 'off') return { status: 200, body: { signIn: 'off' } };
  if (!identity) return { status: 401, body: note ? { signIn: 'on', signedIn: false, note } : { signIn: 'on', signedIn: false } };
  return { status: 200, body: { signIn: 'on', signedIn: true, memberId: identity.memberId, name: identity.name } };
}

/** Control characters out, trimmed, at most 64 characters (whole characters, never half of one). */
function clampName(text: string): string {
  return [...text.replace(/[\p{Cc}\u2028\u2029]/gu, '').trim()].slice(0, MAX_NAME).join('').trim();
}

/** The name the provider gives: `name`, else `preferred_username`, else "Shyft colleague". */
export function accountName(claims: Record<string, unknown>): string {
  for (const key of ['name', 'preferred_username']) {
    const v = claims[key];
    if (typeof v === 'string') {
      const clean = clampName(v);
      if (clean) return clean;
    }
  }
  return 'Shyft colleague';
}
