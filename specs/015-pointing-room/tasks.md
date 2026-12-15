---
description: "Tasks for Pointing Room (015)"
---

# Tasks: Pointing Room

**Input**: Design documents from `specs/015-pointing-room/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/protocol.md, contracts/ui-behavior.md, quickstart.md

**Tests**: included. Constitution V requires unit tests for deterministic logic and Constitution III requires tests of server refusals and of what each private context receives. The quickstart gives a runnable scenario for each story.

**Delivery**: the work shipped in three parts on separate branches (the shared rules, the server, the board), then a second round on the board and two follow-ups. The phases below follow the stories; each task names the part it landed in: **[rules]**, **[server]**, **[board]**.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1-US7 from spec.md

## Notes for every task

- **Constants** (data-model.md): tickets 500, import part 100 rows and 1 MB, comment 5000, `AWAY_TURN_MS` 10 s, `HOST_AWAY_MS` 2 min, `JOIN_DWELL_MS` 3 s, `IDLE_END_MS` 15 min, `RETENTION_MS` 12 h. Define them once in `shared/pointing.ts`.
- **Pure rules**: nothing in `shared/pointing*.ts` reads the clock or mints a uuid; the server passes `now` and ids.
- **No member id in any message.** People are `pid`s. A privacy test scans every frame.
- Run `npm run typecheck`, `npm test` and `npm run build` at the end of each phase.

---

## Phase 1: Setup

- [X] T001 [P] Create the shared test helpers for the server tests: `tests/integration/pointing-helpers.ts` (a server on a temporary data folder, a clock the test drives, clients with their own member ids, `log()` of every frame).
- [X] T002 [P] Create `tests/unit/pointing-board-fixture.ts`: a small session and view builder for the browser's helper tests.

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: the model, the rules, the saved files, the engine, the protocol and the HTTP route. Every story builds on these.

### Tests first

- [X] T003 [P] [rules] In `tests/unit/pointing-scales.test.ts` and `pointing-csv.test.ts`: scale values by position (Fibonacci keeps growing past 89), the RFC 4180 reader (quotes, doubled quotes, embedded commas and line breaks, BOM, CRLF, duplicate headers), Jira and Linear detection and mapping, missing keys, rows without a title, and the writer's formula guard.
- [X] T004 [P] [rules] In `tests/unit/pointing-checkop.test.ts`, `pointing-rules.test.ts` and `pointing-reducer.test.ts`: `checkOp` drops or cleans every field of every op; turns, skips, open floor, stack top, drop between columns, empty column removal, host powers and each refusal.
- [X] T005 [P] [server] In `tests/integration/ws-pointing-privacy.test.ts`: three contexts (inside, outside, inside another private room); an outsider receives no pointing frame; no frame to anyone holds a member id; reports go only to people who may open them.

### Implementation

- [X] T006 [rules] `shared/pointing.ts`: model, limits, timings, scales, tags, Jira link, ops and `checkOp`, rotation, host powers, `applyOp`, presence, host passing and return, idle end, retention, refusal texts.
- [X] T007 [P] [rules] `shared/pointing-csv.ts`, `shared/pointing-samples.ts`: reader, writer, mappings, row clamp, 30 sample tickets.
- [X] T008 [rules] `shared/pointing-view.ts`: viewer-safe view, `diffView`, `applyPatch`, view-side rules (so the browser needs no copy of a rule); `shared/pointing-report.ts`: report, totals, CSV, file name, who may open.
- [X] T009 [server] `shared/protocol.ts`: the `pointing` client message and the server messages; `ws-robustness.test.ts` kept in step with the new tables.
- [X] T010 [server] `server/pointing-store.ts`: one file per session, write-then-rename, debounce and close, newer-version and unreadable files, retention, guests re-keyed on load.
- [X] T011 [server] `server/pointing.ts`: the engine (who is inside, ops, snapshot and patches, details, comments, reports, timers); `server/app.ts`: `syncPointing` on move, teleport, publish and match changes; flood and per-minute limits; `sync` and `report` share one limit.
- [X] T012 [server] `server/api.ts`: `POST /api/pointing/import` with the part limits and the rate limit.
- [X] T013 [P] [server] `tests/integration/ws-pointing.test.ts`, `pointing-restart.test.ts`, `pointing-import.test.ts`, `pointing-publish.test.ts`: the full flow, every host-only request refused for a non-host, limits, restart (live session and report survive, 12 h retention, idle end), publish and untick.
- [X] T014 [P] [server] `tools/bots.ts`: `--door <room>` builds a Pointing Room on a throwaway server, imports 500 tickets and walks bots through the door; reports the pointing tick.

**Checkpoint**: both parts merged; nothing visible yet.

---

## Phase 3: User Story 7 - Builders mark a room (Priority: P3)

**Goal**: rooms can be switched on, and marked in both views.

**Independent Test**: quickstart US7.

- [X] T015 [P] [US7] [server] `Room.pointing` in `shared/layout.ts`, `layout-merge.ts`, `map.ts`, `world.ts`; the `jam-and-pointing` problem in `shared/layout-check.ts`; tests in `tests/unit/layout-pointing.test.ts`.
- [X] T016 [P] [US7] [board] Builder checkbox and room patch in `src/builder/panel.ts`, `tools.ts`, `builder.ts` (greyed while Jam Room is ticked); diamond and tint in `src/render2d.ts` and `src/render3d.ts`; tests in `tests/unit/builder-tools.test.ts`.
- [X] T017 [US7] [board] Meeting Room B ticked in `shared/default-layout.ts` (a new office only), test in `tests/unit/default-layout.test.ts`.
- [X] T018 [US7] [server] Unticking or deleting a room ends its session and keeps the report; a never-started session is dropped.

---

## Phase 4: User Story 1 - Size a backlog together (Priority: P1) MVP

**Goal**: walk in, start, import or add tickets, take turns dragging.

**Independent Test**: quickstart US1.

- [X] T019 [P] [US1] [board] `tests/unit/pointing-model.test.ts`, `pointing-client.test.ts`, `pointing-drop.test.ts`, `pointing-drag.test.ts`, `pointing-columns.test.ts`, `pointing-keys.test.ts`, `pointing-guest.test.ts`: the browser's state by sequence number, drop spots, key policy, guest rule, banners and buttons.
- [X] T020 [US1] [board] The shell in `src/main.ts` and `index.html`: the cue and **P**, the board over either view, walking and typing stopped, the page behind it inert, screen share folded to one line, panels above the board, **Esc** order.
- [X] T021 [P] [US1] [board] `src/pointing/board.ts`, `model.ts`, `participants.ts`: header, status line, banners, the host's buttons with two-click End and Discard, the people list.
- [X] T022 [P] [US1] [board] `src/pointing/columns.ts`, `queue.ts`, `drag.ts`, `drop.ts`, `task-card.ts`: columns and gaps, the queue panel, cards, dragging with Pointer Events, back to the queue, scroll only over the columns.
- [X] T023 [US1] [board] `src/pointing/import.ts`, `import-parts.ts`: file or drop, preview with checkboxes, parts of at most 100 rows and 1 MB, stop on close, a drop by someone who cannot import still explains why.
- [X] T024 [US1] [board] Guest sees no **New session**; the client treats a non-uuid id as a guest as the server does.
- [X] T025 [US1] [board] Keyboard behaviour: **Tab** stays in the board and the dialogs; the Build button is inert under the board; only what the board overlaps is inert.
- [X] T026 [US1] [board] README: running a sizing session; the Pointing Room line next to the Jam Room one.

---

## Phase 5: User Story 2 - End and read the results (Priority: P1)

**Goal**: End turns the board into results with fixing, export and copy.

**Independent Test**: quickstart US2.

- [X] T027 [P] [US2] [board] `tests/unit/pointing-report.test.ts`, `pointing-results.test.ts`, `pointing-ended.test.ts`: totals, columns, leftovers, duration from Start, plain-text copy, `mayEdit` per reader, the plan of the results view, "Session ended" said once.
- [X] T028 [US2] [rules] Report people and tickets placed, duration from Start, `reportText`; report-only ops `scale` and `columnPoints` (host or original host, within 12 h); `mayEdit` on the report message.
- [X] T029 [US2] [board] `src/pointing/results.ts`, `ended.ts`: results in place of the columns, host fields for the scale and each column's points, **Export CSV** and **Copy** and **New session** right under the totals, a comment typed at End stays with "Not sent: the session ended".
- [X] T030 [US2] [board] An older report never covers a new session: a report replaces only a report of the same id.

---

## Phase 6: User Story 3 - Tag and comment (Priority: P2)

**Independent Test**: quickstart US3.

- [X] T031 [P] [US3] [board] `tests/unit/pointing-task-modal.test.ts`, `pointing-task-card.test.ts`.
- [X] T032 [US3] [board] `src/pointing/task-modal.ts`, `tags.ts`: details with description, tag picker, new tag with a colour, comments, **Move to**, delete; **Tab** trapped in the dialog and **Esc** closes it.
- [X] T033 [US3] [server] Comment caps (per ticket and per session), built-in tags protected, unknown tag refused.

---

## Phase 7: User Story 4 - The host keeps things moving (Priority: P2)

**Independent Test**: quickstart US4.

- [X] T034 [P] [US4] [rules] `tests/unit/pointing-presence.test.ts`, `pointing-engine.test.ts`: the turn passes after 10 s away; hosting passes after 2 min and returns on coming back unless handed over on purpose; a passer-by joins after 3 s.
- [X] T035 [US4] [server] A host can discard a session that never started (op `discard`, host or office admin); `tests/integration/ws-pointing.test.ts` covers the refusals for others.
- [X] T036 [US4] [board] Host-only buttons follow the patches ("host (away)", "standing in"); a discarded session shows the plain-words line.

---

## Phase 8: User Story 5 - Turn time and the call strip (Priority: P2)

**Independent Test**: quickstart US5.

- [X] T037 [P] [US5] [rules] `tests/unit/pointing-turn-clock.test.ts`, `pointing-turn-time.test.ts`: running segment, wrap-around, open floor, a walk-out stopping the clock, a restart dropping the open segment, an old file loading as 0.
- [X] T038 [US5] [server] One turn clock at the server's commit points (every saved change, End, a room unticked); `turnMs` and `turnSince` in the view only; privacy test extended.
- [X] T039 [US5] [board] `src/pointing/turn-time.ts`, `participants.ts`: a small muted m:ss beside each name, counting up on the holder from the shared start time and the office clock.
- [X] T040 [P] [US5] [board] `src/callStrip.ts`, `src/callPanel.ts`, `src/style.css`, `tests/unit/call-strip.test.ts`, `stage-fold.test.ts`: the compact call row (tiles 112 by 63, under 80 px, hidden when alone), the board 8 px below it, the share chip inside the strip.
- [X] T041 [US5] [board] The results end with a small turn-time list; the CSV and Copy never include it.

---

## Phase 9: User Story 6 - Past sessions and carrying on (Priority: P3)

**Independent Test**: quickstart US6.

- [X] T042 [P] [US6] [board] `tests/unit/pointing-recent.test.ts`, `pointing-client.test.ts`.
- [X] T043 [US6] [rules] `carryLeftovers` and the `new` op's `carry`: the newest ended session of the room, within 12 h, no live session, only its host; new ids; text, Jira address and tags carried; never columns, placement or comments.
- [X] T044 [US6] [board] `src/pointing/recent.ts`: **Recent sessions** in the header, **Open** and **Close**; the board redraws when the list of past sessions arrives so **New session with N tickets left** is right straight after End.
- [X] T045 [US6] [board] Walking back in after End shows the results again: once per visit, only with no live session, cleared by a live session, a Close or a refused report; correct when walking straight from another Pointing Room and after a quick in-and-out.

---

## Phase 10: Polish and cross-cutting

- [X] T046 [P] README: the results, turn time, Recent sessions, the call strip, who can see the results, the saved files under `data/pointing/`, the `--door` option of the load bots.
- [X] T047 [P] Quality sweep of the board's findings: a card dragged back to the queue, panels opened above the board, the board fully opaque, the cue clear of the chat, the render timing kept to the latest entry.
- [X] T048 Gate: `npm run typecheck`, `npm test` (201 files, 1948 tests) and `npm run build` pass; load check with 25 bots and a Pointing Room within the 20 ms budget.
- [X] T049 Browser checks in both views at 1280 by 720 and 1024 by 768 with two and three windows: every quickstart scenario, 60 fps with 500 tickets, no page errors, no member ids in any frame.
- [ ] T050 Hand check: walking straight from one Pointing Room into another, and a quick in-and-out, are covered by unit tests only; walk between two ticked rooms by hand and confirm each shows its own results.
- [ ] T051 Hand check at 1024 by 600 in first person: the cue overlaps the call panel's left edge by about 60 px (nothing is hidden); decide whether to move it.
- [ ] T052 Open follow-up (outside this feature until decided): a control to set the Jira address and show ticket keys as links on cards and in the results. The address is stored, carried into a new session and accepted by the server, but nothing in the browser sets it or draws a link.

---

## Dependencies & execution order

- **Phase 1** then **Phase 2**, which merged first (the rules, then the server).
- **US7** needs the layout field from Phase 2 and gives the room to try everything in.
- **US1** needs the engine; **US2** needs the board and the report; **US3**, **US4** build on US1; **US5** needs the server's turn clock before the board's display; **US6** needs the results.
- **Polish** comes after the stories it checks.

## Parallel examples

- **Phase 2**: T003, T004 and T005 together, then T006 to T008, then T010 and T011.
- **US1**: T019, T021 and T022 touch different files and can run together after T020.
- **US5**: T040 (the call strip) runs beside T037 and T038.

## Implementation strategy

1. **Rules and server first** (Phase 2): nothing visible, fully tested; merged so the board builds on a stable base.
2. **MVP = US7 + US1**: tick a room, walk in, start, take turns. The first try by the team happened here.
3. **+ US2**: results and export.
4. **+ US3 and US4**: discussion and host controls.
5. **+ US5 and US6** (second round, after the first try): turn time, the call strip, results in place, recent sessions, carrying on.
6. **Follow-ups** from the second try: walking back in, carrying tags and the Jira address.
