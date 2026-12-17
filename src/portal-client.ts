// The page's side of signing in through a company portal. The session itself (asking /api/me, what happens when the connection
// closes, the card, the warning before the sign-in ends) is SignInSession in sign-in-client.ts; this file is the portal's way of
// it: how its answers are read and which cards it shows. Only used when the page says it runs behind a portal (src/base.ts).
// Nothing here runs, or asks the server anything, without a portal.
import { portal } from './base';
import { SignInSession, askOffice, setJoinLine, type SignInDeps, type Way } from './sign-in-client';
import { readProbe, type CardKind, type Probe } from './portal-session';

/** What the page shows; the answer to a question may be replaced in tests. */
export type PortalDeps = SignInDeps<CardKind>;

/** The portal's way: a 200 is read for its body, a signed-out or no-access answer is a card of its own kind, no other account check. */
const portalWay: Way<CardKind> = {
  hasBody: (status) => status === 200,
  read: readProbe,
  startCard: (probe) => (probe.kind === 'out' ? 'signed-out' : 'no-access'),
  endCard: (kind) => kind,
  waitLine: setJoinLine,
};

/** Asks the office who this is (see `askOffice`). */
export function askMe(): Promise<Probe> {
  return askOffice(portalWay);
}

/** One visit behind a portal. */
export class PortalSession extends SignInSession<CardKind> {
  constructor(deps: PortalDeps) {
    super(deps, portalWay);
  }
}

/** The visit's portal session, or null when the page does not run behind a portal: then nothing here asks the server anything. */
export function openPortalSession(deps: PortalDeps, behindPortal: boolean = portal): PortalSession | null {
  return behindPortal ? new PortalSession(deps) : null;
}
