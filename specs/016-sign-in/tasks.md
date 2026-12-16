---
description: "Tasks for Sign-in (016)"
---

# Tasks: Sign-in

**Input**: Design documents from `specs/016-sign-in/`

**Prerequisites**: plan.md, spec.md, research.md, contracts/http-and-close-codes.md, quickstart.md

**Tests**: included. Constitution V requires unit tests for deterministic logic and Constitution III requires tests of server refusals and of what a page receives. The quickstart gives a runnable scenario for each story.

**Delivery**: two parts. **Part 1 (server)** is built, on its own branch as a draft pull request, and is invisible while `SIGN_IN` is off. **Part 2 (the page)** is not started and will be its own branch and pull request cut from part 1. Each task names its part: **[server]**, **[page]**.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1-US7 from spec.md

## Notes for every task

- **Constants** (`server/sign-in.ts`): session 12 h to open a connection (`SESSION_MS`), cookie kept 24 h (`COOKIE_MAX_AGE_S`), flow 10 min (`FLOW_MS`), longest stay 1 day (`MAX_STAY_MS`), close code 4401 (`SIGNED_OUT_CLOSE`), 120 requests a minute per address on `/auth/start` and `/auth/callback`.
- **Nothing logs** a code, token, cookie value, email, claim or name; logs are by reason, once a minute each.
- **Off is today**: no message, saved file or earlier test changes; `server/oidc.ts` and the library are loaded only with sign-in on.
- Run `npm run typecheck`, `npm test` and `npm run build` at the end of each phase.

---

## Phase 1: Setup

- [X] T001 [server] Add `openid-client` 6.9.1, pinned exactly, under `dependencies` in `package.json` and the lockfile.
- [X] T002 [P] [server] `vite.config.ts`: proxy `/auth` to the server so the on path can be tried under `npm run dev`.
- [X] T003 [P] [server] `tools/fake-oidc.ts` and `tests/integration/fake-oidc.test.ts`: a pretend provider (discovery, keys, authorize, token with PKCE and a one-use code, an id_token with an email on purpose, clock and outage controls); `npm run fake-issuer` binds `127.0.0.1` only and prints the settings and "never use in production".

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: the pure rules, the settings, and the proof that off is today. Every story builds on these.

### Tests first

- [X] T004 [P] [server] `tests/unit/sign-in.test.ts`: seal and open round trip; a tampered payload or MAC, another secret, one purpose opened as the other, an oversize or malformed value; every settings refusal and the off cases; the loopback rule (`localhost`, `127.0.0.1`, `[::1]` accepted; `localhost.`, `localhost.example`, `127.0.0.1.nip.io`, `0.0.0.0` refused); cookie names and attributes for https and http; the open paths; the `/api/me` answers; account names; the one-day rule.
- [X] T005 [P] [server] `tests/unit/sign-in-config.test.ts`: `readConfig` is the same with the setting unset, empty or `off`; each missing or bad setting is one error naming it and never its value; the start line says `sign-in off` or `sign-in on` and shows no secret.
- [X] T006 [server] `tests/integration/sign-in-off.test.ts`, written and green on the unchanged server first: the welcome and person field names, id and name rules, `/api/character` by header, `/auth/*` answered as an unknown path, no cookie needed, the same files in `data/`; later also `/api/me` answering off, the throwing loader never called, the unchanged object picture cache header.

### Implementation

- [X] T007 [server] `server/sign-in.ts`: the pure rules listed in the plan.
- [X] T008 [server] `server/config.ts`, `server/log-format.ts`, `server/index.ts`: the settings read with the others, each bad one named in one line without its value, and `sign-in off|on` in the start line.
- [X] T009 [server] `server/oidc.ts`: the runtime: lazy cached discovery, start, callback, sign-out, the in-memory sign-in registry, the per-address limits, plain pages for a provider that cannot be reached and for a subject that is not a UUID.
- [X] T010 [server] `server/app.ts`, `server/api.ts`, `tests/integration/helpers.ts` (a type only): `ServerOptions.signIn` and its test loader, `/api/me`, the route and the 401 gate, the identity at upgrade and at join, `/api/character` from the sign-in, the sweep, the loader awaited before listening.

**Checkpoint**: with sign-in off the whole earlier suite passes unedited.

---

## Phase 3: User Story 4 - Off is exactly today (Priority: P1)

**Goal**: nothing changes for anyone who does not set it.

**Independent Test**: quickstart US4.

- [X] T011 [US4] [server] `tests/integration/sign-in-off.test.ts` as in T006 (8 cases), and no static import of `./oidc` or the library from `server/app.ts` (only `import type`).
- [X] T012 [US4] [server] `tools/docker-smoke.ts`: the image starts with sign-in off as before and, in one more step, with sign-in on (a loopback provider that is not running): the start line says `sign-in on` and `/api/me` answers 401 signed out, which proves the image loads the library.

---

## Phase 4: User Story 1 - Sign in and land in the office (Priority: P1) MVP

**Goal**: the flow ends in a signed cookie and an identity.

**Independent Test**: quickstart US1.

- [X] T013 [P] [US1] [server] `tests/integration/sign-in-flow.test.ts`: the happy path (the provider address's parameters, S256, scope without email, the cookie attributes, `/api/me` with the lower-cased id and name); a wrong state, a missing or old flow cookie, a replayed code, `access_denied`, a wrong client secret; a non-UUID subject (403 and the log line); a name-less account signs in as "Shyft colleague"; an id_token 20 s ahead accepted and 60 s refused; the provider down at the first start (503) and then up; the 121st request a minute answers 429.
- [X] T014 [US1] [server] A failed exchange or discovery logs the library's code and the provider's plain error word, each only when it is a plain word.
- [ ] T015 [US1] [page] `src/main.ts`, `src/join.ts`: the start asks `/api/me` first; signed out without a note goes to `/auth/start`; the page uses the account id without overwriting a stored development id.

---

## Phase 5: User Story 2 - Without a sign-in, no way in (Priority: P1)

**Independent Test**: quickstart US2.

- [X] T016 [P] [US2] [server] `tests/integration/sign-in-privacy.test.ts`: no, tampered, another-secret, expired and signed-out cookies are refused at the upgrade (401, no connection); a valid cookie with a foreign `Origin` is 403; the route walk (`/api/layout`, `/api/character`, `/api/me`, `/sprites/x.png`, `/objects/x.png` 401; `/health`, `/ready`, `/`, `/assets/app.js` open); an open socket outlives the 12 hours.
- [X] T017 [US2] [server] `/objects/*` pictures answer `private` with sign-in on and stay `public` off; both pinned by tests.

---

## Phase 6: User Story 3 - Nobody can act as me (Priority: P1)

**Independent Test**: quickstart US3.

- [X] T018 [P] [US3] [server] In `sign-in-privacy.test.ts`: a join carrying another member's id gets the cookie's id in the welcome and in the other page's view; a join with no id never gets a guest id; an empty name uses the account name; `/api/character` ignores `X-Shyft-Member`; nothing about the email reaches another page or the log (`LOG_NAMES` off).
- [X] T019 [US3] [server] A socket with no identity while sign-in is on is closed (4401); unreachable behind the upgrade check today, so it has no test of its own.

---

## Phase 7: User Story 5 - Sign out, and the name (Priority: P2)

**Independent Test**: quickstart US5.

- [X] T020 [P] [US5] [server] In `sign-in-flow.test.ts` and `sign-in-privacy.test.ts`: sign-out with a foreign or missing `Origin` is 403, with GET is 405, with its own origin is 303 and clears the cookie; `/api/me` then says `signed-out`; the sign-in's other tabs close with 4401 and other people stay; a copied cookie is dead everywhere (upgrade, pictures, `/api`); `/auth/start` clears the note.
- [ ] T021 [P] [US5] [page] `tests/unit/sign-in-client.test.ts`: the pure decisions (`off`, `join`, `redirect`, `card`) and the retry rule after a close.
- [ ] T022 [US5] [page] `index.html`, `src/style.css`, `src/sign-in.ts`: the signed-out card with one **Sign in with Shyft** button (keyboard reachable, focus on it) and the texts for `signed-out` and `failed`, in the join card's style.
- [ ] T023 [US5] [page] **Sign out** in the bar's own-name menu, shown only with sign-in on: posts to `/auth/sign-out`, then reloads.
- [ ] T024 [US5] [page] `src/join.ts`: the name field defaults to this device's saved name, else the account name.

---

## Phase 8: User Story 6 - One day at most (Priority: P2)

**Independent Test**: quickstart US6.

- [X] T025 [P] [US6] [server] `tests/integration/sign-in-max-stay.test.ts` (clock moved by the test): a person alone past a day is closed 4401 within one sweep; a person in a call stays and is closed within one sweep after the call ends; under a day nothing happens; pictures and `/api` stop honouring a sign-in older than a day; with sign-in off no timer.
- [X] T026 [US6] [server] `server/sign-in.ts` (`MAX_STAY_MS`, `overStay`) and the sweep in `server/app.ts` (a minute, only with sign-in on).

---

## Phase 9: User Story 7 - The page tells me my sign-in ended (Priority: P2)

**Independent Test**: quickstart US7.

- [ ] T027 [US7] [page] `src/net.ts`: with sign-in on, a close with 4401 or a failed reconnect asks `/api/me`, stops retrying when signed out (redirect when there is no note, card when there is one); with sign-in off the retry loop is unchanged.
- [ ] T028 [US7] [page] The places that fetch pictures and `/api`: a 401 `signed-out` while connected shows "Sign in again to keep everything working" with the button and does not cut the call.

---

## Phase 10: Documentation, checks and what is left

- [X] T029 [server] `README.md`: a **Signing in** section (off by default, the five settings, what people see, who you are, how long it lasts, staying in and removing someone, limits, starting fresh, setting up the provider, trying it with the pretend provider), the five Settings rows, a Deploying bullet.
- [X] T030 [server] Full gate on the head of the part-1 branch: `npm run typecheck`, `npm test` (217 files, 2118 tests), `npm run build`, `npm run docker:smoke`; two-window browser check with sign-in off and on (pretend provider), both views, passed.
- [ ] T031 [page] Browser checks for part 2 (two contexts, both views, sign-in on and off), including that the admin key kept in the address survives the sign-in round trip.
- [ ] T032 Hand check once the company's sign-in provider is set up for the office: one real sign-in on a try port with its subject mode, id_token claims and redirect address as the README lists, before sign-in is switched on anywhere.
- [ ] T033 Paul's OK on the constitution scope line (this spec) before part 1 leaves draft.
- [ ] T034 Decide the open question from review: two pages left side by side count as a call and are never asked to sign in again; whether to add a hard limit during calls (7 days suggested).

---

## Dependencies and order

- T001 first; T002 and T003 after it; T004-T006 before T007-T010; T006 must be green before T010 changes `server/app.ts`.
- Part 2 (T015, T021-T024, T027, T028, T031) starts only after part 1 is merged or the branch is cut from its head; T022 and T023 wait on the owner's call about the card's look and where Sign out sits.
- Hidden member ids and group-based admins are separate follow-ups, not tasks here.

Done: 23 of 34 (all of part 1). Open: T015, T021-T024, T027, T028 (part 2), T031-T034 (checks and decisions): 11 tasks.
