/**
 * The headers every HTTP answer carries: the browser does not guess a file's type, tells other sites only the office's
 * origin, never a path or a query, lets only the office itself use the camera, microphone and screen, and shows the
 * office in a frame only on the office's own pages and the origins in FRAME_ANCESTORS. HSTS only when PUBLIC_URL is
 * https: on a plain-http office it would make browsers refuse it. No rule for scripts, styles, fonts or connections
 * (the page still loads a web font from outside).
 */

export interface SafetyHeaderOptions {
  /** PUBLIC_URL, normalised; HSTS is sent only when it is https. */
  publicUrl?: string;
  /** FRAME_ANCESTORS: origins besides the office itself that may show it in a frame. */
  frameAncestors: readonly string[];
}

const HSTS = 'max-age=15552000';

/** The office's Content-Security-Policy, followed by the stricter rules a part of the office adds (server/quake.ts). */
export function contentPolicy(frameAncestors: readonly string[], more: readonly string[] = []): string {
  return [`frame-ancestors ${["'self'", ...frameAncestors].join(' ')}`, "base-uri 'self'", "object-src 'none'", ...more].join('; ');
}

/** The headers, by name. */
export function safetyHeaders(opts: SafetyHeaderOptions): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    // Other sites get the office's bare origin only, never the path, query or fragment (so never the admin key); with
    // no referrer at all the jam's video player refuses to play. A form posted to the office itself keeps its Origin.
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(self), microphone=(self), display-capture=(self)',
    'Content-Security-Policy': contentPolicy(opts.frameAncestors),
  };
  if (opts.publicUrl?.startsWith('https:')) headers['Strict-Transport-Security'] = HSTS;
  return headers;
}

export type FrameAncestorsResult = { ok: true; origins: string[] } | { ok: false; error: string };

/** A scheme, a host and an optional port, nothing else. */
const ORIGIN = /^https?:\/\/[^/?#@*\s,'"]+$/i;

/**
 * What may go into the header: the normalised origin holds host characters only (a name, an IPv4 or a bracketed IPv6
 * address) and an optional port.
 */
const PLAIN_ORIGIN = /^https?:\/\/(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(:\d{1,5})?$/;

/**
 * The FRAME_ANCESTORS setting: web origins separated by spaces, each `http://` or `https://`, a host and an optional
 * port (no path, query, fragment, wildcard or user name). Unset or empty = none (the office itself only). An entry is
 * never repeated in the error, only its place in the list (it could hold a password).
 */
export function parseFrameAncestors(value: string | undefined): FrameAncestorsResult {
  const origins: string[] = [];
  const parts = (value ?? '').split(/\s+/).filter((p) => p !== '');
  for (const [i, part] of parts.entries()) {
    let url: URL | undefined;
    if (ORIGIN.test(part)) {
      try {
        url = new URL(part);
      } catch {
        url = undefined;
      }
    }
    if (!url || url.username || url.password || url.pathname !== '/' || url.search || url.hash || !PLAIN_ORIGIN.test(url.origin)) {
      return {
        ok: false,
        error: `FRAME_ANCESTORS entry ${i + 1} is not a plain web origin: each must be http:// or https://, a host and an optional port, such as https://portal.example (no path, query, wildcard or user name), separated by spaces`,
      };
    }
    if (!origins.includes(url.origin)) origins.push(url.origin);
  }
  return { ok: true, origins };
}
