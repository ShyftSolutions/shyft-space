---
description: "Tasks for Quake, play alone from the office (020)"
---

# Tasks: Quake, play alone from the office

**Input**: Design documents from `specs/020-quake/`

**Prerequisites**: plan.md, spec.md, quickstart.md, data-model.md, contracts/frame-messages.md

**Tests**: included. Constitution V asks for unit tests of deterministic logic and a runnable scenario per story.

## Format: `[ID] [P?] [Story]` Description

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1-US5 from spec.md

## Phase 1: Foundational (US5, setup and serving)

- [x] T001 [US5] `npm run quake:setup`: pinned releases, sha256 of every download and extracted file, only named zip entries, gzip copies, licence texts, manifest last, renamed into place (`tools/quake-setup.ts`, `tools/quake-zip.ts`, `tests/unit/quake-setup.test.ts`: a made-up zip, no network)
- [x] T002 [P] [US5] `--build-arg WITH_QUAKE=1` in the image, `/quake` empty by default; `.gitignore`, `.dockerignore`, `tools/docker-smoke.ts` lines
- [x] T003 [US4] The manifest, the index, the engine paths and the save rules as pure code in `shared/quake.ts` (`tests/unit/quake-index.test.ts`)
- [x] T004 [US4] `server/quake.ts`: `/quake/*` by manifest names only, fixed types, gzip, caching, `sandbox` on every answer but `index.json`, the game's page with its script inline named by hash; `QUAKE_DIR` in `server/config.ts`; the office's headers unchanged (`tests/integration/quake-serve.test.ts`, `tests/unit/config.test.ts`, `tests/unit/quake-play-page.test.ts`)
- [x] T005 [US4] The game's page `server/quake-frame/play.html` and `play.js`: one start message, shims for storage and WebRTC, the private line, Ctrl+Backspace (`tests/unit/quake-play.test.ts`, run in `node:vm`)

## Phase 2: User Stories 1 and 2 (Priority: P1) MVP

- [x] T006 [US1] The frame's messages read only from our own frame (`src/quake/messages.ts`, `tests/unit/quake-messages.test.ts`) and the gate (`src/quake/gate.ts`, `tests/unit/quake-gate.test.ts`)
- [x] T007 [US1] The game download with progress, abort, Cache Storage by version and the engine paths (`src/quake/files.ts`, `tests/unit/quake-files.test.ts`)
- [x] T008 [US1] The Quake section in the Arena panel (`src/arena/panel-plan.ts`, `src/arena/panel.ts`, `tests/unit/arena-panel.test.ts`)
- [x] T009 [US2] The layer and its strip: Back to office, microphone, camera, Download saves, Load saves, Credits; focus; errors with Try again and Reset game settings (`src/quake/view.ts`, `src/quake/keys.ts`, `src/style.css`, `index.html`)
- [x] T010 [US2] The office's keys and drawing stop while open, the call goes on, a match closes the game (`src/main.ts`, `src/status.ts`, `tests/unit/hud-keys.test.ts`)

## Phase 3: User Story 3 (Priority: P2)

- [x] T011 [US3] Saves in IndexedDB with limits, a write queue that says when a save is not kept, the saves file and its all-or-nothing load (`src/quake/saves.ts`, `tests/unit/quake-saves.test.ts`)

## Phase 4: Polish and checks

- [x] T012 README: a Quake section, the `QUAKE_DIR` row, the image argument and the controls row
- [x] T013 Typecheck, the full suite (284 files, 4319 tests), the production build, and 25 bots in 5 groups (slowest link recompute 3.24 ms, budget 20), at the merged tree
- [x] T014 Image built with and without `WITH_QUAKE=1`, before the last merge of main
- [x] T015 Browser runs in Chromium (before the last merge of main): start, play, walk, turn with a real mouse on a virtual screen, save and load, saves file down and up, settings kept, quit three ways, Back, Ctrl+Backspace, call goes on both ways, others see you in place, resize, files downloaded once, Try again, landing in a match closes it, works with the Arena off, an outside page shut out (11 of 11) with the saves untouched
- [x] T016 Diff reviewed five times (ship to the try; nothing open on the frame); the merge of main into the branch was not reviewed (no conflicts)
- [x] T017 Tried by the users, who approved part 1 as tried

## Not checked (left open on purpose)

- [ ] T018 Firefox, Safari and a Mac (including the Ctrl+Delete back key)
- [ ] T019 Speed of the game on real hardware, and sound by ear
- [ ] T020 A gamepad
- [ ] T021 The office inside a company portal's own frame (only the cookie rule was tested, with a test page); the cache and database names and the `/quake/` addresses need the portal sign-in branch's helpers when the two meet
- [ ] T022 Loading a save through the game's own menu, then a mouse click (read in the engine's source, not run)
- [ ] T023 `npm run docker:smoke` with its Quake lines
- [x] T024 A short browser run in Chromium on the merged tree: start a level, walk, save, quit in the game, open again and load the save (same place), Back, with sound and picture arriving on both sides of a call all the way through; the longer runs (T015) were not repeated
- [ ] T025 The three small choices (Ctrl+Backspace as the back key, no admin off switch, office sounds stay on) confirmed or changed by the users
- [ ] T026 A lawyer's view on the licences before the office is public

## Dependencies

T003 comes before T004 and T006-T011 (shared rules). T004 and T005 come before the browser runs. T006-T008 come before T009; T009 before T010. Part 2 (playing together) is separate work and not in this folder.
