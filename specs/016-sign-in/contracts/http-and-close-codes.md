# HTTP routes, answers and close codes: Sign-in (016)

No WebSocket message is added or changed. With sign-in off the only new thing is `GET /api/me`.

## Answers by route

| Route | Sign-in off | Sign-in on |
|---|---|---|
| `GET /api/me` | 200 `{"signIn":"off"}` | no sign-in: 401 `{"signIn":"on","signedIn":false}` plus `"note":"signed-out"` or `"failed"` when set; signed in: 200 `{"signIn":"on","signedIn":true,"memberId":"<uuid>","name":"<name>"}`. Always `cache-control: no-store`. |
| `GET /auth/start` | the page, as any unknown path | 302 to the provider; sets the flow cookie, clears the note. 503 plain text when the provider cannot be reached; 429 over 120 a minute per address. |
| `GET /auth/callback` | the page | 303 to `/` with the session cookie; or 303 to `/` with `note=failed` (bad state, missing or old flow cookie, provider error, failed exchange); 403 plain page when the account id is not a UUID; 429 over the limit. |
| `POST /auth/sign-out` | the page | 303 to `/` with the session cookie cleared and `note=signed-out`; 403 without an allowed `Origin`; 405 for other methods. |
| any other `/auth/*` | the page | 404 |
| `/api/*`, `/sprites/*`, `/objects/*` | as today | 401 `{"error":"signed-out"}` without a sign-in |
| `/health`, `/ready`, the page, `/assets/*` | as today | as today |
| WebSocket upgrade | as today | 401 without a sign-in (after draining 503 and origin 403) |
| `/api/character` | by `X-Shyft-Member` | for the signed-in account; the header is ignored |
| `/objects/*` pictures | `cache-control: public, max-age=31536000, immutable` | `private, max-age=31536000, immutable` |

## Close code

| Code | Reason text | When |
|---|---|---|
| 4401 | `signed out` | the person signed out (that sign-in's sockets only) |
| 4401 | `sign in again` | the sign-in is older than 1 day and the person is in no call |
| 4401 | `sign in` | a socket without an identity while sign-in is on (fail closed) |

A page treats 4401 as "ask `/api/me`, do not retry blindly" (part 2).

## Cookies

| Cookie (https / http) | Holds | Attributes |
|---|---|---|
| `__Host-shyft-office` / `shyft-office-session` | `{v:1, sub, name, sid, iat, exp}`: lower-case account UUID, name (at most 64), 32-hex sign-in id, times; `exp` = `iat` + 12 h | `HttpOnly; SameSite=Lax; Path=/; Max-Age=86400`, `Secure` on https, no `Domain` |
| `__Secure-shyft-office-flow` / `shyft-office-flow` | `{v:1, state, nonce, verifier, exp}`; `exp` = 10 min | `HttpOnly; SameSite=Lax; Path=/auth; Max-Age=600`, `Secure` on https |
| `shyft-office-note` | `signed-out` or `failed` | `HttpOnly; SameSite=Lax; Path=/`; ends with the browser session |

A value is `base64url(JSON) + "." + base64url(HMAC-SHA256(SESSION_SECRET, purpose + "." + payload))`; the purpose (`session` or `flow`) is inside what is signed, so one kind never opens as the other; over 3 KB, a wrong shape or `v` other than 1 is refused.

## Provider settings the office needs

Redirect address `<PUBLIC_URL>/auth/callback` (strict match); subject mode "based on the user's UUID"; "Include claims in id_token" on; scopes `openid profile`; an RS256 signing key; the issuer URL copied exactly as the provider shows it.

## Log lines (reasons only)

`sign-in failed: <state|exchange|provider-error|flow-cookie>` with the library's code and the provider's error word when they are plain words; `sign-in: the sign-in provider cannot be reached (discovery failed)`; `sign-in refused: the provider's subject is not a user UUID (...)`; `sign-in: the provider sends no name claim (...)`. Each at most once a minute. Never a code, token, cookie, email, claim or name.
