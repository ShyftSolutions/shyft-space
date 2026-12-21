# Research: Reservation page (022)

## R1. Gather parity (Principle I)

| Question | Finding | Status |
|---|---|---|
| Does Gather have a page of its own for booking shared team resources? | No such board, so no page for one; its calendar features show meetings from outside calendars. | **inferred** |

- **Decision**: an original addition, named in the spec's Assumptions; no Gather asset is used.

## R2. What the page is

The board of specs/021-reservations on a page of its own, in the same build and on the same server. The user's words: the same code, its own page, no new box. It is for a screen kept open or a bookmark; it is not a way into the office.

## R3. Three ways to build it, and the pick

| Option | What it means | Verdict |
|---|---|---|
| A second page that opens `/ws` as a board-only connection | Its own first message, its own list on the server, only board messages sent | **Picked**: the page gets the board by construction and nothing else |
| The office page with a flag that hides the world | Joins like a person, then hides everything | Rejected: it would be in People, in head counts and in calls, and would load the world and the art |
| A separate small server or port | A new service for the same data | Rejected: the user said no new box, and bookings are kept by one running office |

## R4. Choices that were not asked of the user

| Choice | Pick | Why it can still flip |
|---|---|---|
| Address | `/reservations` (also with a trailing slash and `.html`) | a route line and a README line |
| Opening the page and presence | no presence, no calls, no camera or microphone (the user answered "board only") | none; it is the answer given |
| Sign-in on the page | the same as the office's: a portal token or a provider cookie; owner and name from the account | the user asked for it |
| Sign-in off, a browser that never joined | a guest: may look, not book | one line in `boardIdentity` |
| The page makes no member id | it reads the saved id and name and never writes | the id would otherwise differ from the office's |
| A page hidden for over a minute | reconnects when shown, for a fresh list | the "Reconnecting…" line may flash; a delay before showing it would quiet it |
| A board socket's flood and request limits | its own per-second key; the 30 a minute shared per member with the office | numbers only |
| `/Reservations` and `/reservations/anything` | open the office (the old fallback) | one case-insensitive match |

## R5. What was proven and what was not

Proven in Chromium with three office and page contexts, a guest context and a fake portal: scenarios a to f of the merge condition (see `quickstart.md`), a server restart, a guest, the board turned off and on again, both views of the link, and 1440 and 1920 wide. Not proven: a built Docker image with two pages, `/reservations` under `npm run dev`, the real company portal, and a tab shown again after a minute hidden.
