# Implementation Plan: Pointing Room

**Branch**: `015-pointing-room` | **Date**: 2026-12-15 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/015-pointing-room/spec.md`

## Summary

Any room a builder ticks becomes a Pointing Room: the people standing in it size tickets together on a board of columns, one person's turn at a time, then read, fix, export and carry on from the results.

- Relative Pointing is rebuilt natively (research R2), with the team's names and identities, a server that checks every request, and no new dependency.
- The rules are pure and shared; the server is a thin engine that sends the board only to people inside the room and saves one file per session; the browser draws the board over either view.
- Built and merged in three parts (the shared rules, the server, the board), with a second round on the board for results in place, turn time and the call strip, and two follow-ups (walking back in, carrying tags and the Jira address).

**Technical approach**:
- **Rules**: `shared/pointing.ts` holds the model, limits, scales, `checkOp` and one reducer `applyOp`; `shared/pointing-view.ts` the viewer-safe view, patches and view-side rules; `shared/pointing-report.ts` reports and the CSV; `shared/pointing-csv.ts` the RFC 4180 reader and writer and the Jira and Linear mappings (R3, R5).
- **Server**: `server/pointing.ts` (`PointingEngine`, wired like `JamEngine`) and `server/pointing-store.ts` (files, retention); one HTTP route for imports (R6, R7).
- **Client**: `src/pointing/*` plain-DOM board, results, drag, import; `src/callStrip.ts` and `src/callPanel.ts` for the one-row call; marks in both renderers (R11).
- **Honest numbers**: turn time is counted by the server at its commit points and drawn from a start time (R9).

## Technical Context

**Language/Version**: TypeScript (strict), Node 20+ server, browser client

**Primary Dependencies**: existing only (`ws`, Vite, Vitest). No new dependency: CSV is hand-written, drag uses Pointer Events, copy uses the clipboard API.

**Storage**: `data/pointing/<sessionId>.json`, one per session, written to a temporary file and renamed; `Room.pointing` in the layout (additive, no format bump); nothing in `office-state.json`.

**Testing**:
- Vitest unit, new: `tests/unit/pointing-*.test.ts` (30 files: scales, CSV, ops, reducer, presence, turn clock, view and patches, report and CSV text, store, engine, and the browser's pure helpers: model, client, columns, drag, drop, import, results, recent, participants, task card and modal, keys, layout) plus `layout-pointing`, `call-strip`, `stage-fold` and builder and default-layout cases.
- Integration, new: `tests/integration/ws-pointing.test.ts` (session flow, limits, carry, results), `ws-pointing-privacy.test.ts` (inside, outside, another private room, every frame scanned for every member id), `pointing-restart.test.ts`, `pointing-import.test.ts`, `pointing-publish.test.ts`.
- Last full run: 201 files, 1948 tests, `npm run typecheck` and `npm run build` clean.

**Target Platform**: desktop Chromium, Firefox, Safari

**Project Type**: web app (`shared/`, `server/`, `src/`)

**Performance Goals**:
- 60 fps with 500 tickets and the board open, in both views;
- presence tick within 20 ms with a live session (measured 0.33 ms for pointing, 1.38 ms for the group links with 25 bots and a Pointing Room);
- a move on every board within 1 s.

**Constraints**:
- backward compatible: an older client ignores the new messages; an older server drops `Room.pointing` and loses only the ticks;
- server-authoritative turns, host, columns, ids and points;
- no per-second traffic: turn time rides on a start time;
- inbound WebSocket frames stay under 64 KiB, so imports go over HTTP.

**Scale/Scope**: one live session per ticked room; up to 500 tickets, 1000 comments and 20 custom tags per session; the documented office scale (about 50 people); about 100 files touched across the three parts.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Result |
|---|---|---|
| I. Gather parity, original assets | Research R1 records Gather as **unknown** and the embedded-page overlay as **inferred**; the spec's Assumptions say this is an original feature (like Jam Mode) and list every difference from the team's own Relative Pointing app. No Gather asset is used; the room mark and the board are original, code-drawn and styled with the office's own look. The sand timer, snow and other extras were dropped on purpose. | Pass |
| II. One world, many views | `pointing` is a field of the one `Room` and its compiled area; membership comes from the server position. The board is one overlay for both views; switching view never closes it or the call. The room mark is drawn in both renderers from the same flag. View-side rules live in `shared/pointing-view.ts`, used unchanged by the server and the browser. | Pass |
| III. Server-authoritative presence and privacy | The server decides who is inside, host, turn, open floor, the top of the queue, column ids and order, points and turn time. Every request goes through `checkOp` (clamped or dropped), per-minute limits and a flood entry; imports are clamped again on the server. Board, patches, details, comments and reports reach only connections inside the room and only those who may open a report. Member ids never leave the server (opaque `pid`s). `ws-pointing-privacy.test.ts` covers the three contexts and scans every frame. Camera and microphone are untouched. | Pass |
| IV. Open sprite pipeline | No sprite, object or item format is added or changed. | N/A |
| V. Simple to run, tested at the core | No new dependency; saved in files under `data/`; `npm install && npm run dev` is unchanged. Rules are pure and unit-tested; each story has a quickstart scenario; the bots tool gained `--door` to check a Pointing Room under load. | Pass |

**Post-design re-check**: Pass. The design adds one client message and eight server messages, one HTTP route, one layout field and one folder of saved files; all inputs are validated. No principle is bent.

## Project Structure

### Documentation (this feature)

```text
specs/015-pointing-room/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── protocol.md
│   └── ui-behavior.md
└── tasks.md
```

### Source Code (repository root)

```text
shared/
├── pointing.ts          # NEW: model, limits, timings, scales, tags, Jira link, ops + checkOp, turns, host powers,
│                        #      applyOp reducer, turn clock, presence, carry, refusals
├── pointing-csv.ts      # NEW: RFC 4180 reader/writer, Jira + Linear mappings, row clamp
├── pointing-view.ts     # NEW: viewer-safe view, diff and apply patch, view-side rules
├── pointing-report.ts   # NEW: report, totals, CSV, Copy text, file name, who may open
├── pointing-samples.ts  # NEW: the 30 sample tickets
├── protocol.ts          # pointing client msg; pointing, pointingPast, pointingPatch, pointingDetail,
│                        # pointingComment, pointingReport, pointingRefused, pointingNote
├── layout.ts, layout-check.ts, layout-merge.ts, map.ts, world.ts, default-layout.ts
│                        # Room.pointing, jam-and-pointing problem, Meeting Room B ticked

server/
├── pointing.ts          # NEW: PointingEngine (who is inside, ops, timers, sending, reports, carry)
├── pointing-store.ts    # NEW: files, atomic writes, retention, newer-version and unreadable handling
├── api.ts               # POST /api/pointing/import
└── app.ts               # wiring: syncPointing on move/publish/arena, flood and per-minute limits, tick

src/
├── pointing/            # NEW: client state, board, columns, queue, drag, drop, task card and modal, tags,
│                        #      participants, import, results, recent sessions, turn time, keys, layout
├── callStrip.ts         # NEW: when the call shrinks to a strip
├── callPanel.ts, shareStage.ts, main.ts, render2d.ts, render3d.ts, style.css, builder/*
└── (index.html)         # the board's dialog element

tools/
└── bots.ts              # --door <room>: a Pointing Room under load

tests/
├── unit/pointing-*.test.ts (and related)
└── integration/ws-pointing*.test.ts, pointing-*.test.ts, pointing-helpers.ts
```

**Structure Decision**: the existing single repo with `shared/`, `server/` and `src/`. The rules are split from the engine as Arena and Jam are, so most of the behaviour is testable without a socket, and the browser holds no rule of its own.

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| A hand-written CSV reader and writer instead of a library | Jira exports have quoted line breaks, a BOM, CRLF and repeated headers; about 100 lines, pure, with a test per case | A library would be a first dependency for one file format (Principle V); the same code runs in the browser preview and on the server |
| Patches with a sequence number instead of resending the board | A 500-ticket snapshot is about 418 KB; patches are a few hundred bytes | Resending the board on every move would flood the room's connections |
| Imports over HTTP in parts | Inbound WebSocket frames stop at 64 KiB | Raising the frame limit would weaken the flood guard for every message |
| A flag on a room (`pointing`) plus a separate saved folder | Any room can host it, and sessions are not part of the office layout or the office state | A dedicated room kind or storing sessions in the office state would couple them to builders' publishes and to the desk state's strict version rule |
