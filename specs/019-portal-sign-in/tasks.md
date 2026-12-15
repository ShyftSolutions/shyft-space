---
description: "Tasks for Signing in through a company portal (019)"
---

# Tasks: Signing in through a company portal

**Input**: Design documents from `specs/019-portal-sign-in/`

**Prerequisites**: plan.md, spec.md, contracts/http-and-close-codes.md, quickstart.md

**Tests**: included. Constitution V requires unit tests for deterministic logic and Constitution III requires tests of server refusals and of what a page receives. The quickstart gives a runnable scenario for each story.

**Delivery**: one branch and one draft pull request on top of the sign-in pull request. Each task names its area: **[server]**, **[page]**, **[tools]**, **[docs]**. Done means built and checked by the tests named; anything that needs a browser, the image or a person is left open.

## Format: `[ID] [P?] [Story]` Description

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1-US8 from spec.md

## Notes for every task

- **Nothing logs** a token, name, email, group or id; a refused token is one reason word, at most once a minute.
- **Off is today**: no message, saved file or earlier test changes; `server/portal.ts` and `jose` are loaded only with `SIGN_IN=portal`.
- Full checks at the end of a phase: `npm run typecheck`, `npm test`, `npm run build`.

---

## Phase 1: Setup

- [x] T001 [P] [tools] `tools/fake-portal.ts` and `tests/integration/fake-portal.test.ts`: the pretend portal (sign-in pages, key set, passing requests and sockets on with the prefix kept or taken off, `Host` rewritten, no cookie or visitor address, every token fault, end session, role change, disable, restart, app gone, key set down, three answers for an expired session); `npm run fake-portal`, `127.0.0.1` only, signs with `node:crypto`.
- [x] T002 [P] [server] `package.json` and the lockfile: `jose` 6.3.1 pinned exactly as a direct dependency; `fake-portal` script.

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: the settings, the one rule that changed for both ways, and the pure rules every story builds on.

- [x] T003 [US4] [server] `tests/unit/portal-config.test.ts`, `tests/unit/config.test.ts` (the one edit the rule needs): each missing or bad setting is one line naming it and never its value; sign-in settings without `SIGN_IN` refuse naming both ways out; `SIGN_IN=off` written out starts; the settings of both ways at once refuse; `PORTAL_ADMIN_ROLE=member` refuses.
- [x] T004 [US4] [server] `server/sign-in.ts`, `server/config.ts`, `server/log-format.ts`: the settings of both ways as one union, the refusals, `sign-in portal` in the start line.
- [x] T005 [P] [US3] [server] `tests/unit/portal-claims.test.ts`, `server/sign-in.ts`, `server/clean-name.ts`: who a token is about (`user_id` lower-cased, name cleaned, no name or an address gives "Shyft colleague", times in seconds, admin by role); `sub`, email, groups and ids never get past it.
- [x] T006 [P] [US5] [server] `tests/unit/page.test.ts`, `server/page.ts`, `index.html`, `vite.config.ts`: take the prefix off once on a whole segment; write the prefix and the `<meta name="office">` tag into the page; the Vite build uses relative addresses.

**Checkpoint**: with sign-in off the earlier sign-in-off, sign-in-flow, socket-limits and net tests pass unedited.

---

## Phase 3: User Story 4 - Off is exactly today (Priority: P1)

**Goal**: nothing changes for anyone who does not set it.

**Independent Test**: quickstart US4.

- [x] T007 [US4] [server] With sign-in off or `oidc`, `jose` is never loaded (a throwing loader proves it); the earlier tests are unedited.
- [x] T008 [US4] [tools] `tools/docker-smoke.ts`: two more steps (a portal-mode start answers `/health` 200 and `/` 401; a sign-in setting without `SIGN_IN` refuses).
- [x] T009 [US4] [tools] Run `npm run docker:smoke`: passes, with the portal-mode start and the refused half-set start.

---

## Phase 4: User Stories 1, 2 and 3 - The token and who you are (Priority: P1) MVP

**Goal**: a good token is the only way in, and it says who you are and nothing else.

**Independent Test**: quickstart US1, US2, US3.

- [x] T010 [US2] [server] `server/portal.ts`: the check (algorithms, issuer, audience, times, key set kept an hour, 30 s between fetches for an unknown key, 5 s of 503 after a failed fetch), one check per request, the result kept for the lookups; `server/oidc.ts` types only.
- [x] T011 [US1] [server] `server/app.ts`, `server/api.ts`: the check before every route and upgrade, the 401 and 503 answers, the identity at upgrade and join (the page's id and name ignored), `/api/me`, `/.well-known/app-roles`, the portal's origin allowed, no HSTS, `private` caches, `/api` session mismatch 403, `/api/character` for the token's person.
- [x] T012 [US2] [server] `server/app.ts`: a refused upgrade is accepted and closed 4401 with an `error` listener first, no message handler, not counted, cut after 2 s, at most 20, then plain 401.
- [x] T013 [P] [US2] [server] `tests/integration/portal-sign-in.test.ts`, `portal-helpers.ts`: every token fault through the pretend portal and straight at the office; key rotation; the key set down and back; a token replayed after 60 s refused while its open socket lives on; both prefix ways.
- [x] T014 [P] [US3] [server] `tests/integration/portal-privacy.test.ts`: another member's id and a name in a join are ignored; the account's address, groups and token ids are in no frame, answer or log line.
- [x] T015 [US2] [server] A refused socket that sends a join, a 70 KB frame and broken bytes causes nothing (frames written together with the upgrade, so the test sees what the office does with them); the test fails when the `error` listener is removed.
- [x] T016 [US3] [server] An email address is never shown as a name, also one that is not the token's own.
- [ ] T017 [server] A `session_exp` that looks like milliseconds (far larger than any date in seconds) is read as no end known, in one line. Left: it is seen in review, and only a real token shows which unit the portal uses.
- [ ] T018 [server] The test that starts the office and the pretend portal together leaves the pretend portal open when the start fails; close it in that case.

---

## Phase 5: User Story 5 - The page under the portal's address (Priority: P1)

**Goal**: one build serves at the root and under `/apps/<name>/`.

**Independent Test**: quickstart US5.

- [x] T019 [US5] [page] `src/base.ts` and every address through `at()`: `src/net.ts`, `src/join.ts`, `src/world-client.ts`, `src/studio/helper-ui.ts`, `src/art.ts`, `src/custom-objects.ts`; picture addresses from the server go through it where `img.src` is set (`tests/unit/base.test.ts`, `tests/unit/addresses-scan.test.ts`, which fails on any new bare address).
- [x] T020 [US5] [page] `src/storage.ts`, `src/admin-key.ts`, `src/jam/mixer.ts`: every stored name carries the prefix; the scan fails on a new direct `localStorage` or `sessionStorage` use.
- [x] T021 [US5] [page] Browser run through the pretend portal with the prefix kept and taken off: both people join, walk and call; one sprite sheet and one uploaded object load and `/pretend/outside` stays empty.

---

## Phase 6: User Story 6 - My sign-in ends (Priority: P2)

**Goal**: one card, nothing retried, a notice before the end.

**Independent Test**: quickstart US6.

- [x] T022 [P] [US6] [page] `src/portal-session.ts` and `tests/unit/portal-session.test.ts`: reading the `/api/me` answer, what to do after a close, one reconnect a minute at most, the end kept as a local time looked at every 30 s and on waking, the notice's words.
- [x] T023 [US6] [page] `src/portal-client.ts`, `src/net.ts` (one optional hook; unset is today's behaviour), `src/main.ts`, `src/join.ts`, `tests/unit/portal-client.test.ts`, `tests/unit/net-close-hook.test.ts`, `tests/unit/net.test.ts` (unedited): the page asks first, signed in only for `how:'portal'`, no request to `/api/me` when the tag is empty.
- [x] T024 [US6] [page] `src/signed-out.ts`, `src/style.css`, `tests/unit/signed-out.test.ts`: the card (`role="alertdialog"`, focus on the button, keys kept from the office behind it, the pointer released), devices off first.
- [x] T025 [US6] [page] Browser run: the card and the notice in both views; after the card the camera and microphone tracks are ended and nothing connects for 30 seconds; 4403 gives its card; 1011 and 1012 reconnect by themselves. Two things it showed are fixed: "Reconnecting…" stayed behind the card, and the join card had a name field until the portal had answered (Enter then loaded the page again; that guard is proved by its unit test only).

---

## Phase 7: User Stories 7 and 8 - Limits, admin, the load check (Priority: P2, P3)

- [x] T026 [US7] [server] Limits per person; `PORTAL_ADMIN_ROLE` (tested with 101 people, 2 per person, and the role set and unset).
- [x] T027 [P] [US8] [tools] `tools/bots.ts`, `tools/bots-options.ts`, `tests/unit/bots-options.test.ts`, `tests/integration/bots-portal.test.ts`: `--url` with the credential from the environment only, never printed; `--pets` and `--door` refuse.
- [x] T028 [US8] [tools] `npm run bots -- --count 25 --groups 5x5` passes directly and through the pretend portal with a personal token; the slowest link recompute on the way was 4.51 ms (budget 20).

---

## Phase 8: Polish and delivery

- [x] T029 [docs] `README.md`: Signing in (the rules for both ways), Behind a company portal (setting it up, what needs the token, who you are, when the sign-in ends, admin, limits, the shared web address, the item helper, trying it, the load check) and the Settings rows.
- [x] T030 `npm run typecheck`, `npm test` (294 files, 4307 tests) and `npm run build` clean on the head before the last two fixes. The checker's verdicts were compared with the company's own on 51 token forms in a scratch folder: 48 agree, the 3 others are this feature's three stricter rules; PS256 and EdDSA tokens are refused.
- [x] T031 A review of the whole diff against this plan: two small fixes (a test that could not fail; an address shown as a name) with their own tests.
- [x] T032 `npm run typecheck`, `npm test` (294 files, 4311 tests) and `npm run build` once more on the last code commit.
- [ ] T033 The users try it on a try port with the pretend portal (the card, the notice, the join card, both views) and say yes.
- [ ] T035 `npm run dev` on this branch still serves the page (the build's relative addresses must not change it), and a screen share ends with the card, and pressing "Enter office" while the portal is slow to answer does not load the page again.
- [ ] T034 Against a real portal: the exact form of `user_id`; the unit of `session_exp`; whether the prefix is kept or taken off; the `Origin` on upgrades; a key used within 30 seconds of publishing; what an expired session answers to `fetch`; 3 MB uploads; 25 to 50 walkers; 30 minutes in a background tab; real groups and roles; the camera permission under the portal's address.

---

## Dependencies & Execution Order

- Phase 1 and the pure rules of Phase 2 have no dependency on each other. T010 needs T004 and T005; T011 and T012 need T010; the page (Phases 5 and 6) needs T006 and T011 for the tag and `/api/me`.
- T033 needs the build and the pretend portal; T034 after the draft is accepted.
- The pull request stays a draft until T033 and T035 are done.
