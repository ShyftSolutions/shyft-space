/**
 * Which web pages may open a connection to the office. A browser always says where the page came from (`Origin`);
 * the server accepts it only when that is the office's own address, so a page on another site cannot use a visitor's
 * browser to join. Requests without an `Origin` (bots, tests, command-line tools) are not from a web page and pass.
 */

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const DEFAULT_PORT: Record<string, string> = { 'http:': '80', 'https:': '443' };

/** A web origin, normalised (`https://office.example`), or undefined for `null`, a non-web scheme or nonsense. */
function normalise(origin: string): URL | undefined {
  if (origin === 'null') return undefined;
  try {
    const url = new URL(origin);
    return DEFAULT_PORT[url.protocol] ? url : undefined;
  } catch {
    return undefined;
  }
}

/** The `ALLOWED_ORIGINS` setting: comma-separated origins, normalised; anything that is not a web origin is dropped. */
export function parseAllowedOrigins(value: string | undefined): string[] {
  if (!value) return [];
  const out: string[] = [];
  for (const part of value.split(',')) {
    const url = normalise(part.trim());
    if (url && !out.includes(url.origin)) out.push(url.origin);
  }
  return out;
}

/**
 * Whether a connection with this `Origin` header may open, given the request's `Host` header. Accepted: no Origin; an
 * Origin with the same host and port as `Host` (case-insensitive, a missing port being the scheme's default); any
 * loopback Origin when `Host` itself is a loopback name (development); an Origin listed in `allowed`.
 */
export function originAllowed(origin: string | undefined, host: string | undefined, allowed: readonly string[]): boolean {
  if (origin === undefined) return true;
  const from = normalise(origin);
  if (!from) return false;
  if (allowed.includes(from.origin)) return true;
  if (!host) return false;
  let to: URL;
  try {
    to = new URL(`${from.protocol}//${host}`);
  } catch {
    return false;
  }
  if (to.username || to.password || to.pathname !== '/' || to.search || to.hash) return false;
  if (LOOPBACK.has(to.hostname) && LOOPBACK.has(from.hostname)) return true;
  const port = (u: URL) => u.port || DEFAULT_PORT[u.protocol];
  return from.hostname === to.hostname && port(from) === port(to);
}
