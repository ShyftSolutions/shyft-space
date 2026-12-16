/**
 * Signing in (pure rules): the settings, the signed cookies, which paths need a sign-in and what `/api/me` answers.
 * Nothing here talks to the network; `server/oidc.ts` (SIGN_IN=oidc) and `server/portal.ts` (SIGN_IN=portal) do that,
 * and each is loaded only when it is the one switched on.
 *
 * A cookie value is `base64url(JSON payload) + "." + base64url(HMAC-SHA256(secret, purpose + "." + payloadPart))`.
 * The purpose (`session` or `flow`) is part of what is signed, so one kind can never be used as the other.
 */
import crypto from 'node:crypto';
import { isUuid } from '../shared/member';
import { cleanName } from './clean-name';

/** Who a signed-in connection is. `iat` is when the person signed in, `exp` when that sign-in stops opening connections. */
export type Identity = {
  memberId: string;
  name: string;
  sid: string;
  iat: number;
  exp: number;
  /** Behind a portal: the person's role there is the one PORTAL_ADMIN_ROLE names. */
  admin?: boolean;
  /** Behind a portal: when the portal's own sign-in ends (ms), if it says so. */
  endsAt?: number;
};

export type OidcConfig = {
  mode: 'oidc';
  /** Exactly as given (trailing slash included): the provider's discovered issuer must match it. */
  issuerUrl: string;
  clientId: string;
  clientSecret: string;
  sessionSecret: string;
  /** The office's normalised PUBLIC_URL. */
  publicUrl: string;
};

/** The office runs behind a company portal that signs people in (server/portal.ts). */
export type PortalConfig = {
  mode: 'portal';
  /** Exactly as given: the portal's tokens must name it. */
  issuerUrl: string;
  /** Where the portal publishes the keys its tokens are signed with. */
  jwksUrl: string;
  /** The office's name at the portal: its tokens' audience, and the office's path there (`/apps/<slug>`). */
  slug: string;
  /** PORTAL_ADMIN_ROLE: the portal role whose people are office admins; unset = no role is. */
  adminRole?: string;
};

export type SignInConfig = OidcConfig | PortalConfig;

export type Purpose = 'session' | 'flow';
export type Note = 'signed-out' | 'failed' | 'unreachable';

export type SessionPayload = { v: 1; sub: string; name: string; sid: string; iat: number; exp: number };
export type FlowPayload = { v: 1; state: string; nonce: string; verifier: string; exp: number };

/** A sign-in opens new connections for 12 hours. */
export const SESSION_MS = 12 * 60 * 60 * 1000;
/** The browser keeps the cookie 24 hours, so an open page's pictures and API calls keep working past the 12. */
export const COOKIE_MAX_AGE_S = 24 * 60 * 60;
/** A sign-in started at the provider must come back within 10 minutes. */
export const FLOW_MS = 10 * 60 * 1000;
/** How long the page is told that the provider could not be reached. */
const UNREACHABLE_NOTE_S = 2 * 60;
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
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const ROLE = /^[\x21-\x7e]([\x20-\x7e]{0,62}[\x21-\x7e])?$/;
/** An email address, also one inside a longer name. */
const ADDRESS = /[^\s@]@[^\s@]+\.[^\s@]/;
/** The role everyone who may use the office has at the portal. */
export const MEMBER_ROLE = 'member';
const OIDC_SETTINGS = ['OIDC_ISSUER_URL', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'SESSION_SECRET'];
const PORTAL_SETTINGS = ['SHYFT_PORTAL_ISSUER', 'SHYFT_PORTAL_JWKS_URL', 'SHYFT_APP_AUD', 'PORTAL_ADMIN_ROLE'];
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

type Env = Record<string, string | undefined>;

/** Which of these settings have a value (empty or only spaces = none). */
const present = (env: Env, names: readonly string[]) => names.filter((n) => (env[n] ?? '').trim() !== '');

/**
 * The problem when sign-in settings are there but SIGN_IN is not: the office would run open while it looks protected.
 * One line with the settings' names, never their values. SIGN_IN=off written out is a choice, so no problem.
 */
export function missingSwitch(env: Env): string | undefined {
  if ((env.SIGN_IN ?? '').trim() !== '') return undefined;
  const found = present(env, [...OIDC_SETTINGS, ...PORTAL_SETTINGS]);
  if (found.length === 0) return undefined;
  return `SIGN_IN is not set, but these sign-in settings are: ${found.join(', ')}. Set SIGN_IN to oidc or portal to switch sign-in on, or set SIGN_IN=off to run without sign-in on purpose`;
}

/** SIGN_IN=off written out with sign-in settings present: their names, for the start line. It starts, and says so. */
export function ignoredSettings(env: Env): string[] {
  return (env.SIGN_IN ?? '').trim().toLowerCase() === 'off' ? present(env, [...OIDC_SETTINGS, ...PORTAL_SETTINGS]) : [];
}

/** Settings of the other way to sign in: a mix-up the office does not guess about. */
function otherWay(env: Env, mode: 'oidc' | 'portal'): string | undefined {
  const found = present(env, mode === 'oidc' ? PORTAL_SETTINGS : OIDC_SETTINGS);
  if (found.length === 0) return undefined;
  const other = mode === 'oidc' ? 'portal' : 'oidc';
  return `SIGN_IN=${mode} cannot be used together with the settings of SIGN_IN=${other}: unset ${found.join(', ')}, or set SIGN_IN=${other}`;
}

/** SIGN_IN=portal's own settings. */
function parsePortal(env: Env): { signIn?: PortalConfig; errors: string[] } {
  const errors: string[] = [];
  const address = (name: string) => {
    const text = (env[name] ?? '').trim();
    const problem = text ? urlProblem(name, text) : `${name} must be set when SIGN_IN=portal`;
    if (problem) errors.push(problem);
    return text;
  };
  const issuerUrl = address('SHYFT_PORTAL_ISSUER');
  const jwksUrl = address('SHYFT_PORTAL_JWKS_URL');
  const slug = (env.SHYFT_APP_AUD ?? '').trim();
  if (!slug) errors.push('SHYFT_APP_AUD must be set when SIGN_IN=portal');
  // It becomes a path and is written into the page.
  else if (!SLUG.test(slug)) errors.push('SHYFT_APP_AUD must be 1 to 63 lower-case letters, digits or dashes, not starting with a dash');
  const adminRole = (env.PORTAL_ADMIN_ROLE ?? '').trim() || undefined;
  if (adminRole === MEMBER_ROLE) errors.push(`PORTAL_ADMIN_ROLE must not be ${MEMBER_ROLE}, the role everyone has`);
  else if (adminRole !== undefined && !ROLE.test(adminRole)) errors.push('PORTAL_ADMIN_ROLE must be 1 to 64 plain characters');
  if (errors.length > 0) return { errors };
  return { signIn: { mode: 'portal', issuerUrl, jwksUrl, slug, ...(adminRole ? { adminRole } : {}) }, errors };
}

/**
 * Reads SIGN_IN and its companions. Unset, empty or `off` = off, and then its companions are ignored here
 * (settings without their switch are `missingSwitch`'s to refuse).
 * `publicUrl` is the office's PUBLIC_URL as config.ts normalised it (undefined when unset or refused there).
 * Each problem is one line naming the setting; secrets and URL values are never repeated.
 */
export function parseSignIn(
  env: Env,
  publicUrl: string | undefined,
): { signIn?: SignInConfig; errors: string[] } {
  const mode = (env.SIGN_IN ?? '').trim().toLowerCase();
  if (mode === '' || mode === 'off') return { errors: [] };
  if (mode !== 'oidc' && mode !== 'portal') return { errors: ['SIGN_IN must be off, oidc or portal'] };
  const mixed = otherWay(env, mode);
  if (mixed) return { errors: [mixed] };
  if (mode === 'portal') return parsePortal(env);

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
/**
 * The note tells the page why it is signed out. It lasts for the browser session, except `unreachable`: that the
 * provider could not be reached is soon old news, so it goes after two minutes.
 */
export const setNoteCookie = (publicUrl: string, note: Note) =>
  cookie(publicUrl, cookieNames(publicUrl).note, note, '/', note === 'unreachable' ? UNREACHABLE_NOTE_S : undefined);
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
  return v === 'signed-out' || v === 'failed' || v === 'unreachable' ? v : undefined;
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
  | { signIn: 'on'; signedIn: true; memberId: string; name: string }
  | { signIn: 'on'; how: 'portal'; signedIn: true; memberId: string; name: string; endsInMs?: number };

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

// --- behind a portal ----------------------------------------------------------------------------------------

/**
 * Who a checked portal token is about, or the one word for what it lacks. Only the id, the name, the times and whether
 * the role is the admin one are taken: `sub` is the person's email there, and that, the groups and the token's own ids
 * never get past this function. `iat` and `session_exp` are in seconds.
 */
export function portalIdentity(claims: Record<string, unknown>, adminRole: string | undefined): Identity | 'subject' | 'issued-at' | 'user-id' {
  const { sub, email, iat, user_id: userId, session_exp: sessionExp } = claims;
  if (typeof sub !== 'string' || sub === '') return 'subject';
  if (!isTime(iat)) return 'issued-at';
  if (!isUuid(userId)) return 'user-id';
  // An account may carry an address as its name, this one or another: no address is shown to everyone.
  const named = typeof claims.name === 'string' ? claims.name.trim().toLowerCase() : '';
  const isAddress = ADDRESS.test(named) || [sub, email].some((v) => typeof v === 'string' && v.trim().toLowerCase() === named);
  const endsAt = isTime(sessionExp) ? sessionExp * 1000 : undefined;
  return {
    memberId: userId.toLowerCase(),
    name: cleanName(accountName(isAddress ? {} : { name: claims.name })),
    sid: '',
    iat: iat * 1000,
    exp: endsAt ?? iat * 1000 + MAX_STAY_MS,
    ...(endsAt !== undefined ? { endsAt } : {}),
    ...(adminRole !== undefined && claims.app_role === adminRole ? { admin: true } : {}),
  };
}

/** What `GET /api/me` answers behind a portal: the person's own id and name, and how long the sign-in still lasts. */
export function portalMe(identity: Identity | null, now: number): { status: number; body: MeBody } {
  if (!identity) return meAnswer('on', null, undefined);
  return {
    status: 200,
    body: {
      signIn: 'on', how: 'portal', signedIn: true, memberId: identity.memberId, name: identity.name,
      ...(identity.endsAt !== undefined ? { endsInMs: Math.max(0, identity.endsAt - now) } : {}),
    },
  };
}

/** What the portal reads at /.well-known/app-roles to offer the office's roles. */
export function appRoles(slug: string, adminRole: string | undefined) {
  return {
    slug,
    version: 1,
    roles: [
      { name: MEMBER_ROLE, description: 'Can use the office.' },
      ...(adminRole !== undefined ? [{ name: adminRole, description: 'Can use the office and its admin controls.' }] : []),
    ],
  };
}
