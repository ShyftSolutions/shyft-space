# Implementation Plan: Reservation board, easier to see

**Branch**: `023-reservations-polish` | **Date**: 2026-12-22 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/023-reservations-polish/spec.md`

## Summary

The calendar of the Reservation board draws each booking, or each run of touching bookings of one person, as one solid box with its name and hours, with clearer hovers and a tidier grid. It is client drawing only, in the panel shared by the office and `/reservations`.

## Technical Context

**Language/Version**: TypeScript (strict) on the browser

**Primary Dependencies**: none added

**Storage**: none new; `data/reservations.json` is untouched

**Testing**: vitest (`tests/unit/reservations.test.ts`, `tests/unit/reservations-time.test.ts`); browser runs in `quickstart.md`

**Target Platform**: desktop Chromium (checked)

**Project Type**: web application

**Performance Goals**: unchanged; one element per box, and one overlay moved on hover

**Constraints**: the cells keep all input; no z-index, overflow, opacity or filter on a box, so its words can stay sticky

**Scale/Scope**: 5 files, none in `server/` or `shared/`

## Design

- **Join for display only.** `joinBookings` joins same app, same owner, same name and end equal to next start. The grid and the cards read the joined list; clicks, Enter and cancel read the saved list.
- **One box over see-through cells.** `rowBlocks` (pure) gives each box its columns, words and saved parts. The box sits in its first cell, takes no pointer events and reaches over the next ones.
- **Words stay in view.** The name and hours are each sticky beside the app column and solid, so the "now" line and the focus ring pass behind them.
- **Hover and keyboard.** A layer per saved booking lights my cancellable part; one overlay with hour lines and an outline moves to the box under the pointer or keyboard focus.
- **Widths.** `--cw` 66 px and `--dw` 78 px for day columns; the table and each box count both.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Result |
|---|---|---|
| I. Gather parity, original assets | Gather has no bookable-resource board; this polishes an original addition. No new art. | Pass |
| II. One world, many views | The board is one panel over both views and on its page; booking rules in `shared/reservations.ts` are unchanged. | Pass |
| III. Server-authoritative presence and privacy | No server, message or data change. The board shows only names and hours it already showed. No new input is sent; names are set as text. | Pass |
| IV. Open sprite pipeline | No sprite, object or item format is touched. | N/A |
| V. Simple to run, tested at the core | No setting or dependency. Joining, box layout and wording are pure and unit-tested; each story has a runnable scenario. | Pass |

**Post-design re-check**: Pass.

## Project Structure

### Documentation (this feature)

```text
specs/023-reservations-polish/
├── spec.md
├── plan.md
├── quickstart.md
└── tasks.md
```

### Source Code (repository root)

```text
src/reservations/panel.ts    joining, boxes, hover layers, dialog lines
src/reservations/time.ts     shortRange, the time in one column
src/style.css                boxes, columns, hovers, tidy-up
tests/unit/reservations.test.ts, reservations-time.test.ts
```

**Structure Decision**: the existing single project.

## Complexity Tracking

No violations.
