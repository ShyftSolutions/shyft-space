---
description: "Tasks for The office screen (018)"
---

# Tasks: The office screen

**Input**: Design documents from `specs/018-office-screen/`

**Prerequisites**: plan.md, spec.md, quickstart.md

**Tests**: included. Constitution V asks for unit tests of deterministic logic and a runnable scenario per story.

## Format: `[ID] [P?] [Story]` Description

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1-US6 from spec.md

## Phase 1: Foundational

- [x] T001 [US4] Inter in `src/fonts/` with its licence; no request to another site (`tests/unit/no-outside-urls.test.ts`)
- [x] T002 [P] [US4] `.woff2` content type in `server/app.ts` (`tests/unit/static-mime.test.ts`)
- [x] T003 [US4] Colour tokens in `src/style.css` with checked pairs (`tests/unit/contrast.test.ts`, `tests/unit/hud-css.test.ts`)
- [x] T004 Layout rules in `src/hudLayout.ts` and one measuring pass in `src/hudZones.ts` (`tests/unit/hud-layout.test.ts`, `hud-zones.test.ts`, `perf-gate.test.ts`)

## Phase 2: User Stories 1 and 2 (Priority: P1) MVP

- [x] T005 [US1] `barButtons()` in `src/hudSlots.ts` and the bar in `index.html` (`tests/unit/hud-slots.test.ts`, `hud-bar.test.ts`)
- [x] T006 [US1] Keys on a focused control in `src/hudKeys.ts`; Tab moves focus, V switches the view (`tests/unit/hud-keys.test.ts`)
- [x] T007 [US1] Share in the bar with the reason when it is grey, `src/callPanel.ts`, `src/hudText.ts` (`tests/unit/share-unavailable.test.ts`)
- [x] T008 [US2] View switch and small map in fixed places; one side panel at a time in `src/hudPanels.ts` (`tests/unit/hud-panels.test.ts`)

## Phase 3: User Stories 3 and 4 (Priority: P2)

- [x] T009 [US3] Place chip and people list in `src/office-ui.ts`, `src/main.ts` (`tests/unit/place-chip.test.ts`)
- [x] T010 [P] [US4] Name tags on the map in the new colours, `src/render2d.ts` (`tests/unit/name-tag.test.ts`)

## Phase 4: User Stories 5 and 6 (Priority: P3)

- [x] T011 [US5] Closed chat with an unread count, the Keys card and the hint line (`tests/unit/chat-ui.test.ts`, `keys-card.test.ts`)
- [x] T012 [US6] Slim match bar and match pieces in `src/arena/` (`tests/unit/arena-score-line.test.ts`, `hud-arena-centre.test.ts`)
- [x] T013 [US6] Pointing board between the chip and the hint line, `src/pointing/layout.ts` (`tests/unit/pointing-board-layout.test.ts`)

## Phase 5: Polish and checks

- [x] T014 The layout sweep in `tools/e2e/` follows the new pieces (`tests/unit/ui-sweep-rules.test.ts`, `ui-sweep-states.test.ts`)
- [x] T015 README: the screen, its controls and keys
- [x] T016 Typecheck, the full test suite and the production build
- [x] T017 Layout sweep in a browser: every place and panel at six window sizes, and the character screen at 390x844. No new overlap, covered control or piece off the page; one note, the *Customize desk* button is under 24 px tall, as it was before
- [x] T018 Frame time against the previous version, at three spots in both views and in a private room: 60 frames a second everywhere, 95 of 100 frames within 16.8 ms. Measured together with the first-person light and shadows merged at the same time, the page's own work per frame in first person went from 2.6 to 2.9 ms and from 2.0 to 2.4 ms at two spots (the second is 0.1 ms over the limit set for this check) and stayed the same at the third; the map view did not change

## Not checked

- Firefox and Safari: the browser checks ran in Chromium only.
- Real cameras and real networks: the checks used the browser's test camera on one machine.

## Dependencies

Phase 1 comes before everything else. T005 comes before T006-T008 and T012. The two P3 stories do not depend on each other.
