# Research: Sign-in (016)

## R1. Which way to sign in

| Option | For | Against |
|---|---|---|
| **A. The company's provider directly, with the office's own client** (chosen) | Works without the portal; the same provider user id; a pattern another company app already uses | The office runs its own sign-in routes |
| B. Behind the company portal's proxy | Nothing to build in the office | The portal does not carry WebSockets yet (planned), and the office is the only gate on its own address |
| C. A shared admin token for everyone | Nothing new | Does not fix impersonation; not accounts |

- **Decision**: A, behind a seam: one function answers who a request is, with sources `off` and `oidc`; a `portal` source can be added later with the same provider user id and no change to callers.
- Constitution: "accounts and auth beyond a simple admin token" is out of scope until specified; this folder is that specification.

## R2. The library

`openid-client` 6.9.1 (MIT; checked 2026-12-15; its two dependencies are by the same author). One call (`authorizationCodeGrant`) checks state, nonce, PKCE, issuer, audience, expiry and signature. Hand-written verification is about 150 lines of security code; `oauth4webapi` alone has no dependencies but more ways to misuse it. Pinned exactly, in `dependencies`; `server/oidc.ts` is the only importer and loads only when sign-in is on, so with it off the library is never loaded.

## R3. Sessions

- **A signed cookie** (HMAC-SHA256 over a purpose and the payload, key `SESSION_SECRET`, `timingSafeEqual`), not a server-side store. It survives restarts; no new `data/` format. Name `__Host-shyft-office` with `Secure` over https, `shyft-office-session` over http (decided from `PUBLIC_URL`, never from a header).
- **12 hours** to open a connection (`exp`), kept by the browser for 24 hours so that a page still connected can use pictures and the API. An open socket is never cut by `exp`.
- **Signed out** sessions are remembered by their `sid` in memory until their own end; sign-out closes that `sid`'s sockets with 4401. After a restart a copied signed-out cookie works again until its 12 hours end (README says so).
- **One day at most** (user's ruling): measured from the sign-in time, applied by a one-minute sweep only when the person is in no call; pictures and `/api` stop honouring a sign-in older than a day.
- Flow state in a second cookie, 10 minutes, path `/auth`, so the flow does not depend on one process staying up.

## R4. Identity

The member id is the account's subject, lower-cased, and it MUST be a UUID (the provider's "based on the user's UUID" subject mode; the default hashed mode gives other ids and is refused with a plain page and a log line). The name is the `name` claim, else `preferred_username`, else "Shyft colleague", trimmed, control characters removed, at most 64 characters, then clamped to 24 characters like any name. A name typed on the join card wins. Email is not requested.

## R5. What must be behind the cookie

Today nothing gates entry: the upgrade checks only draining and `Origin`; the API trusts the per-socket token (except `/api/character`, which answers any id); `/sprites/*` and `/objects/*` are open. With sign-in on: the upgrade (401), `/api/*`, `/sprites/*`, `/objects/*` (401 `{"error":"signed-out"}`). Open: `/health`, `/ready`, `/api/me`, `/auth/*`, the page and `/assets/*`, so the sign-in card can show. A walk with odd spellings (`/%61pi/layout`, `/api%2Flayout`, `/x/../api/layout`, `/api\layout`, `/sprites`, `/api/me/x`) shows every one that reaches data answers 401; `//api/layout` and `/API/layout` fall to the page shell.

## R6. Gather parity (Principle I)

| Question | Finding | Status |
|---|---|---|
| Does entering a space need an account? | Google or email-code sign-in; company single sign-on on business plans | **inferred** |
| Are guests allowed? | Per space, by link or password | **inferred** |
| Is the display name filled from the account and editable? | Yes | **inferred** |

Differences on purpose: no guests while sign-in is on (ruling), admin stays a key.

## R7. Alternatives rejected for this feature

- Hiding other members' ids on the wire (the "per-session handle"): about 30 files across desks, knocks, pets and tests, and it changes messages with sign-in off, which breaks "off is today". With sign-in on a copied id is useless anyway. Its own follow-up.
- Admin from a provider group: needs a groups mapping at the provider first; the admin key still works on top of sign-in.
- A return path after sign-in: always `/` (no open redirect).

## R8. Risks seen and what covers them

| Risk | Cover |
|---|---|
| A missed route leaks pictures or data | One allow-list gate in `serveHttp`; a route walk test; a security read of the diff before switch-on |
| The provider's subject is not a UUID | Refused with a plain page and a log line; README provider checklist |
| A cross-site socket with the Lax cookie | The origin check still runs first; a foreign-origin test |
| The page loops between office and provider | A `note` cookie (`signed-out`, `failed`) makes the page show a card instead of redirecting |
| Provider down at office start | Discovery is lazy and retried; the office starts |
| A failed exchange hard to diagnose | The line carries the library's fixed code and the provider's plain error word, never a message or description |
| The image never loaded the library | `npm run docker:smoke` starts it with sign-in on |
| Removed colleague stays in | Disable the account, change `SESSION_SECRET` and restart the office (a restart alone keeps every sign-in); the one-day rule bounds the rest |
