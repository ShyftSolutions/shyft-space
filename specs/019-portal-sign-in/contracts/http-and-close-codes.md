# HTTP answers, close codes and settings: Signing in through a company portal (019)

No WebSocket message is added or changed. Everything below is for `SIGN_IN=portal`; with sign-in off nothing changes, and `SIGN_IN=oidc` keeps the contract of [016](../../016-sign-in/contracts/http-and-close-codes.md) except the start rule under "Settings".

## What a request carries

`Authorization: Bearer <token>`, on every request including the page and a socket upgrade. The address is never read for a token. The token is checked once, when the request or upgrade arrives; an open socket stays open when the token runs out.

| Claim | Needed | Used for |
|---|---|---|
| signature | RS256, RS384, RS512, ES256, ES384 or ES512, by a key in the key set at `SHYFT_PORTAL_JWKS_URL` | trust |
| `iss` | equal to `SHYFT_PORTAL_ISSUER` | trust |
| `aud` | contains `SHYFT_APP_AUD` | trust |
| `exp` | present, not past (5 s tolerance) | trust (stricter than the portal's own checker) |
| `iat` | present | the sign-in time |
| `sub` | present (the account's email there) | only that it is present; never kept |
| `user_id` | a UUID (stricter than the portal's own checker) | the member id, lower-cased |
| `name` | optional | the shown name; none, or an address, gives "Shyft colleague" |
| `session_exp` | optional, epoch seconds | the end of the sign-in (`endsInMs`) |
| `app_role` | optional | admin when equal to `PORTAL_ADMIN_ROLE` |

Never kept, shown or logged: `sub`, `email`, groups, token ids, `actor_label` and any `X-Forwarded-*` value. A personal token (`auth_method: api_token`) has no `session_exp`: no end time, and the identity ends at the one-day longest stay.

## Answers by route

| Route | Answer |
|---|---|
| `/health`, `/ready`, `/.well-known/app-roles` | open, no token (`/ready` is 503 while stopping) |
| `/.well-known/app-roles` | 200 `{"slug":"<name>","version":1,"roles":[{"name":"member",...},{"name":"<PORTAL_ADMIN_ROLE>",...}]}`, the second role only when set |
| anything else, no good token | 401. A page request: one plain line `You're not signed in. Open the office from the portal to sign in.`; other routes: JSON `{"error":"signed-out"}`; `/api/me`: `{"signIn":"on","signedIn":false}`. Always `cache-control: no-store` |
| anything else, the key set cannot be read | 503. A page request: `Shyft sign-in can't be reached right now. Try again in a minute.`; other routes: `{"error":"sign-in-unavailable"}`. `no-store` |
| `GET /api/me`, good token | 200 `{"signIn":"on","how":"portal","signedIn":true,"memberId":"<uuid>","name":"<name>","endsInMs":<ms left>}`; `endsInMs` absent when no end is known. `no-store`. Only the asking person |
| `/api/*` with a session token of another person | 403 `{"error":"not-your-session"}` |
| `/api/character` | for the token's person |
| the page, `/assets/*`, `/sprites/*`, `/objects/*` | `cache-control: private` (no shared cache may keep them); the page has the prefix and the `<meta name="office" data-base="<prefix>" data-sign-in="portal">` tag written in |
| sockets or requests over the per-person limit | 429 |
| upgrade while stopping, or a foreign `Origin` | 503, 403 (checked before the token) |
| `/auth/*` | not a route in this mode: the page, as any unknown path (needs a token) |
| path | `/apps/<name>/...` and `/apps/<name>` (the page) and bare paths are all served; the prefix is taken off once, on a whole segment |

## Close codes

| Code | Reason | Sent by | When |
|---|---|---|---|
| 4401 | `sign in` | the office | an upgrade without a good token (accepted, then closed at once; terminated after 2 s if not closed; at most 20 at a time, then plain 401) |
| 4401 | | the portal | the person's sign-in ended |
| 4403 | | the portal | the person's access changed or the account was disabled |
| 1001, 1011, 1012, 1006 | | anyone | a restart, an app that went away or a lost connection: the page reconnects as today |

After 4401, 4403 or a socket that never opened, the page asks `GET /api/me` without following redirects: 401 or a redirect = signed out card; 403 = access-changed card; 200 whose JSON says `how:"portal"` = reconnect (once a minute at most, then the card); any other 200 = signed out; anything else = retry as today.

## Page texts

- Signed out: "You're signed out of the office. Sign in again to come back." (button: Sign in again)
- Access changed: "Your access to the office has changed. Open it again to carry on." (button: Open again)
- Notice, 10 minutes or less before the end: "Your sign-in ends in N minutes. You'll be asked to sign in again, and a call you're in will end."

## Settings

| Setting | Rule |
|---|---|
| `SIGN_IN` | `oidc`, `portal` or `off`. Unset or empty with any sign-in setting present: refuses to start. `off` written out: starts without sign-in, ignores the rest |
| `SHYFT_PORTAL_ISSUER` | required; `https`, or `http` on a loopback host; no user name, password, query or `#`; its origin is also an allowed origin |
| `SHYFT_PORTAL_JWKS_URL` | required; same rules; kept an hour, asked again for an unknown key at most every 30 s, no fetch for 5 s after a failed one |
| `SHYFT_APP_AUD` | required; `^[a-z0-9][a-z0-9-]{0,62}$`; the audience and the path `/apps/<it>` |
| `PORTAL_ADMIN_ROLE` | optional; 1 to 64 plain characters, not `member` |
| `OIDC_*`, `SESSION_SECRET` with `SIGN_IN=portal` (or the portal's with `SIGN_IN=oidc`) | refuses to start |

The settings of both ways at once, and a sign-in setting without `SIGN_IN`, name the offending settings (never values) and both ways out in one line.

## Log lines (reasons only, each at most once a minute)

`portal sign-in refused: <missing|expired|audience|issuer|no-expiry|signature|algorithm|unknown-key|malformed|subject|issued-at|user-id|claims>`; `portal sign-in: tokens cannot be checked (the key set at SHYFT_PORTAL_JWKS_URL cannot be read)`. The start line says `sign-in portal`. Never a token, name, email, group or id.
