---
description: "Tasks for Reservation board (021)"
---

# Tasks: Reservation board, book the shared test boxes from the office

**Input**: Design documents from `specs/021-reservations/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/reserve-messages.md, quickstart.md

**Tests**: included. Constitution V asks for unit tests of deterministic logic and a runnable scenario per story.

## Format: `[ID] [P?] [Story]` Description

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1-US6 from spec.md

## Phase 1: Foundational (shared rules and protocol)

- [x] T001 [US1] The booking rules, the validator and the setting reader as pure code (`shared/reservations.ts`, `tests/unit/reservations-rules.test.ts`)
- [x] T002 [US1] The messages: `reserve`, `reserveResult`, `reservation`, `reservationsGone`, `welcome.reservations`; the flood line and the fuzz list know `reserve` (`shared/protocol.ts`, `server/app.ts`, `tests/integration/ws-robustness.test.ts`)
- [x] T003 [P] [US1] `RESERVATION_APPS`: the six by default, `off`, `id:Name` pairs, one line per problem (`server/config.ts`, `server/index.ts`, `tests/unit/config.test.ts`)

## Phase 2: User Stories 1-3 (Priority: P1) MVP, server

- [x] T004 [US1] [US4] The store and the engine: `data/reservations.json` written beside and renamed, ended bookings dropped, damaged file aside, newer or unopenable file read-only, bad entries skipped (`server/reservations.ts`, `tests/unit/reservation-store.test.ts`)
- [x] T005 [US1] [US2] [US3] The handler: the board in every welcome, book and cancel judged, saved and sent in one turn, guests view only, 30 requests a minute per member, the sweep, off (`server/app.ts`, `tests/integration/ws-reservations.test.ts`)
- [x] T006 [US4] Restart tests: future bookings come back, ended ones are gone also from the file, a damaged file is put aside, a newer file stays untouched (`tests/integration/reservations-restart.test.ts`)

## Phase 3: User Stories 1-3 (Priority: P1), page

- [x] T007 [P] [US1] The approved look: the bar button, the board dialog and its styles, the call strip and chat timings (`index.html`, `src/style.css`, `src/hud*.ts`, `src/icons.ts`, `src/chat-fade.ts` and their tests)
- [x] T008 [P] [US6] The viewer's own zone: local days and labels, 23 and 25 slots at a clock change, :30 and :45 zones, a sentence for every refusal, the chip wording ladder (`src/reservations/time.ts`, `tests/unit/reservations-time.test.ts`)
- [x] T009 [US1] [US2] [US3] The client state: the list from the welcome patched by each change, who I book as, every request answered, refused or given up on after 5 s or when the connection drops (`src/reservations/client.ts`, `tests/unit/reservations-client.test.ts`)
- [x] T010 [US1] [US2] The board on the server's list, wired to R, the bar button and Esc; booking and cancelling wait for the answer; live while open (`src/reservations/panel.ts`, `src/main.ts`, `tests/unit/reservations.test.ts`)
- [x] T011 [US1] [US2] Off, guest and read-only: no button, no R and no Keys row when off; view only for a guest (`src/hudSlots.ts`, `src/hudText.ts`, `tests/unit/hud-slots.test.ts`, `tests/unit/keys-card.test.ts`)

## Phase 4: User Stories 5-6 (Priority: P2)

- [x] T012 [US5] An overnight block is one booking, in both days' columns and in Mine (`tests/unit/reservations-rules.test.ts`, `tests/integration/ws-reservations.test.ts` (c))
- [x] T013 [US6] The same booking reads in each viewer's own zone and names it (`tests/unit/reservations-time.test.ts`, quickstart scenario 6)

## Phase 5: Polish and checks

- [x] T014 README: Using the office, the Controls row, the `RESERVATION_APPS` row, `data/reservations.json` (what is kept, a damaged or newer file, clearing it, removing one booking, ownership with sign-in off and on) and where the code lives
- [x] T015 Review fixes: the board runs on the office clock; an unreadable file is left alone; saved ids hold plain characters; focus stays in Mine after a cancel; a busy chip drops the name before a name is cut
- [x] T016 Typecheck, full suite (5606 tests) and build pass
- [x] T017 Browser runs in Chromium, two contexts: scenarios 1-10 of `quickstart.md`, layout at 1280, 1440 and 1920; the two review fixes rechecked
- [x] T018 Diff reviewed (ship); tried by the user, who approved it as tried

## Not checked (left open on purpose)

- [ ] T019 Firefox and Safari, and a phone-sized window
- [ ] T020 A real wait for a booking's hour to end (the browser run moved an entry back two hours in a throwaway file; the kill was real)
- [ ] T021 A cap per person, and an fsync before answering (both raised in review, to decide after the board has been used)
- [ ] T022 The words the user has not seen yet (the refusal sentences for hours, off, limit and no answer; the guest and read-only lines; the chip ladder; ":30" labels) confirmed or changed

## Dependencies

T001 comes before everything else. T002 comes before T005 and T009. T003 and T004 come before T005. T007 and T008 can run beside T004-T006. T009 comes before T010; T010 before T011. T014-T018 come last.
