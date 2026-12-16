/**
 * Signing in through a company portal (SIGN_IN=portal). The portal signs people in and passes every request on to the
 * office with `Authorization: Bearer <a signed token>` that lives 60 seconds; this file checks that token and takes the
 * person from it. The only file that imports `jose`; app.ts loads it with `await import()` only in this mode.
 *
 * `prepare` checks a request once (it may fetch the portal's keys) and the other functions look its result up. The
 * token is read from the header only, never from the address. Nothing here logs a token, name, email or group: a
 * refusal is logged as one reason word, at most once a minute each.
 */
import type http from 'node:http';
import { createRemoteJWKSet, customFetch, errors, jwtVerify, type FetchImplementation } from 'jose';
import type { SignInRuntime } from './oidc';
import { Cooldown } from './rate';
import { portalIdentity, portalMe, type Identity, type PortalConfig } from './sign-in';

export interface PortalOptions extends PortalConfig {
  /** The clock (ms); tests move it. */
  now?: () => number;
}

/** `refused`: no token, or not a good one. `unavailable`: it could not be checked (the portal's keys are out of reach). */
export type PortalCheck = 'ok' | 'refused' | 'unavailable';

/** Public-key signatures only: never `none`, never a shared secret. */
const ALGORITHMS = ['RS256', 'RS384', 'RS512', 'ES256', 'ES384', 'ES512'];
const CLOCK_TOLERANCE_S = 5;
const KEYS_MAX_AGE_MS = 60 * 60 * 1000;
/** Least time between two fetches for a key the set does not have. */
const KEYS_COOLDOWN_MS = 30_000;
/** After a failed fetch nothing is fetched for this long: what needs it is answered 503 at once. */
const KEYS_RETRY_MS = 5000;

class KeysUnavailable extends Error {}

/** One fixed word for why a token was refused; never anything from the token. */
function reasonOf(err: errors.JOSEError): string {
  if (err instanceof errors.JWTExpired) return 'expired';
  if (err instanceof errors.JWTClaimValidationFailed) return { iss: 'issuer', aud: 'audience', exp: 'no-expiry' }[err.claim] ?? 'claims';
  if (err instanceof errors.JWSSignatureVerificationFailed) return 'signature';
  if (err instanceof errors.JOSEAlgNotAllowed) return 'algorithm';
  if (err instanceof errors.JWKSNoMatchingKey) return 'unknown-key';
  return 'malformed';
}

export function createPortal(opts: PortalOptions): SignInRuntime & { prepare(req: http.IncomingMessage): Promise<PortalCheck> } {
  const now = opts.now ?? (() => Date.now());
  const logOnce = new Cooldown(60_000);
  const warn = (key: string, line: string) => {
    if (logOnce.ready(key, now())) console.warn(line);
  };
  const checks = new WeakMap<http.IncomingMessage, Promise<PortalCheck>>();
  const people = new WeakMap<http.IncomingMessage, Identity>();

  let retryAt = 0;
  // Only a lookup that needs a fetch meets the pause: tokens signed with a key already here go on working, until the
  // set is an hour old.
  const fetchKeys: FetchImplementation = async (url, init) => {
    if (now() < retryAt) throw new KeysUnavailable();
    try {
      const res = await fetch(url, init as RequestInit);
      const body = await res.text();
      if (res.status !== 200 || !Array.isArray((JSON.parse(body) as { keys?: unknown } | null)?.keys)) throw new KeysUnavailable();
      return new Response(body, { status: 200 });
    } catch {
      retryAt = now() + KEYS_RETRY_MS;
      throw new KeysUnavailable();
    }
  };
  const keys = createRemoteJWKSet(new URL(opts.jwksUrl), { cacheMaxAge: KEYS_MAX_AGE_MS, cooldownDuration: KEYS_COOLDOWN_MS, [customFetch]: fetchKeys });

  async function check(req: http.IncomingMessage): Promise<PortalCheck> {
    const refuse = (reason: string): PortalCheck => {
      warn(`refused:${reason}`, `portal sign-in refused: ${reason}`);
      return 'refused';
    };
    const header = req.headers.authorization ?? '';
    const token = /^bearer /i.test(header) ? header.slice('bearer '.length).trim() : '';
    if (!token) return refuse('missing');
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer: opts.issuerUrl,
        audience: opts.slug,
        algorithms: ALGORITHMS,
        clockTolerance: CLOCK_TOLERANCE_S,
        requiredClaims: ['exp'],
        currentDate: new Date(now()),
      });
      const identity = portalIdentity(payload, opts.adminRole);
      if (typeof identity === 'string') return refuse(identity);
      people.set(req, identity);
      return 'ok';
    } catch (err) {
      // A key set that is not one is the portal's fault, not the token's.
      if (err instanceof errors.JOSEError && !(err instanceof errors.JWKSInvalid)) return refuse(reasonOf(err));
      warn('unavailable', 'portal sign-in: tokens cannot be checked (the key set at SHYFT_PORTAL_JWKS_URL cannot be read)');
      return 'unavailable';
    }
  }

  const identify = (req: http.IncomingMessage) => people.get(req) ?? null;
  return {
    prepare(req) {
      let result = checks.get(req);
      if (!result) checks.set(req, (result = check(req).catch((): PortalCheck => 'unavailable')));
      return result;
    },
    route: () => false, // the portal signs people in and out
    me: (req) => portalMe(identify(req), now()),
    identifyUpgrade: identify,
    identifyHttp: identify,
    // The portal closes its people's sockets itself when their sign-in ends.
    socketOpened() {},
    socketClosed() {},
  };
}
