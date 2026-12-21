/**
 * Who a board-only page books as (pure). The page opens the office's own socket but says `board` instead of `join`
 * (shared/protocol.ts); it is never a person in the office. The owner and name of its bookings follow the same rules as
 * an office connection's:
 * - sign-in on: the connection's account, from the upgrade (portal token or OIDC cookie). The hello is not read at all,
 *   so a page can never book for someone else. No account: refused (the socket is closed, as a join would be).
 * - sign-in off: the hello's member id when it is a uuid, lower-cased as `join` does, so page and office are one owner;
 *   anything else is a guest for this connection, who can look but not book. The name is cleaned as the office cleans it.
 */
import { isUuid } from '../shared/member';
import { cleanName } from './clean-name';
import { bookingFirstName } from './reservations';

export interface BoardIdentity {
  /** The member id bookings are owned by; `eph-<n>` for a guest. */
  memberId: string;
  /** The first name bookings show. */
  name: string;
  /** No member id: may look, may not book. */
  guest: boolean;
}

export function boardIdentity(
  signInOn: boolean,
  identity: { memberId: string; name: string } | undefined,
  hello: unknown,
  ephId: () => string,
): BoardIdentity | 'refuse' {
  if (identity) return { memberId: identity.memberId, name: bookingFirstName(identity.name), guest: false };
  if (signInOn) return 'refuse';
  const h = typeof hello === 'object' && hello !== null ? (hello as { memberId?: unknown; name?: unknown }) : {};
  const name = bookingFirstName(cleanName(h.name));
  return isUuid(h.memberId) ? { memberId: h.memberId.toLowerCase(), name, guest: false } : { memberId: ephId(), name, guest: true };
}
