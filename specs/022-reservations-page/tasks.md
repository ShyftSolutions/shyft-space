---
description: "Tasks for Reservation page (022)"
---

# Tasks: Reservation page, the board on a page of its own

**Input**: Design documents from `specs/022-reservations-page/`

**Prerequisites**: plan.md, spec.md, research.md, contracts/board-messages.md, quickstart.md

**Tests**: included. Constitution V asks for unit tests of deterministic logic and a runnable scenario per story; Principle III asks for a privacy test for every new kind of connection.

## Format: `[ID] [P?] [Story]` Description

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1-US5 from spec.md

## Phase 1: Foundational (protocol and identity)

- [x] T001 [US1] The messages `board` and `boardWelcome`; the flood table and the fuzz list know `board` (`shared/protocol.ts`, `server/app.ts`, `tests/integration/ws-robustness.test.ts`)
- [x] T002 [P] [US4] Who a board page books as: the account, a refusal, the saved id lower-cased or a guest (`server/board.ts`, `tests/unit/board-identity.test.ts`)

## Phase 2: User Stories 2-4 (Priority: P1), server

- [x] T003 [US2] [US3] Tests first: live both ways, the same bookings on a fresh page and office, the privacy allow-list through a whole office scenario, never in People, guests and off, one limit per member (`tests/integration/helpers.ts`, `tests/integration/ws-reservations-page.test.ts`)
- [x] T004 [US2] [US3] Board connections in the server: their own list, the first-message switch, `Booker` and `handleReserve`, `broadcastBoard`, `welcomeBoard`, cleanup on close (`server/app.ts`)
- [x] T005 [US4] Sign-in modes: owner from the portal token and the provider cookie whatever the hello says, nobody cancels for someone else, the same name from page and office, no sign-in refused, sign-out and a day-old sign-in close the page (`tests/integration/portal-reservations-page.test.ts`, `tests/integration/sign-in-reservations-page.test.ts`)
- [x] T006 [US1] The address: `/reservations`, `/reservations/` and `/reservations.html` serve the built page with the office's address and sign-in filled in, no-cache, with the portal prefix kept or taken off; a build without it answers 404 (`server/app.ts`, `tests/integration/static-cache.test.ts`)

## Phase 3: User Stories 1, 4, 5 (Priority: P1-P2), page

- [x] T007 [P] [US4] The member id and saved profile in their own file, so the page loads no art and never makes an id (`src/member.ts`, `src/join.ts`, `tests/unit/member-id.test.ts`)
- [x] T008 [P] [US4] Sign-in pieces take the address of the page that asked and the page's own waiting line; a visit that is not the office leaves the back-to-your-call mark alone (`src/signed-out.ts`, `src/sign-in-client.ts`, `src/portal-client.ts`, `src/oidc-client.ts`, and their tests)
- [x] T009 [P] [US1] [US5] The board as a page: no close button, connecting and turned-off states, a link back to the office, and a small Open as its own page link on the office board (`src/reservations/panel.ts`, `src/style.css`, `tests/unit/reservations.test.ts`)
- [x] T010 [US1] The page: `reservations.html` and its entry; says board instead of join, takes the clock and its member id from the welcome, books through the same judge, shows Connecting, Reconnecting and a guest line, loads none of the office (`reservations.html`, `src/reservations/page.ts`, `tests/unit/reservations-page.test.ts`, `tests/unit/no-outside-urls.test.ts`, `tests/unit/page.test.ts`)

## Phase 4: Build and image

- [x] T011 The build makes `reservations.html` next to `index.html` and the Dockerfile copies it (`vite.config.ts`, `Dockerfile`, `tests/unit/build-inputs.test.ts`)
- [x] T012 The image smoke run checks that `/reservations` answers 200 with the board's own page (`tools/docker-smoke.ts`)

## Phase 5: Polish and checks

- [x] T013 README: the board's own page in Using the office, the reservation page in Deploying, the board connection in How it's put together
- [x] T014 Typecheck, full suite (5683 tests) and build pass
- [x] T015 Browser runs in Chromium, several contexts (page, office, a second office member, a guest, a fake portal): quickstart scenarios 1 to 7 and 9, and the merge condition (bookings and cancels both ways, identical lists after a reload, a restart, nobody in People, only board frames on the page)
- [x] T016 Diff reviewed (ship)

## Not checked (left open on purpose)

- [ ] T017 A built Docker image serving `/reservations` (run `tools/docker-smoke.ts` against it)
- [ ] T018 `/reservations` under `npm run dev`
- [ ] T019 The real company portal: where it lands after its own sign-in, and the signed-out card's button
- [ ] T020 A page shown again after a minute hidden; "Reconnecting…" may flash for a moment (show the line only after about a second)
- [ ] T021 `/Reservations` with a capital R opens the office (match the address without regard to case)
- [ ] T022 The words the user has not seen yet ("Open as its own page", "Open the office", the guest and turned-off lines) confirmed or changed

## Dependencies

T001 comes before T003 and T004. T002 comes before T004. T003 comes before T004 and T005. T007-T009 can run beside T003-T006. T010 needs T007-T009; T011 needs `reservations.html` from T010; T013-T016 come last.
