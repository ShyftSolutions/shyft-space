# Implementation Plan: Reservation page, the board on a page of its own

**Branch**: `022-reservations-page` | **Date**: 2026-12-21 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/022-reservations-page/spec.md`

## Summary

A second page of the same build, `reservations.html`, that shows only the Reservation board of specs/021-reservations. It opens the office's `/ws` but says `board` instead of `join`; the server keeps such a connection in a list of its own, welcomes it with the clock, the member id it books as and the board, sends it the board's changes and nothing else, and takes `reserve` from it through the one existing judge. Who books comes from the sign-in, as for `join`. The page and the office board read one function and one fan-out, so they always show the same data.

## Technical Context

**Language/Version**: TypeScript (strict) on the browser and the server

**Primary Dependencies**: none added

**Storage**: none new; `data/reservations.json` (v1) and `office-state.json` are untouched

**Testing**: vitest: the identity rule in `tests/unit/board-identity.test.ts`, the page's imports and html in `tests/unit/reservations-page.test.ts`, the build inputs in `tests/unit/build-inputs.test.ts`, live behaviour and privacy in `tests/integration/ws-reservations-page.test.ts`, the portal and provider sign-in modes in `portal-reservations-page.test.ts` and `sign-in-reservations-page.test.ts`, the address in `static-cache.test.ts`; browser runs in `quickstart.md`

**Target Platform**: desktop Chromium (checked)

**Project Type**: web application (one client with two pages, one server, one shared model)

**Performance Goals**: a booking shows on the other screen within a few milliseconds locally (7 and 12 ms measured); the page loads no world, art or call code

**Constraints**: a board connection is never in `conns`, `byId` or any office loop; only five message types reach it; no new saved state

**Scale/Scope**: 31 files changed, 1858 lines added of which about 1100 are tests; the office page changes only by one small link

## Design

- **A new kind of connection, kept apart.** `server/app.ts` keeps `boards: Map<WebSocket, BoardConn>` next to `conns`, and the lookup is the first thing in `handle()`, before the `join` branch, so a later `join` cannot turn a page into a person. `broadcast`, `sendTo`, links, jam, pointing, arena, pets and the presence tick are unchanged and never see it. Only `broadcastBoard` (book, cancel, sweep) writes to it, besides its own `boardWelcome` and `reserveResult`.
- **One judge, one board.** `handleReserve` takes a `Booker { ws, memberId, name, floodKey, label }` instead of a connection, so the office and a page use the same code with the same rules, the same per-second flood line and the same 30 a minute per member. `welcomeBoard()` builds the board for both `welcome` and `boardWelcome`.
- **Who books.** `server/board.ts` (`boardIdentity`, pure) returns the connection's account when there is one (the hello is not read), `refuse` when sign-in is on and there is none (the socket closes 4401, the page shows the signed-out card), and with sign-in off the hello's UUID lower-cased or a guest. The upgrade gate (origin, portal token or provider cookie, limits) is the office's, unchanged.
- **The address.** An explicit route serves `dist/reservations.html` through `renderPage` for `/reservations`, `/reservations/` and `/reservations.html`, with no-cache, and through the portal with the prefix kept or stripped; a missing file answers 404. Vite builds two inputs and the Dockerfile copies the new html.
- **The page.** `src/reservations/page.ts` starts the sign-in (or reads the saved id with sign-in off), connects with the `board` hello, keeps the clock offset, feeds the same `ReservationClient` and `ReservationPanel` as the office (the panel gets a page mode: always open, no close button, an off line instead of closing, the link back), and shows Connecting, Reconnecting, a guest line and sign-in notices. `src/member.ts` holds the member id and saved profile, split out of `src/join.ts`, so the page loads no character art and never makes an id. The sign-in pieces take the address to come back to and the page's own waiting line.
- **No new saved state, easy rollback.** An older server serves the office at `/reservations` and drops a `board` hello; nothing on disk changes either way. See `contracts/board-messages.md` and `research.md`.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Result |
|---|---|---|
| I. Gather parity, original assets | Gather has no bookable-resource board and no page for one (inferred). An original addition, named as such in the spec's Assumptions. No new art; the board's code-drawn icons are reused. | Pass (addition listed) |
| II. One world, many views | The page is not a view of the world and carries no world data. The in-office board stays a dialog over both views, with one extra link. The booking rules stay once in `shared/reservations.ts`, used unchanged by the server and both pages. | Pass |
| III. Server-authoritative presence and privacy | The server decides a socket's kind by its first message. A board connection is outside `conns`, `byId` and every office loop and is sent five message types only (`boardWelcome`, `reservation`, `reservationsGone`, its own `reserveResult`, and nothing else); owner and name come from the connection's sign-in and never from the page when sign-in is on; the hello is validated (UUID, cleaned name), `reserve` goes through `readReserve`, and the flood line and 30 a minute apply. An integration test runs a whole office scenario with a page open and checks every received frame against an allow-list, and that no page person is in `welcome.players`, People or any head count; a source test pins the loops over all sockets. | Pass |
| IV. Open sprite pipeline | No sprite, object or item format is touched. | N/A |
| V. Simple to run, tested at the core | `npm install && npm run dev` serves `/reservations` through Vite's html fallback and `npm start` through the new route; no setting and no new dependency. The identity rule is pure and unit-tested over the three sign-in modes; each story has a runnable scenario in `quickstart.md`. | Pass |

**Post-design re-check**: Pass.

## Project Structure

### Documentation (this feature)

```text
specs/022-reservations-page/
├── spec.md
├── plan.md
├── research.md
├── quickstart.md
├── tasks.md
└── contracts/
    └── board-messages.md
```

### Source Code (repository root)

```text
reservations.html            the page
shared/
└── protocol.ts              board (client), boardWelcome (server)
server/
├── board.ts                 boardIdentity, the owner rule (pure)
└── app.ts                   boards list, the first-message switch, Booker and handleReserve, broadcastBoard, welcomeBoard, the /reservations route
src/
├── reservations/page.ts     the page's entry
├── reservations/panel.ts    page mode, the link to the page
├── member.ts                member id and saved profile (split out of join.ts)
├── join.ts                  re-exports them
├── signed-out.ts, sign-in-client.ts, portal-client.ts, oidc-client.ts   the address to come back to, a waiting line of the page's own
└── style.css                the page's layout
vite.config.ts, Dockerfile, tools/docker-smoke.ts   two built pages, copied into the image and smoke-checked
tests/unit/board-identity, reservations-page, build-inputs, member-id, signed-out, sign-in-client, reservations, page, no-outside-urls
tests/integration/ws-reservations-page, portal-reservations-page, sign-in-reservations-page, static-cache, ws-robustness, helpers
README.md                    Using the office, Deploying, How it's put together
```

**Structure Decision**: the existing single project; the page is a second Vite input beside the office page and shares the board's code.

## Complexity Tracking

| Choice | Why it is needed | Simpler alternative rejected because |
|---|---|---|
| A list of board connections apart from the office's | The page must get the board and nothing else, by construction | Marking an office connection "board only" would leave every office loop one forgotten check away from leaking presence |
| `board` as its own first message | The server must know the kind before anything is sent | Reusing `join` with a flag would put the page among the people (People, head counts, calls) |
| `handleReserve` takes a `Booker`, not a connection | One judge for both kinds, so the two boards cannot disagree | A second copy of the rules for the page would drift |
| The page reads the saved member id but never makes one | A page must not create a second identity for a browser | Making an id on the page would give one person two owners |
| An explicit `/reservations` route and a second Vite input | The office's fallback would otherwise answer with the office | Client-side routing inside the office page would load the world and the calls for a board |
