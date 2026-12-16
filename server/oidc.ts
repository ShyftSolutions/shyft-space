/**
 * Signing in with OpenID Connect (authorization code + PKCE). The only file that imports `openid-client`; app.ts loads
 * it with `await import()` only when SIGN_IN=oidc, so with sign-in off the library is never loaded.
 *
 * Routes: GET /auth/start → the provider; GET /auth/callback → a signed session cookie; POST /auth/sign-out. Who a
 * request is comes from that cookie only (`identifyUpgrade`, `identifyHttp`). Nothing here logs a code, token, cookie,
 * email or name: failures are logged by reason, at most once a minute each.
 */
import type http from 'node:http';
import * as client from 'openid-client';
import type { WebSocket } from 'ws';
import { isUuid } from '../shared/member';
import { originAllowed } from './origin';
import { Cooldown, RateWindow } from './rate';
import {
  accountName,
  clearFlowCookie,
  clearNoteCookie,
  clearSessionCookie,
  cookieNames,
  FLOW_MS,
  meAnswer,
  newSession,
  overStay,
  noteOf,
  openFlow,
  openSession,
  parseCookieHeader,
  sealFlow,
  sealSession,
  setFlowCookie,
  setNoteCookie,
  setSessionCookie,
  SIGNED_OUT_CLOSE,
  type Identity,
  type MeBody,
  type OidcConfig,
} from './sign-in';

export interface SignInOptions extends OidcConfig {
  /** The clock for cookies (ms); tests move it. The provider's tokens are checked against the real clock. */
  now?: () => number;
  /** The client's address for the per-address limits (TRUST_PROXY aware). */
  clientAddress(req: http.IncomingMessage): string;
  /** Origins allowed besides the request's own host (ALLOWED_ORIGINS + PUBLIC_URL), for sign-out. */
  allowedOrigins: readonly string[];
  /** Requests per minute per address on /auth/start and on /auth/callback. Default 120. */
  perMinute?: number;
  /** How long someone who pressed Sign in waits for the provider to answer before the card says it is unavailable. Default 5 s; tests make it short. */
  answerWaitMs?: number;
}

export interface SignInRuntime {
  /** Only behind a portal (server/portal.ts): checks the request, once, before the functions below are asked about it. */
  prepare?(req: http.IncomingMessage): Promise<'ok' | 'refused' | 'unavailable'>;
  /** Answers /auth/* and returns true; false for any other path. */
  route(req: http.IncomingMessage, res: http.ServerResponse, path: string): boolean;
  /** What GET /api/me answers. */
  me(req: http.IncomingMessage): { status: number; body: MeBody };
  /** For a new socket: a genuine, not signed-out cookie whose 12 hours have not run out. */
  identifyUpgrade(req: http.IncomingMessage): Identity | null;
  /** For /api and pictures: as above, or past the 12 hours while a socket of the same sign-in is still open. */
  identifyHttp(req: http.IncomingMessage): Identity | null;
  socketOpened(ws: WebSocket, identity: Identity): void;
  socketClosed(ws: WebSocket): void;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
/** A provider that answered this recently is taken to be there still. */
const ANSWERED_MS = 5_000;
/** How long someone who pressed Sign in waits for the provider to answer the office before the card says it is unavailable. */
const ANSWER_WAIT_MS = 5_000;
const SUBJECT_PAGE = "This office needs the sign-in provider's subject mode set to user UUID.";

type FailReason = 'state' | 'exchange' | 'provider-error' | 'flow-cookie';

const ERROR_WORD = /^[A-Za-z_]{1,60}$/;
/**
 * The library's fixed error code (OAUTH_…) and, for an answer from the provider, its error word (invalid_client,
 * invalid_grant…), as ` (CODE word)`, each only when it is a plain word. Never the message or error_description.
 */
export function errorWords(err: unknown): string {
  const e = (err ?? {}) as { code?: unknown; error?: unknown };
  const words = [e.code, e.error].filter((w): w is string => typeof w === 'string' && ERROR_WORD.test(w));
  return words.length ? ` (${words.join(' ')})` : '';
}

export function createSignIn(opts: SignInOptions): SignInRuntime {
  const now = opts.now ?? Date.now;
  const publicUrl = opts.publicUrl;
  const origin = new URL(publicUrl).origin;
  const redirectUri = `${origin}/auth/callback`;
  const names = cookieNames(publicUrl);
  const secret = opts.sessionSecret;
  const perMinute = { count: opts.perMinute ?? 120 };
  const limits = new RateWindow(60_000);
  const logOnce = new Cooldown(60_000);
  const warn = (key: string, line: string) => {
    if (logOnce.ready(key, now())) console.warn(line);
  };

  /** Open sockets per sign-in, and signed-out sign-ins (until their own end). */
  const socketsBySid = new Map<string, Set<WebSocket>>();
  const sidOf = new Map<WebSocket, string>();
  const revoked = new Map<string, number>();

  // Discovery waits for the first sign-in, so a provider that is down never stops the office from starting; a failed
  // attempt is forgotten, so the next request tries again.
  const insecure = new URL(opts.issuerUrl).protocol === 'http:' && LOOPBACK_HOSTS.has(new URL(opts.issuerUrl).hostname);
  let discovered: client.Configuration | undefined;
  let answeredAt = 0;
  let asking: Promise<client.Configuration> | undefined;
  const ask = () =>
    (asking ??= client
      .discovery(
        new URL(opts.issuerUrl),
        opts.clientId,
        { client_secret: opts.clientSecret, [client.clockTolerance]: 30 },
        undefined,
        insecure ? { execute: [client.allowInsecureRequests] } : undefined,
      )
      .then((config) => {
        discovered = config;
        answeredAt = now();
        return config;
      })
      .finally(() => {
        asking = undefined;
      }));
  const configuration = async () => discovered ?? ask();
  /** For someone about to be sent to the provider: it has answered in the last seconds, or is asked again and must answer soon. */
  const reachable = async () => {
    if (discovered && now() - answeredAt < ANSWERED_MS) return discovered;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('the provider did not answer in time')), opts.answerWaitMs ?? ANSWER_WAIT_MS);
    });
    try {
      return await Promise.race([ask(), late]);
    } finally {
      clearTimeout(timer);
    }
  };

  const plain = (res: http.ServerResponse, status: number, text: string, headers: Record<string, string | string[]> = {}) => {
    res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers }).end(text);
  };
  const seeOther = (res: http.ServerResponse, cookies: string[]) => {
    res.writeHead(303, { location: '/', 'set-cookie': cookies, 'cache-control': 'no-store' }).end();
  };

  function sessionFrom(req: http.IncomingMessage) {
    const value = parseCookieHeader(req.headers.cookie).get(names.session);
    if (!value) return null;
    const s = openSession(value, secret);
    if (!s || revoked.has(s.sid)) return null;
    return s;
  }
  const toIdentity = (s: { sub: string; name: string; sid: string; iat: number; exp: number }): Identity => ({
    memberId: s.sub,
    name: s.name,
    sid: s.sid,
    iat: s.iat,
    exp: s.exp,
  });

  function identifyUpgrade(req: http.IncomingMessage): Identity | null {
    const s = sessionFrom(req);
    return s && now() < s.exp ? toIdentity(s) : null;
  }

  function identifyHttp(req: http.IncomingMessage): Identity | null {
    const s = sessionFrom(req);
    if (!s) return null;
    const t = now();
    if (overStay(s, t)) return null;
    return t < s.exp || socketsBySid.has(s.sid) ? toIdentity(s) : null;
  }

  async function start(res: http.ServerResponse) {
    let config: client.Configuration;
    try {
      config = await reachable();
    } catch (err) {
      const words = errorWords(err);
      warn(`unreachable${words}`, `sign-in: the sign-in provider cannot be reached (discovery failed)${words}`);
      return seeOther(res, [setNoteCookie(publicUrl, 'unreachable')]);
    }
    const verifier = client.randomPKCECodeVerifier();
    const state = client.randomState();
    const nonce = client.randomNonce();
    const challenge = await client.calculatePKCECodeChallenge(verifier);
    const flow = sealFlow({ v: 1, state, nonce, verifier, exp: now() + FLOW_MS }, secret);
    const to = client.buildAuthorizationUrl(config, {
      redirect_uri: redirectUri,
      scope: 'openid profile',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
      nonce,
    });
    res.writeHead(302, { location: to.href, 'set-cookie': [setFlowCookie(publicUrl, flow), clearNoteCookie(publicUrl)], 'cache-control': 'no-store' }).end();
  }

  async function callback(req: http.IncomingMessage, res: http.ServerResponse) {
    const fail = (reason: FailReason, words = '') => {
      warn(`fail:${reason}${words}`, `sign-in failed: ${reason}${words}`);
      seeOther(res, [clearFlowCookie(publicUrl), setNoteCookie(publicUrl, 'failed')]);
    };
    // The address the provider sent the browser back to, built from PUBLIC_URL, never from Host or X-Forwarded-*.
    const current = new URL(req.url ?? '/', origin);
    if (current.searchParams.has('error')) return fail('provider-error');
    const flowValue = parseCookieHeader(req.headers.cookie).get(names.flow);
    const flow = flowValue ? openFlow(flowValue, secret) : null;
    if (!flow || now() >= flow.exp) return fail('flow-cookie');
    if (current.searchParams.get('state') !== flow.state) return fail('state');
    let claims: Record<string, unknown> | undefined;
    try {
      const config = await configuration();
      const tokens = await client.authorizationCodeGrant(config, current, {
        pkceCodeVerifier: flow.verifier,
        expectedState: flow.state,
        expectedNonce: flow.nonce,
        idTokenExpected: true,
      });
      claims = tokens.claims() as Record<string, unknown> | undefined;
    } catch (err) {
      return fail('exchange', errorWords(err));
    }
    if (!claims) return fail('exchange');
    if (!isUuid(claims.sub)) {
      warn('subject', "sign-in refused: the provider's subject is not a user UUID (set the provider's subject mode to user UUID)");
      return plain(res, 403, SUBJECT_PAGE, { 'set-cookie': [clearFlowCookie(publicUrl)] });
    }
    const hasName = ['name', 'preferred_username'].some((k) => typeof claims[k] === 'string' && (claims[k] as string).trim() !== '');
    if (!hasName) warn('noname', 'sign-in: the provider sends no name claim (turn on "Include claims in id_token")');
    const session = newSession(claims.sub, accountName(claims), now());
    seeOther(res, [setSessionCookie(publicUrl, sealSession(session, secret)), clearFlowCookie(publicUrl), clearNoteCookie(publicUrl)]);
  }

  function signOut(req: http.IncomingMessage, res: http.ServerResponse) {
    if (req.method !== 'POST') return plain(res, 405, 'Method not allowed', { allow: 'POST' });
    const from = req.headers.origin;
    if (from === undefined || !originAllowed(from, req.headers.host, opts.allowedOrigins)) return plain(res, 403, 'Forbidden');
    const value = parseCookieHeader(req.headers.cookie).get(names.session);
    const s = value ? openSession(value, secret) : null;
    if (s) {
      const t = now();
      for (const [sid, exp] of revoked) if (exp <= t) revoked.delete(sid);
      revoked.set(s.sid, Math.max(s.exp, t));
      for (const ws of [...(socketsBySid.get(s.sid) ?? [])]) ws.close(SIGNED_OUT_CLOSE, 'signed out');
    }
    seeOther(res, [clearSessionCookie(publicUrl), setNoteCookie(publicUrl, 'signed-out')]);
  }

  function limited(req: http.IncomingMessage, res: http.ServerResponse, kind: string): boolean {
    if (limits.take(`${kind}:${opts.clientAddress(req)}`, perMinute, 0, now())) return false;
    plain(res, 429, 'Too many sign-in attempts. Try again in a minute.');
    return true;
  }

  const run = (res: http.ServerResponse, work: Promise<void>) => {
    work.catch(() => {
      warn('internal', 'sign-in: a request failed unexpectedly');
      if (!res.headersSent) plain(res, 500, 'Something went wrong.');
      else res.end();
    });
  };

  return {
    route(req, res, path) {
      if (path !== '/auth' && !path.startsWith('/auth/')) return false;
      const get = req.method === 'GET' || req.method === 'HEAD';
      if (path === '/auth/start') {
        if (!get) plain(res, 405, 'Method not allowed', { allow: 'GET' });
        else if (!limited(req, res, 'start')) run(res, start(res));
      } else if (path === '/auth/callback') {
        if (!get) plain(res, 405, 'Method not allowed', { allow: 'GET' });
        else if (!limited(req, res, 'callback')) run(res, callback(req, res));
      } else if (path === '/auth/sign-out') {
        signOut(req, res);
      } else {
        plain(res, 404, 'Not found');
      }
      return true;
    },
    me(req) {
      return meAnswer('on', identifyUpgrade(req), noteOf(parseCookieHeader(req.headers.cookie), publicUrl));
    },
    identifyUpgrade,
    identifyHttp,
    socketOpened(ws, identity) {
      let set = socketsBySid.get(identity.sid);
      if (!set) socketsBySid.set(identity.sid, (set = new Set()));
      set.add(ws);
      sidOf.set(ws, identity.sid);
    },
    socketClosed(ws) {
      const sid = sidOf.get(ws);
      if (sid === undefined) return;
      sidOf.delete(ws);
      const set = socketsBySid.get(sid);
      set?.delete(ws);
      if (set && set.size === 0) socketsBySid.delete(sid);
    },
  };
}
