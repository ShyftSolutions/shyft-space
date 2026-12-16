// Signing in at a provider (the tag says `oidc`): what the answer of `/api/me` means and the words of each card. All pure.
// Signed in or out is the server's word alone; the page only reads it. The session that asks, and the card, are in
// sign-in-client.ts and signed-out.ts.
import type { Probe } from './portal-session';

/** The notes the server leaves for the page after a sign-in that did not end in the office (server/sign-in.ts `Note`). */
const NOTES = ['signed-out', 'failed', 'unreachable'] as const;
type OidcNote = (typeof NOTES)[number];
const isNote = (v: unknown): v is OidcNote => typeof v === 'string' && (NOTES as readonly string[]).includes(v);

/**
 * Reads the answer to `fetch(at('/api/me'))`. `body` is the parsed JSON, or undefined when it was not JSON.
 * 401 = signed out (with the server's note when it is one we know); 200 with `signIn: 'on'` and `signedIn: true` and who it is = in;
 * anything else (sign-in off, odd answers, 403, 429, 5xx, redirects, no network) = unknown, so nothing is decided from it.
 * An `in` answer never has an end: this way has no end to warn about.
 */
export function readOidcProbe(status: number, type: string, body: unknown): Probe {
  if (type === 'opaqueredirect') return { kind: 'unknown' };
  const b = body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : undefined; // JSON parsed by the caller; each field is checked
  if (status === 401) return isNote(b?.note) ? { kind: 'out', note: b.note } : { kind: 'out' };
  if (status !== 200 || !b) return { kind: 'unknown' };
  if (b.signIn !== 'on' || b.signedIn !== true) return { kind: 'unknown' };
  if (typeof b.memberId !== 'string' || b.memberId === '' || typeof b.name !== 'string') return { kind: 'unknown' };
  return { kind: 'in', me: { memberId: b.memberId, name: b.name } };
}

/** What a card says and does. Every button goes to `href` (an address on this office; `at()` is applied where it is used). */
export interface CardWords {
  title: string;
  text: string;
  button: string;
  href: string;
  role: 'dialog' | 'alertdialog';
  /** `box`: the card's box has the first focus, not the button, so Enter does nothing until Tab. */
  focus?: 'box';
}

const START = '/auth/start';

export const OIDC_CARDS = {
  welcome: { title: 'Shyft Office', text: 'Sign in with your Shyft account to come in.', button: 'Sign in with Shyft', href: START, role: 'dialog' },
  'signed-out': { title: 'Signed out', text: "You're signed out of the office. Sign in again to come back.", button: 'Sign in with Shyft', href: START, role: 'alertdialog' },
  failed: { title: "Sign-in didn't work", text: 'Try again. If it keeps happening, ask your office admin.', button: 'Try again', href: START, role: 'alertdialog' },
  unreachable: { title: 'Sign-in is unavailable', text: "Shyft sign-in can't be reached right now. Try again in a minute.", button: 'Try again', href: START, role: 'alertdialog' },
  'back-to-call': { title: "You're signed in again", text: 'Go back to the tab with your call. You can close this one.', button: 'Use this tab instead', href: '/', role: 'alertdialog', focus: 'box' },
} as const satisfies Record<string, CardWords>;

export type OidcCardName = keyof typeof OIDC_CARDS;

/** The card for a page start that found nobody signed in: the note's card, else welcome. */
export function oidcStartCard(probe: Probe): CardWords {
  if (probe.kind === 'out' && isNote(probe.note)) return OIDC_CARDS[probe.note];
  return OIDC_CARDS.welcome;
}
