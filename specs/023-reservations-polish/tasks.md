---
description: "Tasks for Reservation board, easier to see (023)"
---

# Tasks: Reservation board, easier to see

**Input**: Design documents from `specs/023-reservations-polish/`

**Prerequisites**: plan.md, spec.md, quickstart.md

**Tests**: included (Constitution V).

## Format: `[ID] [P?] [Story]` Description

- **[P]**: can run in parallel
- **[Story]**: US1-US3 from spec.md

## Phase 1: User Story 1 (Priority: P1)

- [x] T001 [US1] The space between the name and "until" on the cards (`src/style.css`, `tests/unit/reservations.test.ts`)
- [x] T002 [US1] One solid box per booking, mine and others' colours, sticky name and hours, shade on finished ones (`src/reservations/panel.ts`, `src/style.css`, tests)
- [x] T003 [US1] Touching bookings of one person show as one box; the cancel dialog says what stays (`src/reservations/panel.ts`, tests)
- [x] T004 [US1] Flatter boxes, 66 px hour columns and 78 px day columns (`src/style.css`, `src/reservations/panel.ts`, tests)

## Phase 2: User Story 2 (Priority: P2)

- [x] T005 [US2] The dashed "+" with the time on a free hour; the time on 1-hour bookings (`src/reservations/time.ts`, `src/reservations/panel.ts`, `src/style.css`, tests)
- [x] T006 [US2] Hour lines and outline in the pointed-at box, the lit part that a click cancels, the focus ring for the keyboard only (`src/reservations/panel.ts`, `src/style.css`, tests)

## Phase 3: User Story 3 (Priority: P3)

- [x] T007 [US3] No third "Today", a place for the pill dot, quieter past hours, clearer row lines (`src/reservations/panel.ts`, `src/style.css`, tests)

## Phase 4: Checks

- [x] T008 Typecheck, full suite (5727 tests) and build pass
- [x] T009 Browser runs in Chromium, page and office, with a second person
- [x] T010 Tried by the user and accepted

## Not checked (left open on purpose)

- [ ] T011 Firefox and Safari
- [ ] T012 A half-hour time zone, in a browser
- [ ] T013 "11–12 PM" / "11–12 AM" for the hours before noon and midnight: keep, or show the start only

## Dependencies

T002 comes before T003-T006.
