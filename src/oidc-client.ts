// The page's side of signing in at a provider: this file is that way of the one session in sign-in-client.ts. How its answers are
// read and which cards it shows are in oidc-way.ts; the card itself is in signed-out.ts. Only used when the page says people sign
// in at a provider (src/base.ts). Nothing here runs, or asks the server anything, without it.
import { at, oidc } from './base';
import { OIDC_CARDS, oidcStartCard, readOidcProbe, type CardWords } from './oidc-way';
import type { Me } from './portal-session';
import { SignInSession, type SignInDeps, type Way } from './sign-in-client';
import { takeMark } from './signed-out-answers';

/**
 * What the page shows; the answer to a question may be replaced in tests. `plain` leaves the "back to your call" mark alone: the
 * mark belongs to the office tab a call is in, and the reservation board page has no call and must not use it up.
 */
export type OidcDeps = SignInDeps<CardWords> & { plain?: true };

let waitBox: HTMLElement | null = null;

/** "Connecting…" in a small box in the middle while the office cannot be reached (the join card is hidden until someone is signed in). */
function waitLine(text: string | null): void {
  if (text === null) {
    waitBox?.remove();
    waitBox = null;
    return;
  }
  if (!waitBox) {
    waitBox = Object.assign(document.createElement('div'), { id: 'signInWait', className: 'card' });
    waitBox.setAttribute('role', 'status');
    document.body.append(waitBox);
  }
  waitBox.textContent = text;
}

/**
 * The provider's way: a 200 and a 401 are read for their body (the 401 carries why), the card is the note's or the welcome card,
 * and another account on this browser loads the page again.
 */
const oidcWay: Way<CardWords> = {
  hasBody: (status) => status === 200 || status === 401,
  read: readOidcProbe,
  startCard: oidcStartCard,
  endCard: () => OIDC_CARDS['signed-out'], // an ended visit is never "no access" here
  waitLine,
  onOtherAccount: (home) => location.assign(at(home)),
};

/** One visit with a provider sign-in. */
export class OidcSession extends SignInSession<CardWords> {
  private readonly wrapped: OidcDeps;

  constructor(deps: OidcDeps) {
    const wrapped: OidcDeps = {
      ...deps,
      // The character card is behind the sign-in card, not beside it.
      card: (card, beforeShow) => {
        const join = document.getElementById('join');
        if (join) join.hidden = true;
        deps.card(card, beforeShow);
      },
    };
    super(wrapped, oidcWay);
    this.wrapped = wrapped;
  }

  /**
   * As the shared start, then one more look: a tab opened by "Sign in (new tab)" during a call finds a fresh mark here and says "go
   * back to your call" instead of the join card; the promise never resolves, so no join card, no socket and no sign-in mark in this
   * tab. An older mark is removed and ignored. A signed-out answer never gets here, so the mark stays for the sign-in that is coming.
   */
  override async start(random?: () => number): Promise<Me> {
    const me = await super.start(random);
    if (this.wrapped.plain || !takeMark((this.wrapped.now ?? Date.now)())) return me;
    this.wrapped.card(OIDC_CARDS['back-to-call']);
    return new Promise<Me>(() => {});
  }
}

/** The visit's session, or null when people do not sign in at a provider: then nothing here asks the server anything. */
export function openOidcSession(deps: OidcDeps, atProvider: boolean = oidc): OidcSession | null {
  return atProvider ? new OidcSession(deps) : null;
}
