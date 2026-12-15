# Feature Specification: Signing in through a company portal

**Feature Branch**: `019-portal-sign-in`

**Created**: 2026-12-15

**Status**: Implemented and checked with a pretend portal; draft pull request on top of the sign-in pull request (016). Not yet tried by the users, nothing checked against a real portal. See `tasks.md` for what is open.

**Input**: some companies run all their apps behind one portal that signs everyone in and passes each request on to the right app, with a signed token that lives 60 seconds. The office has to run that way: the portal signs people in, the office checks the token on every request and takes who the person is from it. Off by default, like the other way to sign in.

## Scope note: an addition to the sign-in specification

The constitution lists "accounts and auth beyond a simple admin token" as out of scope until specified. [016-sign-in](../016-sign-in/spec.md) is that specification for signing in with the company's identity provider directly (`SIGN_IN=oidc`). This document adds the second way, `SIGN_IN=portal`, and adds no accounts of its own: the accounts and the roles live at the portal. It is switched **off** by default and changes nothing for anyone who does not set it, **except one rule that now covers both ways** (next section).

## What this replaces in 016

This feature replaces two sentences of [016's FR-001](../016-sign-in/spec.md); 016 itself is not edited.

- 016 said: "unset, empty or `off` MUST leave every code path as today". Now: `SIGN_IN` unset or empty **with any sign-in setting present** refuses to start, with one line naming those settings, because an office that looks protected would run open. `SIGN_IN=off` **written out** starts without sign-in and ignores the other sign-in settings, as a choice. Unset with no sign-in setting at all is still exactly today.
- 016 said: "The five settings are `SIGN_IN`, `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `SESSION_SECRET`". Now `SIGN_IN` is `oidc`, `portal` or `off`, and the settings of a way are only for that way: the `OIDC_*` settings and `SESSION_SECRET` for `oidc`, and `SHYFT_PORTAL_ISSUER`, `SHYFT_PORTAL_JWKS_URL`, `SHYFT_APP_AUD` and `PORTAL_ADMIN_ROLE` for `portal`. The settings of both ways at once refuse to start. This also changes the first way: a start with `OIDC_*` set and no `SIGN_IN` used to run open and now stops.

## Context: what already exists

- With sign-in on (016), the office takes who a person is from a signed cookie it sets itself, behind `/auth/*` routes, and answers `GET /api/me`.
- Behind a company portal the portal's own sign-in is the only sign-in: it signs the person in, strips or keeps its own cookie, and sends `Authorization: Bearer <token>` with every request to the office, the page and a socket upgrade included. It rewrites `Host` and sends no visitor address. It serves each app under `/apps/<name>/`, passing the request on with that part kept or taken off.
- The page used absolute addresses (`/api/...`, `/sprites/...`, `/ws`) and stored names without a prefix, so it could not be served from a deeper address.
- The member id is the account's user UUID in both ways of signing in, so desks, characters and pets carry over between them.

## Clarifications

### Session 2026-12-15

- Q: Who may use the office behind the portal, and who is admin? → A: Everyone the portal lets in has the role `member`. Admin only by an explicit setting (`PORTAL_ADMIN_ROLE`); unset, no role gives admin.
- Q: The name behind a portal? → A: It is the account's name, shown as text; the page cannot change it. (This differs from `SIGN_IN=oidc`, where the name can be edited.)
- Q: How long may someone stay in without signing in again? → A: The one-day longest stay of 016 stays as the backstop; the portal's own, shorter sign-in comes first.
- Q: Half-set sign-in settings? → A: They refuse to start with one line, in both ways of signing in; `SIGN_IN=off` written out is a deliberate way to run without.
- Q: Is the shared web address acceptable? → A: It comes with choosing the portal; it is stated plainly in the plan's Constitution Check and in the README, and the office puts its own name in front of what it stores in the browser.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Open the office from the portal and land in it as myself (Priority: P1)

A colleague opens the office from the portal (`https://portal.example/apps/office/`). The portal has already signed them in. The join card shows their account name and they walk in; their desk, character and pets are the ones tied to their account.

**Why this priority**: it is the whole purpose; everything else protects it.

**Independent Test**: with the pretend portal in front of the office, sign in as Alex and open the office: the join card says "Signed in as Alex", `GET /api/me` answers Alex's id and name, and the welcome carries Alex's account id.

**Acceptance Scenarios**:

1. **Given** sign-in on behind a portal, **When** a request arrives with a good token, **Then** the person is the token's `user_id` (lower-cased) with the token's name, and the page needs nothing else.
2. **Given** an account with no name, or whose name is an email address (the token's own or any other), **When** they join, **Then** they appear as "Shyft colleague"; no address is ever shown as a name.
3. **Given** a person already inside, **When** their 60-second token runs out, **Then** their open socket stays open; the token is checked once, when a request or socket opens.
4. **Given** the portal passes requests on with the prefix kept (`/apps/office/...`) or taken off, **When** the page, its files, pictures, the API and the socket are asked for, **Then** all of them are answered either way.

---

### User Story 2 - Without the portal's token, no way in (Priority: P1)

Behind the portal, everything needs the token, also when someone reaches the office's own address instead of the portal's.

**Why this priority**: the server is the only gate if its address is reachable.

**Independent Test**: straight at the office's address with no header, a wrong audience, an expired token, another issuer, `alg: none`, a token signed with the public key as a shared secret, a missing `exp`, an unknown key or the token in the address: every one is refused (401), and the page request gets one plain line.

**Acceptance Scenarios**:

1. **Given** a request without a good token, **When** it is for anything except `/health`, `/ready` and `/.well-known/app-roles`, **Then** it is refused 401.
2. **Given** a socket upgrade without a good token, **When** it arrives, **Then** it is accepted and closed at once with 4401 (a browser cannot read a refused upgrade), does nothing else and is cut after 2 seconds if the other side does not close.
3. **Given** the portal's key set cannot be read, **When** a request needs a check, **Then** the answer is 503, not 401, so nobody is told to sign in again because of the portal's trouble; after a failed fetch nothing is fetched for 5 seconds.
4. **Given** the portal rotates its keys, **When** a token signed with the new key arrives, **Then** it is accepted after one fetch (at most one fetch every 30 seconds for an unknown key).
5. **Given** a token that is good except for its algorithm, **When** it is RS256, RS384, RS512, ES256, ES384 or ES512, **Then** it can pass; any other (`none`, `HS256`, `PS256`, `EdDSA`) is refused.

---

### User Story 3 - Nobody can act as me, and nothing of me leaks (Priority: P1)

The member id and the name come from the token and the page cannot change either. Email, groups and the token's own ids never leave the check.

**Why this priority**: Principle III.

**Independent Test**: a join carrying another member's id shows the token's id; a session token that belongs to someone else answers 403 `not-your-session` on `/api`; a search of every frame, answer and log line for the account's email finds nothing.

**Acceptance Scenarios**:

1. **Given** a join that carries another member's id or a name, **When** it arrives, **Then** both are ignored.
2. **Given** a token whose `sub` is the person's email, **When** the person joins and uses the API, **Then** that address, the groups, the token id and every `X-Forwarded-*` value are never kept, shown or logged; a refused token is logged as one word, at most once a minute.
3. **Given** the session token of person A and the portal token of person B on one `/api` request, **When** it arrives, **Then** it is refused 403 `{"error":"not-your-session"}`, and the page treats that as a failed save, never as signed out.
4. **Given** a refused socket, **When** it sends a join, a 70 KB frame or broken bytes, **Then** nothing happens: no player, no answer, no log flood, no crash.

---

### User Story 4 - Off is exactly today, and half-set settings never run open (Priority: P1)

Without sign-in settings, `npm install && npm run dev` and every existing deployment behave as before. Settings that are present without the switch stop the start.

**Why this priority**: Principle V, and the one rule that changed from 016.

**Independent Test**: the earlier sign-in-off, sign-in-flow and socket-limits tests pass unedited; start with `SHYFT_APP_AUD` and no `SIGN_IN`: the server refuses with one line naming it and both ways out.

**Acceptance Scenarios**:

1. **Given** no sign-in setting at all, **When** the server starts, **Then** it runs without sign-in, the sign-in libraries are never loaded and the page is byte for byte what a build for the root of a site gave.
2. **Given** `SIGN_IN` unset or empty with any sign-in setting present, **When** the server starts, **Then** it refuses, naming the settings (never their values) and both ways out: set `SIGN_IN`, or set `SIGN_IN=off`.
3. **Given** `SIGN_IN=off` written out with sign-in settings present, **When** the server starts, **Then** it runs without sign-in and ignores them.
4. **Given** the settings of both ways, **When** the server starts, **Then** it refuses naming the ones that do not belong.
5. **Given** `SIGN_IN=portal` with a missing or bad issuer, key-set address or name, or `PORTAL_ADMIN_ROLE=member`, **When** the server starts, **Then** it refuses with one line per problem.

---

### User Story 5 - The page works under the portal's address (Priority: P1)

The page is served from `/apps/<name>/` and builds every address it uses from that, with or without the trailing slash.

**Why this priority**: without it the page cannot load behind the portal at all.

**Independent Test**: the built page, served by the office behind the pretend portal with the prefix kept and with it taken off, loads, joins and loads one sprite sheet and one uploaded object; nothing is asked of the portal outside `/apps/<name>/`.

**Acceptance Scenarios**:

1. **Given** the page behind a portal, **When** it is served, **Then** the server writes the prefix into the asset addresses and into one `<meta name="office">` tag; the page builds every request address from that tag.
2. **Given** a stored name (a saved name, a key, a jam setting), **When** the page stores it, **Then** the prefix is in front of it, so apps on the same web address do not trip over each other's names; without a prefix the names stay as they are.
3. **Given** a picture address sent by the server, **When** the page sets it, **Then** it goes through the same function once; a `blob:`, `data:` or full address is left alone.

---

### User Story 6 - When my sign-in ends, I am told and nothing keeps trying (Priority: P2)

When the portal ends a sign-in, or changes someone's access, the page shows one card in both views and stops connecting. Ten minutes before the end it shows a notice.

**Why this priority**: without it a signed-out page retries for ever and shows nothing.

**Independent Test**: end the pretend portal's session for Alex: Alex's page shows "You're signed out of the office. Sign in again to come back." with one button, camera, microphone and share are off, and no request or socket follows for 30 seconds; Sam stays connected.

**Acceptance Scenarios**:

1. **Given** a socket that closed with 4401, 4403 or never opened, **When** the page asks `GET /api/me` (without following redirects), **Then** 401 or a redirect shows the signed-out card, 403 the "access changed" card, a good 200 reconnects (at most one such reconnect a minute, then the card), and anything else retries as today.
2. **Given** a close that is a lost connection (1001, 1011, 1012, 1006 after an open socket), **When** it happens, **Then** the page reconnects as it does today, so a restart of the office or of the portal is not a sign-out.
3. **Given** the card, **When** it shows, **Then** it takes keyboard focus, has one button that loads the page again, and the camera, microphone and screen share are switched off.
4. **Given** the sign-in ends in 10 minutes or less, **When** the page checks (every 30 seconds and on waking), **Then** it shows "Your sign-in ends in N minutes. You'll be asked to sign in again, and a call you're in will end." The time left is a duration from `/api/me`, kept as a local end time.
5. **Given** a personal access token (no session end), **When** the person uses the office, **Then** there is no notice and the one-day longest stay applies.

---

### User Story 7 - Limits and admin that fit a portal (Priority: P2)

The portal sends no visitor address, so limits count per signed-in person, and admin is a role the portal gives.

**Why this priority**: without it one address (the portal's) would count as everyone.

**Independent Test**: 101 sockets from one person: the 101st is refused 429; 101 people from one address are all let in; a token whose `app_role` is the admin role opens the admin panel, and with `PORTAL_ADMIN_ROLE` unset no token does.

**Acceptance Scenarios**:

1. **Given** sign-in behind a portal, **When** a person opens more than `MAX_SOCKETS_PER_ADDRESS` sockets, **Then** the next is refused 429; the character-lookup limit counts per person as well.
2. **Given** `PORTAL_ADMIN_ROLE` is set, **When** the token's `app_role` equals it, **Then** the person is an admin; `ADMIN_TOKEN` works as before.
3. **Given** the portal asks `GET /.well-known/app-roles` with no token, **Then** it gets `member` and, when set, the admin role.

---

### User Story 8 - Try it without a portal (Priority: P3)

A developer can run a pretend portal and a load check through it.

**Why this priority**: the real portal is not at hand while building, and its problems must be reproducible.

**Independent Test**: `npm run fake-portal` prints the settings and controls; `npm run bots -- --count 25 --groups 5x5` passes directly and through it.

**Acceptance Scenarios**:

1. **Given** the pretend portal, **When** it is asked, **Then** it signs people in, passes requests and sockets on (prefix kept or taken off, `Host` rewritten, `Cookie` and `Authorization` dropped, no visitor address) and can send every kind of broken token, end a session (4401), change or disable a role (4403), restart (1012), drop the app (1011) and answer an expired session three ways.
2. **Given** `--url` with `OFFICE_BOTS_TOKEN` or `OFFICE_BOTS_COOKIE` in the environment, **When** the bots run, **Then** all are one person with that person's name, still count as separate players, and `--pets` and `--door` refuse with one line.

---

### Edge Cases

- **The portal's keys are unreachable at start**: the office starts anyway; requests that need a check get 503 until the keys can be read. Tokens signed by a key already held keep working for up to an hour.
- **A refusal storm of sockets**: at most 20 refused sockets wait at once; more get a plain 401.
- **A personal token** (`auth_method: api_token`, no `session_exp`): no end time, no notice; `Identity` ends at the longest stay of one day.
- **A `session_exp` the portal sends in milliseconds** is read as seconds (no notice ever); only a real token shows the unit. Open.
- **The slug**: `SHYFT_APP_AUD` is 1 to 63 lower-case letters, digits and dashes, not starting with a dash; `/apps/office-dev` is not under `/apps/office`; `/apps/office` without the slash is the page.
- **The item helper** waits 60 seconds by default, the same as a portal that cuts requests at 60: the README says to set `ITEM_AI_TIMEOUT_MS=50000` behind one.
- **One person with 100 tabs**: allowed; the 101st is refused.
- **A removed colleague**: the portal stops sending tokens, so their next request is refused; their open socket is closed by the portal, and the one-day longest stay bounds the rest.

## Requirements *(mandatory)*

### Functional Requirements

**Switch and settings**
- **FR-001**: `SIGN_IN` MUST be `oidc`, `portal` or `off`. `SIGN_IN=portal` needs `SHYFT_PORTAL_ISSUER`, `SHYFT_PORTAL_JWKS_URL` and `SHYFT_APP_AUD`; `PORTAL_ADMIN_ROLE` is optional. This replaces the five-settings list of 016 FR-001.
- **FR-002**: `SIGN_IN` unset or empty with any sign-in setting present MUST stop the start with one line naming the settings (never their values) and both ways out; `SIGN_IN=off` written out MUST start without sign-in and ignore the rest; the settings of both ways at once MUST stop the start. With no sign-in setting at all the office MUST be exactly today's. This replaces the "unset leaves every code path as today" sentence of 016 FR-001.
- **FR-003**: The two addresses MUST be `https`, or `http` only on a loopback host, with no user name, password, query or `#` part. `SHYFT_APP_AUD` MUST match `^[a-z0-9][a-z0-9-]{0,62}$`. `PORTAL_ADMIN_ROLE` MUST be 1 to 64 plain characters and not `member`.
- **FR-004**: The start line MUST say `sign-in portal` and never a setting's value. With `SIGN_IN=off` written out and other sign-in settings present it MUST say `sign-in off` and name the settings it ignores.

**The token**
- **FR-005**: A token MUST be read from `Authorization: Bearer` only, never from the address, and checked once per request or upgrade.
- **FR-006**: A token MUST be signed by a key in the portal's key set with RS256/384/512 or ES256/384/512, name `SHYFT_PORTAL_ISSUER` as issuer and `SHYFT_APP_AUD` as audience, carry `exp`, `sub` and `iat`, and carry `user_id` as a UUID; a clock difference of 5 seconds is tolerated. The key set MUST be kept for an hour and asked again for an unknown key at most every 30 seconds.
- **FR-007**: When the key set cannot be read the answer MUST be 503 (not 401), and nothing MUST be fetched for 5 seconds after a failed fetch. Anything unexpected in the check MUST count as "cannot be checked", never as a pass.
- **FR-008**: Only the person's id, name, times and whether the role is the admin one MUST be taken from a token. `sub` (the account's email), email, groups, token ids, `actor_label` and every `X-Forwarded-*` value MUST NOT be kept, logged or echoed.

**Gates and identity**
- **FR-009**: Everything except `/health`, `/ready` and `/.well-known/app-roles` MUST need a good token: 401 without one (one plain line for a page request, `cache-control: no-store`).
- **FR-010**: A socket upgrade without a good token MUST be accepted and closed with 4401 (reason `sign in`), after the draining 503 and origin 403 checks; such a socket MUST NOT count as a connection, keep a message handler, count against any limit or be able to crash the process; it MUST be cut after 2 seconds; at most 20 MUST wait at once.
- **FR-011**: The member id MUST be the token's `user_id` lower-cased and the name MUST be the account's name (cleaned and clamped, "Shyft colleague" when none or an address); `join.memberId` and `join.name` MUST be ignored.
- **FR-012**: `GET /api/me` MUST answer 200 `{signIn:'on', how:'portal', signedIn:true, memberId, name, endsInMs?}` for the person asking and nothing about anyone else.
- **FR-013**: On `/api` the person of the session token MUST be the person in the request's portal token, else 403 `{"error":"not-your-session"}`; `/api/character` MUST answer for the token's person.
- **FR-014**: `PORTAL_ADMIN_ROLE` set: a token whose `app_role` equals it is an admin. Unset: no role is. `ADMIN_TOKEN` MUST work as before.
- **FR-015**: `MAX_SOCKETS_PER_ADDRESS` and the character-lookup limit MUST count per signed-in person in this mode.
- **FR-016**: The origin of `SHYFT_PORTAL_ISSUER` MUST be an allowed origin for pages; no HSTS header is sent in this mode.
- **FR-017**: `GET /.well-known/app-roles` MUST answer `{slug, version:1, roles}` with `member` and the admin role when set, without a token.

**The prefix**
- **FR-018**: The office's path at the portal MUST be `/apps/<SHYFT_APP_AUD>`, from the setting only, never a header. The server MUST take it off once and only on a whole segment, for HTTP and for upgrades, and MUST serve bare paths too.
- **FR-019**: The server MUST write the prefix into the page's asset addresses and into one `<meta name="office">` tag; the page MUST build every `fetch`, `WebSocket` and `src` address from it, and every stored name MUST carry it. Without a prefix, the page is what a build for the root of a site gave.
- **FR-020**: Behind a portal the page, `/assets/*`, sprites and objects MUST answer `cache-control: private`.

**The page**
- **FR-021**: With the tag saying portal, the page MUST ask `GET /api/me` before showing who the person is, treat only a 200 whose JSON says `how:'portal'` as signed in, and fill the id and the name from it (the name as text). With no such tag it MUST make no request to `/api/me` and reconnect as it does today.
- **FR-022**: After a close with 4401, 4403 or a socket that never opened, the page MUST ask `/api/me` without following redirects before doing anything else, as in User Story 6.
- **FR-023**: The card MUST show in both views, take focus, have `role="alertdialog"`, hold one button that loads the page again, and switch the camera, microphone and screen share off first.
- **FR-024**: The notice MUST show 10 minutes before the end and not when no end is known.

**Trying and load checking**
- **FR-025**: `npm run fake-portal` MUST run on `127.0.0.1` only, be outside the image, and never use the production token library, so the two sides are independent.
- **FR-026**: `npm run bots` MUST take a token or a cookie for a portal from the environment only and never print it.

### Key Entities

- **Portal token**: the signed token of one request, 60 seconds. Not stored.
- **Identity**: member id (the account's UUID), name, times, admin flag. Lives for one request or one socket.
- **Prefix**: `/apps/<SHYFT_APP_AUD>`, or empty.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: With sign-in behind a portal, 0 requests without a good token get anything but 401 (or 503 when the keys cannot be read), tested for every token fault and straight at the office's own address.
- **SC-002**: The verdicts of the office's checker match the company's own checker on 48 of 51 token forms; the other 3 are the office's three stricter rules (no `exp`, no `user_id`, `user_id` not a UUID).
- **SC-003**: A join with another member's id or a name changes nothing; the person is the token's.
- **SC-004**: No frame, answer or log line contains the account's email, groups or a token id.
- **SC-005**: With sign-in off, the earlier sign-in-off, sign-in-flow, socket-limits and net tests pass unedited and the page equals a root build.
- **SC-006**: 25 bots in five groups of five are linked as they should be, directly and through the pretend portal.
- **SC-007**: The page makes no request outside `/apps/<name>/` behind the portal (a test fails on any new bare address in the page).
- **SC-008**: After the card shows, no request or socket follows for 30 seconds and every camera, microphone and share track has ended. *(Browser run: open.)*
- **SC-009**: The docker image loads the token library and starts in portal mode (`npm run docker:smoke`). *(Not run yet.)*
- **SC-010**: A real portal's token has the shape the office reads. *(Only a real portal can show.)*

## Assumptions

- **Gather parity (Principle I)**: Gather has no company portal; this is a deployment choice, not a feature of the product. No asset is added. Differences on purpose, as in 016: no guests while sign-in is on, admin by a role the portal gives (or the admin key).
- The portal's own tokens put the account's email in `sub`; the stable account id is `user_id`, a UUID, the same user id the other way gets as its subject. Only a real token shows its exact form (dashes, case).
- Everything the portal passes on is trusted only through the token, never through `X-Forwarded-*`.
- The office keeps no session of its own behind a portal: the portal signs people in and out.
- The company's own checking package is private and is not used; the checker here is `jose`, written against the same rules, with three stricter ones.
- **The shared web address**: every app behind the portal is served from the portal's address, so the browser treats them as one site. A page of another app (or a flaw in a script of one) can open the office's socket and API as the signed-in person, read what the office keeps in that browser, and use the camera and microphone permission that was given. The office prefixes its stored names; that is tidiness, not a wall. This is weaker than `SIGN_IN=oidc` at its own address and comes with choosing the portal.
- **Out of scope** (separate follow-ups): the page of the first way to sign in (016 part 2; the card here can be reused); the first-person shooter's addresses (use the address function when that branch lands); a per-person admin panel; the real portal's own checks (below).
- **Only a real portal can show**: the exact form of `user_id`; whether `session_exp` is in seconds; whether the portal keeps or takes off the prefix; its `Origin` on upgrades; a key it uses less than 30 seconds after publishing it; what an expired session answers to `fetch`; 3 MB uploads; delay and drops under 25 to 50 walkers; 30 minutes in a background tab; real groups and roles; the camera permission under the portal's address.
