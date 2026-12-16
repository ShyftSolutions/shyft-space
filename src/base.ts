// Where the office lives. Behind a company portal the page is served under `/apps/<slug>` and the server says so once, in one
// `<meta name="office" data-base="" data-sign-in="">` tag. Every address the page asks for goes through `at()`, and every
// name it keeps in this browser goes through `storageName()`, so two apps on one web address never read each other's notes.
// With no tag (or no document, as in unit tests) both are the plain thing the page always used.

/**
 * What the tag says. `base` is '' or `/apps/<slug>` (no trailing slash); `portal` is true when the office runs behind a portal;
 * `oidc` is there (and true) only when people sign in at a provider.
 */
export interface OfficeTag {
  base: string;
  portal: boolean;
  oidc?: true;
}

/** A prefix is a few plain path segments; anything else in the tag is ignored rather than trusted. */
const SAFE_BASE = /^(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)+$/;

/** Reads the tag from a document; no document or no tag gives the plain office. */
export function readOfficeTag(doc: Pick<Document, 'querySelector'> | undefined): OfficeTag {
  // A stand-in document in a test may have no querySelector: that is no tag too.
  const tag = typeof doc?.querySelector === 'function' ? doc.querySelector('meta[name="office"]') : null;
  const raw = tag?.getAttribute('data-base') ?? '';
  const way = tag?.getAttribute('data-sign-in');
  return { base: SAFE_BASE.test(raw) ? raw : '', portal: way === 'portal', ...(way === 'oidc' ? { oidc: true as const } : {}) };
}

/** `/apps/<slug>` or ''. Read once when the page starts. */
export let base = '';
/** Whether the office runs behind a company portal (the tag says so). */
export let portal = false;
/** Whether people sign in at a provider (the tag says so). */
export let oidc = false;

/** Sets what the tag said. The page does this once at load; tests use it to stand in for a served page. */
export function applyOfficeTag(tag: OfficeTag): void {
  base = tag.base;
  portal = tag.portal;
  oidc = tag.oidc === true;
}

applyOfficeTag(readOfficeTag(typeof document === 'undefined' ? undefined : document));

/**
 * An address on this office, with the prefix in front. Only a path that starts with one `/` gets it, and never twice;
 * `blob:`, `data:`, `http(s):` and `//host` addresses are left alone.
 */
export function at(path: string): string {
  if (base === '' || !path.startsWith('/') || path.startsWith('//')) return path;
  const rest = path.slice(base.length);
  if (path.startsWith(base) && (rest === '' || rest[0] === '/' || rest[0] === '?' || rest[0] === '#')) return path;
  return base + path;
}

/** The name a value is kept under in this browser's storage: today's name at the root, prefixed behind a portal. */
export function storageName(key: string): string {
  return base === '' ? key : `${base}:${key}`;
}
