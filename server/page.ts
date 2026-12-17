/**
 * The office's address behind a portal (pure): taking the portal's prefix (`/apps/<slug>`) off a request's path, and
 * writing it into the page. The built page names its files relatively (`./assets/…`); the server makes those absolute,
 * so the page also loads from a deeper address, and fills the page's one `<meta name="office">` tag, from which the
 * page builds every other address. With no prefix the page is what a build for the root of a site would give.
 */

/**
 * A request's path and query without the prefix, taken off once and only as whole segments (`/apps/office-dev` is not
 * under `/apps/office`). Anything else stays as it is, so the office answers under its bare address too.
 */
export function stripPrefix(url: string, prefix: string): string {
  if (prefix === '' || !url.startsWith(prefix)) return url;
  const rest = url.slice(prefix.length);
  if (rest === '' || rest.startsWith('?')) return `/${rest}`;
  return rest.startsWith('/') ? rest : url;
}

const TAG = /<meta name="office"[^>]*>/;
const RELATIVE = /(<(?:script|link|img)\b[^>]*?\s(?:src|href)=")\.\//g;

/** The page as served: `prefix` is '' or `/apps/<slug>` (checked at start), `signIn` is how people sign in, '' when they don't. */
export function renderPage(html: string, prefix: string, signIn: '' | 'portal' | 'oidc'): string {
  return html.replace(RELATIVE, `$1${prefix}/`).replace(TAG, `<meta name="office" data-base="${prefix}" data-sign-in="${signIn}" />`);
}
