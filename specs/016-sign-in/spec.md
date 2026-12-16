# Feature Specification: Sign-in

**Feature Branch**: `016-sign-in`

**Created**: 2026-12-15

**Status**: Part 1 (server) implemented as a draft PR, off by default; part 2 (the page) not started

**Input**: the office has to be set up so people sign in with the team's own identity provider. Today anyone who can open the office's address gets in, and a member is whatever id the browser says it is, so anyone who copies another member's id can act as them (desks, characters, pets).

## Scope note: this is the specification the constitution asks for

The constitution lists "accounts and auth beyond a simple admin token" as **out of scope until specified**. This document is that specification. It is switched **off** by default and changes nothing for anyone who does not set it. The repo owner's OK (Paul) is still pending: the pull request stays a draft until it is given.

## Context: what already exists

- A **member** is a browser identity: a UUID the browser keeps and sends when it joins. A missing or invalid one makes a **guest** (`eph-` id). Nothing checks it, so it can be copied.
- The **admin key** (`ADMIN_TOKEN`) lets someone open the admin panel; it is not an account.
- `/api/*` answers anyone who holds a connection's session token (and `/api/character` answers any id), `/sprites/*` and `/objects/*` answer anyone.
- The page opens the join card straight away and reconnects for ever when the connection is refused.
- Desks, characters, pets, items and pointing sessions are all keyed by the member id (a UUID), so a real account id that is a UUID fits every saved file without a change.

## Clarifications

### Session 2026-12-12

- Q: How is the impersonation problem fixed? → A: By real sign-in through the company's provider, not by a stop-gap.

### Session 2026-12-14

- Q: Which way? → A: The company's provider directly, now, with the office's own sign-in at its own address, behind a seam so the company portal's way can be added later (same provider user id).
- Q: What happens to today's desks, characters and pets? → A: "all of it gets unassigned ... just been testing if it works right. so start fresh once we push to prod". No migration of test data.
- Q: Who may sign in? → A: Anyone at Shyft: every user the provider knows, no group check. No guests while sign-in is on. The shown name defaults to the account name and can be changed.

### Session 2026-12-15

- Q: Build it all, and make sure the four open questions get resolved. → A: "build it atll and make sure that 1-4 gets resolved", switched off while the team tests ("don't need it enabled for us as we're testing").
- Q: How long may someone stay in without signing in again? → A: "longest someone can stay in w out signing in is 1 day". It is applied only when the person is not in a call.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Sign in with my Shyft account and land in the office (Priority: P1)

A colleague opens the office address, is sent to the company sign-in page (silently when already signed in to Shyft), comes back, and lands on the join card with their account name filled in. Their desk, character and pets are theirs on any device.

**Why this priority**: it is the whole purpose; everything else protects it.

**Independent Test**: with the pretend provider, open `/auth/start`, choose Alex, and see the office's `/api/me` answer with Alex's id and name; join: the member id in the welcome is Alex's account id. (Part 1 proves this with an integration test; the browser path is part 2.)

**Acceptance Scenarios**:

1. **Given** sign-in on, **When** someone completes the provider's sign-in, **Then** the server sets a signed cookie and `GET /api/me` answers who they are.
2. **Given** an account whose id is not a UUID (the provider's subject mode is wrong), **When** the sign-in comes back, **Then** the server refuses with a plain page saying what to set and logs one line naming the fix.
3. **Given** a signed-in person, **When** they join without typing a name, **Then** their account name is used, never "Guest"; a name they type wins.
4. **Given** the server restarts, **When** a signed-in page reconnects, **Then** it is still signed in (nothing is stored on the server).

---

### User Story 2 - Without a sign-in, no way in (Priority: P1)

With sign-in on, someone who is not signed in cannot open a socket, call the API or load the office pictures. They can still load the page itself, so a sign-in card can be shown.

**Why this priority**: the server is the only gate on a public address.

**Independent Test**: with no cookie, a WebSocket upgrade, `/api/layout`, `/api/character`, `/sprites/x.png` and `/objects/x.png` answer 401; `/health`, `/ready`, `/` and `/assets/*` do not.

**Acceptance Scenarios**:

1. **Given** no, a tampered, another-secret, expired or signed-out cookie, **When** a socket is opened, **Then** the upgrade is refused with 401 and no connection exists.
2. **Given** a valid cookie and a foreign `Origin`, **When** a socket is opened, **Then** it is refused 403 (the origin check runs first, as today).
3. **Given** `/api`, `/sprites` or `/objects` in any spelling that reaches them, **When** there is no sign-in, **Then** 401 `{"error":"signed-out"}`.

---

### User Story 3 - Nobody can act as me (Priority: P1)

With sign-in on, the member id comes from the signed cookie and never from a message. Copying a colleague's id into the browser changes nothing.

**Why this priority**: it closes the impersonation hole that started the feature (Principle III).

**Independent Test**: Sam joins with Alex's id in the message and Sam's cookie: the welcome and Alex's view both show Sam's own id; `/api/character` with Sam's cookie and Alex's `X-Shyft-Member` answers Sam's look.

**Acceptance Scenarios**:

1. **Given** a join that carries another member's id, **When** it arrives, **Then** it is ignored.
2. **Given** a socket that somehow has no identity while sign-in is on, **When** it connects, **Then** it is closed (4401) and never takes an id from the page.
3. **Given** the provider also sends an email, **When** anyone joins, **Then** no email, claim, cookie value or token is sent to another page or written to the log.

---

### User Story 4 - Off is exactly today (Priority: P1)

Without the settings, `npm install && npm run dev` and every existing deployment behave as before: same messages, same saved files, guests included.

**Why this priority**: Principle V; sign-in is optional configuration.

**Independent Test**: the welcome's and each person's field names, id and name rules, `/api/character` by header, the saved files and the answers of `/auth/*` equal today's; every earlier test file passes unedited.

**Acceptance Scenarios**:

1. **Given** sign-in unset, empty or `off`, **When** the server starts, **Then** the start line says `sign-in off`, the sign-in library is never loaded and no timer runs.
2. **Given** sign-in off, **When** `GET /api/me` is asked, **Then** it answers 200 `{"signIn":"off"}` (the only new answer; it was an unused 401).
3. **Given** sign-in on but a setting missing or bad, **When** the server starts, **Then** it refuses to start with one line per problem and no secret in it.

---

### User Story 5 - Change the name others see, and sign out (Priority: P2)

The join card shows the account name and lets the person change it. A small **Sign out** leaves the office (not the company account). **Part 2.**

**Why this priority**: part 1 already gives a sensible name; this makes it editable and gives a way out.

**Independent Test**: sign in as Alex: the join card says "Alex"; change it and the others see the new name; press Sign out: the card says "You signed out." with a Sign in with Shyft button; the server has closed that sign-in's other tabs.

**Acceptance Scenarios**:

1. **Given** sign-in on, **When** someone signs out (the server part), **Then** every page of that sign-in is closed with 4401, a copy of the cookie is dead for the rest of the server's life and other people stay connected.
2. **Given** a signed-out page (part 2), **When** it opens, **Then** it shows the card and does not bounce straight back to the provider.

---

### User Story 6 - One day at most, never during a call (Priority: P2)

A page that has been in the office for more than a day since its sign-in is asked to sign in again, at the first minute its person is not in a call. A call is never cut. Pictures and the API stop honouring a sign-in older than a day.

**Why this priority**: the user's ruling; it bounds how long a removed colleague can stay in.

**Independent Test**: with the clock moved 25 hours, a signed-in member who is alone is closed with 4401 within one sweep; one in a call stays until the call ends, then is closed; under 24 hours nothing happens; with sign-in off there is no timer.

**Acceptance Scenarios**:

1. **Given** a sign-in older than a day and a person in a call, **When** the sweep runs, **Then** they are not cut; **When** the call ends, **Then** the next sweep closes them with 4401.

---

### User Story 7 - The page tells me my sign-in ended (Priority: P2)

When the connection closes because the sign-in ended, the page asks the server who it is, stops retrying for ever, and shows "Sign in again". While connected, a refused picture or API call shows "Sign in again to keep everything working" without cutting the call. **Part 2.**

**Why this priority**: without it a signed-out page loops silently; part 1 alone leaves that loop.

**Independent Test**: close a signed-in page's sign-in on the server: the page stops reconnecting and shows the card; with sign-in off the reconnect loop is unchanged.

---

### Edge Cases

- **The provider is down** when the office starts: the office starts anyway; the first sign-in answers 503 "can't be reached" and the next tries again.
- **A person signs in as someone with no name claim**: they sign in as "Shyft colleague" and the log says once a minute to turn on "Include claims in id_token".
- **A removed colleague**: disabling the account stops new sign-ins; a restart alone does not put the person out, because their sign-in still opens connections until its 12 hours end. To remove someone now, disable the account, change `SESSION_SECRET` and restart the office (every page must sign in again). The one-day rule bounds the rest.
- **Two tabs of one person** share one member, as today.
- **A restart signs nobody out**, but a signed-out cookie copy works again after one until its 12 hours end (signed-out sign-ins are remembered in memory only).
- **Changing `SESSION_SECRET`** signs everyone out.
- **Old desks and pets** stay under the old browser ids; a fresh data volume is advised when sign-in is first switched on.

## Requirements *(mandatory)*

### Functional Requirements

**Switch and settings**
- **FR-001**: One setting, `SIGN_IN`, turns sign-in on (`oidc`); unset, empty or `off` MUST leave every code path as today. The five settings are `SIGN_IN`, `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `SESSION_SECRET` (at least 32 characters), with `PUBLIC_URL` required.
- **FR-002**: A bad or missing setting while on MUST stop the server with one line per problem and no secret or URL value in it. An issuer or public address MUST be `https`, or `http` only on a loopback host.
- **FR-003**: The start line MUST say `sign-in off` or `sign-in on` and never a secret.

**Sign-in flow**
- **FR-004**: The routes `/auth/start`, `/auth/callback` and `/auth/sign-out` MUST run an OpenID Connect authorization-code flow with PKCE (S256), state and nonce, scope `openid profile` (no email), with the redirect address built from `PUBLIC_URL` and never from a request header.
- **FR-005**: The callback MUST refuse an account id that is not a UUID with a plain page and one log line naming the fix.
- **FR-006**: The session MUST be a signed cookie (HMAC-SHA256, key `SESSION_SECRET`) holding the lower-cased account id, the account name (at most 64 characters), a sign-in id and its times; it MUST survive a server restart and need no file in `data/`. Over https it uses the `__Host-` name and `Secure`; whether it is https comes from `PUBLIC_URL` only.
- **FR-007**: The flow's own state MUST live in a second signed cookie, 10 minutes, path `/auth`.
- **FR-008**: `/auth/start` and `/auth/callback` MUST be limited to 120 requests a minute per address (honouring `TRUST_PROXY`); sign-out MUST require a POST with an allowed `Origin`.
- **FR-009**: Failures MUST be logged by reason only (and the library's fixed error code and the provider's plain error word), at most once a minute each; never a code, token, cookie, email, claim or name.

**Gates and identity**
- **FR-010**: With sign-in on, a socket upgrade without a genuine, unexpired, not signed-out cookie MUST be refused with 401, after the existing draining and origin checks.
- **FR-011**: With sign-in on, `/api/*`, `/sprites/*` and `/objects/*` MUST answer 401 `{"error":"signed-out"}` without a sign-in; `/health`, `/ready`, `/api/me`, `/auth/*`, the page and `/assets/*` MUST stay open. Custom object pictures MUST answer `cache-control: private` with sign-in on (`public` off).
- **FR-012**: With sign-in on, the member id MUST be the account id and `join.memberId` MUST be ignored; no guest id is ever issued; an empty name falls back to the account name. A socket with no identity MUST be closed.
- **FR-013**: With sign-in on, `/api/character` MUST answer for the signed-in account and ignore `X-Shyft-Member`.
- **FR-014**: `GET /api/me` MUST answer `{signIn:'off'}` (200) off; 401 `{signIn:'on', signedIn:false, note?}` signed out; 200 `{signIn:'on', signedIn:true, memberId, name}` signed in. `note` is `signed-out` or `failed` and stops the page bouncing straight back to the provider.
- **FR-015**: A sign-in MUST last 12 hours for opening a connection, and an open page MUST NOT be cut by that. Sign-out MUST close that sign-in's sockets with 4401 and make its cookie unusable until the server restarts.
- **FR-016**: A page signed in for more than 1 day MUST be closed with 4401 at the first sweep (once a minute) when its person is in no call; a person in a call MUST NOT be cut; pictures and `/api` MUST stop honouring a sign-in older than 1 day. No timer with sign-in off.

**Page (part 2)**
- **FR-017**: The page MUST ask `GET /api/me` before showing the join card; off, the start MUST be unchanged.
- **FR-018**: Signed out without a note, the page MUST go to `/auth/start`; with a note it MUST show a card with a **Sign in with Shyft** button (keyboard reachable, focus on it), with the texts "You signed out." and "Signing in didn't work. Try again.".
- **FR-019**: The join card MUST default the name to this device's saved name, else the account name, and the page MUST use the account id without overwriting a stored development id.
- **FR-020**: A **Sign out** button MUST show only with sign-in on, in the bar's own-name menu.
- **FR-021**: With sign-in on, a close with 4401 or a failed reconnect MUST ask `/api/me`, stop retrying when signed out, and a refused picture or API call while connected MUST show "Sign in again to keep everything working" without cutting the call. With sign-in off the reconnect behaviour MUST be unchanged.

### Key Entities

- **Sign-in session**: the signed cookie: account id, name, sign-in id (`sid`), sign-in time and 12-hour end. Never stored on the server except the in-memory list of signed-out `sid`s and the open sockets per `sid`.
- **Identity**: what the server derives from the cookie for a request: member id, name, `sid`, times.
- **Flow state**: the state, nonce and PKCE verifier of one sign-in attempt, in a short-lived cookie.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: With sign-in on and no cookie, 0 of the routes `/ws`, `/api/*`, `/sprites/*`, `/objects/*` answer anything but 401, tested by a route walk with odd spellings.
- **SC-002**: A join carrying another member's id changes nothing: the welcome and every other page show the cookie's id.
- **SC-003**: With sign-in off, every earlier test file passes unedited and the welcome, person fields, saved files and unknown-path answers match today's.
- **SC-004**: No frame to another page, and no log line, contains an email, a token, a cookie value or (with `LOG_NAMES` off) an account name.
- **SC-005**: A sign-in older than a day never cuts a call and ends within one sweep after the call ends.
- **SC-006**: The presence tick is unchanged: there is no sign-in code in the tick or the message path except the join.
- **SC-007**: The docker image loads the sign-in library and answers `/api/me` 401 with sign-in on (`npm run docker:smoke`).

## Assumptions

- **Gather parity (Principle I)**: Gather asks for an account to enter a space and fills the display name from it (inferred, not captured). Differences on purpose: no guests while sign-in is on, and admin stays the admin key rather than per-person roles. No Gather asset is used.
- Anyone with a Shyft account may sign in; if outsiders ever get accounts at the provider, a policy there fixes it with no code.
- The provider's subject mode is set to the user's UUID and it puts the claims in the id_token (the README says how).
- The shown name is kept on the device as today; the account name is only the default on a new device.
- Sign-out leaves the office only; it does not end the company account's session (that would also sign the person out of the company's other apps).
- A close with the connection's own sign-in ending uses code 4401.
- **Out of scope** (separate follow-ups): hiding other members' ids from pages (they are an account id, not a secret, and a copied id is useless while sign-in is on; changing the messages would break "off is today"); admins from a Shyft group or per-person roles; signing out of the provider itself; a server-side session store or earlier revocation across restarts; refresh tokens; the company portal as a second identity source (the seam allows it); a hard limit during calls (asked: two pages left side by side count as a call; a suggested limit of 7 days awaits an answer); safety headers, socket limits and the admin key in the address fragment (day-one hardening).
