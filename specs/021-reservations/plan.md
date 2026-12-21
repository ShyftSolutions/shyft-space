# Implementation Plan: Reservation board, book the shared test boxes from the office

**Branch**: `021-reservations` | **Date**: 2026-12-21 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/021-reservations/spec.md`

## Summary

A board over the map or the first-person view, opened with R or a calendar button, where members book whole UTC hours of a few shared boxes. The server keeps the bookings in memory and in `data/reservations.json`, is the only judge of conflicts, owner and time window, and sends the board in `welcome` and every change as a small message. The booking rules are pure code in `shared/` used unchanged by the server and the page; days and labels are the page's own, in the viewer's zone.

## Technical Context

**Language/Version**: TypeScript (strict) on the browser and the server

**Primary Dependencies**: none added

**Storage**: `data/reservations.json` (`{v: 1, bookings}`), written beside itself and renamed on every change; nothing in the browser (no local storage)

**Testing**: vitest: rules, store, client state, time labels and the layout source in `tests/unit/reservation*.test.ts`; live two-client behaviour and restart in `tests/integration/ws-reservations.test.ts` and `reservations-restart.test.ts`; browser runs in `quickstart.md`

**Target Platform**: desktop Chromium (checked)

**Project Type**: web application (one client, one server, one shared model)

**Performance Goals**: a booking shows for the other viewer within 50 ms (measured 49-50 ms); the sweep is one pass over at most a few hundred bookings once a minute, off the presence tick; the board draws only while open

**Constraints**: one synchronous turn per request (check, insert, save, send); a booking that was answered is on disk; no free text anywhere; only a first name and the owner's member id leave the server

**Scale/Scope**: 36 files changed, 3867 lines added of which about 2200 are tests; no existing behaviour changed except the call strip and chat timings carried from the approved look

## Design

- **Rules once.** `shared/reservations.ts` holds the constants, the booking type, `checkBook`, `checkCancel`, `dropEnded`, `glance`, `upcomingMine`, `readReserve` (the one validator of a client message) and `parseApps` (the `RESERVATION_APPS` reader). Slots are whole UTC hours; nothing in it knows a time zone.
- **The server is the judge.** `server/reservations.ts` has `ReservationStore` (load, move aside, write beside and rename, retry) and `ReservationBoard` (book, cancel, sweep, each returning the change to send). `server/app.ts` handles `reserve` in one synchronous turn: flood and per-minute limit, then off, guest and read-only, then the rules, then save, then broadcast, then the answer to the sender.
- **Saved state.** One new file, `data/reservations.json`, version 1. A newer version is left untouched and the board is read-only for the run; an unreadable one is moved aside; a bad single entry is skipped. See `data-model.md`. No change to `office-state.json`.
- **Protocol.** One client message (`reserve`, book or cancel) and three server messages plus a `reservations` part of `welcome`, which is absent when the board is off. See `contracts/reserve-messages.md`. Old tabs ignore them.
- **The page.** `src/reservations/client.ts` holds the list from `welcome` and the deltas and answers each request (ok, refused, no answer after 5 s, dropped with the connection); `time.ts` is the viewer's own days, labels, DST and half-hour zones and the wording of refusals and chips; `panel.ts` is the approved board, fed by the client. The bar, the Keys card, the call strip and chat timings carried from the approved look are in `src/hudLayout.ts`, `hudSlots.ts`, `hudText.ts`, `hudZones.ts`, `chat-fade.ts`, `index.html` and `style.css`.
- **The setting.** `RESERVATION_APPS` in `server/config.ts` is read at start: unset is the six, `off` removes the board, anything else is `id:Name` pairs; each problem is one line and stops the start.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Result |
|---|---|---|
| I. Gather parity, original assets | Gather has no board for booking shared team resources (inferred from its calendar features). An original addition, named as such in the spec's Assumptions. The calendar icon is drawn in code; no Gather asset is used. | Pass (deviation listed) |
| II. One world, many views | A dialog over either view and during calls; the avatar, the map and the world model are untouched. The rules are defined once in `shared/reservations.ts` and used unchanged by the server and the page. | Pass |
| III. Server-authoritative presence and privacy | The server decides box, hours, window, conflict, owner (member id) and guest; every field goes through `readReserve`; a flood limit and 30 requests a minute per member. Frames and the file carry only id, box, first name, start, hours and the owner's member id (already public in `PlayerState`); a test reads every frame for an email or free text. Not a private context, so no new privacy rule is needed. With sign-in off a member id can be copied, as with desks; the README says so. | Pass |
| IV. Open sprite pipeline | No sprite, object or item format is touched. | N/A |
| V. Simple to run, tested at the core | Works with `npm install && npm run dev` and no setting (the six boxes); one JSON file, no database, no new dependency. The rules, the validator, the store, the client state and the time labels are pure or near-pure code with unit tests (including a clock change and a half-hour zone); each story has a runnable scenario in `quickstart.md`. | Pass |

**Post-design re-check**: Pass.

## Project Structure

### Documentation (this feature)

```text
specs/021-reservations/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── tasks.md
└── contracts/
    └── reserve-messages.md
```

### Source Code (repository root)

```text
shared/
├── reservations.ts          the booking rules, the validator and the RESERVATION_APPS reader (pure)
└── protocol.ts              reserve, reserveResult, reservation, reservationsGone, welcome.reservations
server/
├── reservations.ts          the store (data/reservations.json) and the board engine
├── app.ts                   the handler, the welcome part, the sweep timer, the flood line
├── config.ts, index.ts      RESERVATION_APPS
src/reservations/
├── client.ts                the list from the server, requests and their answers
├── time.ts                  days, labels and wording in the viewer's zone
└── panel.ts                 the board
src/main.ts, hudLayout.ts, hudSlots.ts, hudText.ts, hudZones.ts, icons.ts, chat-fade.ts, style.css, index.html   R key, bar button, Esc order, call strip and chat timings
tests/unit/reservation*.test.ts, tests/integration/ws-reservations.test.ts, reservations-restart.test.ts, and the HUD tests that follow the carried look
README.md                    Using the office, Controls, the RESERVATION_APPS row, the data file, where the code lives
```

**Structure Decision**: the existing single project; the page's code gets a folder of its own like the pointing board.

## Complexity Tracking

| Choice | Why it is needed | Simpler alternative rejected because |
|---|---|---|
| Slots on whole UTC hours, with days and labels left to the page | People in different zones must see one instant; the server cannot know a viewer's midnight | Local days on the server would make a booking mean different hours to different people |
| The server's window is one day lenient (15 days) while the page keeps to 14 | The server has no viewer zone | Refusing at the server's own midnight would refuse hours a viewer is allowed to pick |
| Write the file synchronously on every change, before the answer | The user asked that a booking survive a crash | A debounced write loses the last booking in a crash |
| A newer or unreadable file makes the board read-only instead of starting empty | Starting empty and writing would replace a file that may be whole | Overwriting after a rollback loses real bookings |
| Codes from the server, wording in the page | The viewer's zone is only known to the page | Server-made sentences would name the wrong hours |
