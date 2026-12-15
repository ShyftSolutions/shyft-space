/**
 * Time-limited relay logins (the shared-secret scheme a TURN server such as coturn checks with `use-auth-secret`).
 * The name is `<expiry>:<tag>`: the second, on the real clock, after which it stops working, and a random tag that
 * names nobody. The password is the base64 HMAC-SHA1 of the name, keyed with the secret both sides share.
 */
import crypto from 'node:crypto';

/** The relay as configured: its addresses, the shared secret and how long a login lasts. */
export interface TurnConfig {
  urls: string[];
  secret: string;
  ttlS: number;
}

/** The login for one tag that stops working at `expiresAtS` (whole seconds since 1970). */
export function relayLogin(secret: string, expiresAtS: number, tag: string): { username: string; credential: string } {
  const username = `${expiresAtS}:${tag}`;
  const credential = crypto.createHmac('sha1', secret).update(username).digest('base64');
  return { username, credential };
}

/** One ICE entry with a fresh login that lasts `turn.ttlS` from `nowMs` (the real clock, not the office clock). */
export function relayIce(turn: TurnConfig, nowMs: number, tag = crypto.randomBytes(4).toString('hex')): { urls: string | string[]; username: string; credential: string } {
  const login = relayLogin(turn.secret, Math.floor(nowMs / 1000) + turn.ttlS, tag);
  return { urls: turn.urls.length === 1 ? turn.urls[0] : [...turn.urls], ...login };
}
