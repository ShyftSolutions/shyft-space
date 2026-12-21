# Feature Specification: Reservation page, the board on a page of its own

**Feature Branch**: `022-reservations-page`

**Created**: 2026-12-21

**Status**: Implemented

**Input**: The team asked for the Reservation board (specs/021-reservations) to also be "its own web-page that's connected to the office", something to bookmark: the same code, the same server, no new box. Open either the page or the office, and the two show the same bookings.

## Context: what already exists

- The Reservation board opens over the map or the first-person view with R or a calendar button, and the server is the only judge of a booking (specs/021-reservations).
- The office's own socket (`/ws`) starts with `join`, and from then on a connection is a person: it is in `welcome.players`, in People, in the head counts, and gets every position, chat line, call and desk message (Principle III, specs/003 and later).
- Sign-in is one of three modes: off, a company portal that hands over a token (specs/019-portal-sign-in), or a provider sign-in with a cookie. With sign-in on, the owner of an office connection is the signed-in account, never what the page says.
- The member id and the saved name already live in the browser after the first join (`src/member.ts`, split out of `src/join.ts` by this feature).
- The server serves the built `index.html` with the office's address and sign-in filled in, and falls back to it for any unknown address (specs/017-deploying).
- Gather has no booking board for shared team resources, and so no page for one; see Assumptions.

## Clarifications

### Session 2026-12-21

- Q: What did the user ask for? → A: "i think we could make it it's own site also maybe? something to bookmark? i sent this in chat and everyone agreed. can we make it it's own web-page that's connected to gather so that you can open either the page or in gather whatever works. you know? code is the same just in its own page on the same box idk we shouldn't make a new box or anything for this ifykwim"
- Q: Where does the page live? → A: "Office link + /reservations (Recommended)": the same server and the same portal sign-in; no new box and no portal tile.
- Q: Does opening the page put you in the office? → A: "No, board only (Recommended)": no presence, no calls, no camera or microphone.
- Q: Phone? → A: "Computer only".
- Q: Does it need a try before main? → A: "yeah honestly push that shit to main. just make sure that the uhh 2 boards are one in the same in terms of data showing". No try was needed; the condition is the evidence in Success Criteria (SC-001 to SC-004).
- Q: Who may book from the page? → A: "oh yeah the board page should also use authentik to yk put in stuff. we can't have people reserving on other peoplse behalf and shit...": with sign-in on, the owner and name are the signed-in account's and nothing the page sends can change that.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Open the board on a page of its own (Priority: P1)

Open `<office address>/reservations` (or press **Open as its own page** in the board's header). A page fills the window with the same board: every box, every hour, **Mine**, the header with your zone. There is no map, no join card and no call; the browser never asks for the camera or the microphone. Bookmark it and keep it open beside your work.

**Why this priority**: it is the whole feature.

**Independent Test**: open `/reservations` in one window and the office in another: the page shows the board at once, the first thing it sends is `board` (never `join`), and the first thing it receives is `boardWelcome`.

**Acceptance Scenarios**:

1. **Given** the server has the board on, **When** I open `/reservations`, **Then** the board fills the window between small margins, with no canvas, no join card and no media request.
2. **Given** the page is connecting, **When** the welcome has not come yet, **Then** it says "Connecting…" and turns into the board when the welcome arrives, without a reload.
3. **Given** the page has the board open, **When** the connection drops (a server restart, a sleeping laptop), **Then** it says "Reconnecting…" and shows the board again by itself with the current list.
4. **Given** the server has `RESERVATION_APPS=off`, **When** I open the page, **Then** it says "The reservation board is turned off." and turns into the board by itself if the server comes back with the board on.
5. **Given** `/reservations/` or `/reservations.html`, **When** they are asked for, **Then** the same page is served; behind a portal `<prefix>/reservations` serves it, with the prefix kept or taken off.

---

### User Story 2 - The page and the office are one board (Priority: P1)

A booking made on the page shows on every open office board at once, and the other way round. A cancel from either side is gone on both. A fresh page and a fresh office tab are given exactly the same list. Only the owner cancels, from either place.

**Why this priority**: the user's condition for merging without a try.

**Independent Test**: A books on the page, B has the office board open: B sees the booking without reopening. B books in the office: the page shows it. Reload both: the two lists are identical.

**Acceptance Scenarios**:

1. **Given** a page and an office board open, **When** one books, **Then** the other shows the booking at once with the owner's first name, no reload.
2. **Given** a booking made in the office, **When** I try to cancel it from the page as another member, **Then** the server refuses it (`not-yours`) and the booking stays for everyone.
3. **Given** the server restarts, **When** the page reconnects, **Then** its list equals the office board's.

---

### User Story 3 - Watching the board is not being in the office (Priority: P1)

A person with only the page open is not in People, not in any head count, in nobody's call, and sees nothing of the office. The page's connection is sent only the board.

**Why this priority**: Principle III; a new kind of connection must not widen who learns what.

**Independent Test**: with the page open, run a whole office scenario (join, walk, chat, status, desk, pet, link, share, leave): the page's frame log holds only `boardWelcome`, `reservation`, `reservationsGone` and `reserveResult`, and nobody in the office sees the page's person.

**Acceptance Scenarios**:

1. **Given** a page is open, **When** someone opens People or the place chip, **Then** the page's person is not listed or counted.
2. **Given** a board connection, **When** it sends `join`, a second `board` or any other message than `reserve`, **Then** it is dropped and the connection stays a board connection.
3. **Given** a page that is closed, **When** the connection ends, **Then** the server keeps nothing of it.

---

### User Story 4 - Who books follows the sign-in (Priority: P1)

With a company portal or a provider sign-in, the page books as the signed-in account: the owner and first name come from the connection's sign-in, the page sends neither, and a hello that names someone else is not read. With no sign-in the connection is refused and the page shows the sign-in card. With sign-in off, the page books as the member id and name this browser saved when it joined the office; a browser that never joined can look but not book and says to join the office once with a name.

**Why this priority**: "we can't have people reserving on other people's behalf".

**Independent Test**: through the fake portal, a page connected as one account sends a `board` hello naming another member and "Mallory": the booking's owner and name are the account's, and the same account booking from the office gives the same owner and name.

**Acceptance Scenarios**:

1. **Given** sign-in is on, **When** the page books, **Then** the owner is the account's member id and the name its first name, the same as from the office.
2. **Given** sign-in is on and there is no account (no token, no cookie, signed out, a day-old sign-in), **When** the page connects or the sign-in ends, **Then** the request is answered as the office's is (401, or the socket closes with 4401) and the page shows the signed-out card.
3. **Given** sign-in is off and the saved id is an upper-case UUID, **When** the page books, **Then** the owner is the id lower-cased, as `join` does, so page and office are one owner.
4. **Given** a browser without a saved member id, **When** it opens the page with sign-in off, **Then** it is a guest: it sees the board and the header says to join the office once with a name; booking is refused with `guest`.

---

### User Story 5 - A way between the two (Priority: P2)

The office's board has one small **Open as its own page** link (a new tab, reachable by keyboard in both views); the page has an **Open the office** link back. Nothing else in the office changes.

**Independent Test**: open the board in top-down and in first person; Tab reaches the link and Enter opens `/reservations` in a new tab.

---

### Edge Cases

- A build without `dist/reservations.html` answers 404 text at `/reservations`, never the office in its place.
- `/Reservations` (capital R) and `/reservations/anything` open the office, as any unknown address does; matching without regard to case is left for later.
- The same member with an office tab and a page is one owner; the 30 requests a minute limit is shared between them.
- A page that was hidden for over a minute reconnects when shown, for a fresh list; "Reconnecting…" may flash for a moment when it does.
- With `OFFICE_FAKE_DATE` set the page runs on the office clock, as the in-office board does.
- Each open page is one connection and counts toward `MAX_SOCKETS` and `MAX_SOCKETS_PER_ADDRESS` like an office tab.
- An old server ignores a `board` hello and the page stays on "Connecting…"; nothing is written to disk either way.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The server MUST serve a page of its own at `/reservations`, `/reservations/` and `/reservations.html` (and under the portal prefix, kept or taken off) with the office's address and sign-in filled in, never cached for good; a build without it MUST answer 404 and never the office.
- **FR-002**: The page MUST open the office's `/ws` and send `board` as its first message, never `join`, and MUST NOT load the world, the art, the calls or the join card, nor ask for the camera or the microphone.
- **FR-003**: A `board` connection MUST be kept in a list of its own, never among the people of the office, so no office message (presence, chat, calls, desks, pets, shares, layout, arena, jam, pointing) is ever sent to it. It MUST be sent only `boardWelcome`, `reservation`, `reservationsGone` and its own `reserveResult`.
- **FR-004**: A board connection MUST be allowed to send only `reserve`; `join`, a second `board` and everything else MUST be dropped, and a `board` on a joined connection MUST be ignored. `reserve` MUST go through the same judge as the office's, with the same rules and the same 30 requests a minute per member.
- **FR-005**: The owner and name of a booking from a board connection MUST be the connection's sign-in account when sign-in is on (the hello is not read, no account is refused); with sign-in off, the hello's member id when it is a UUID (lower-cased) and its cleaned name, otherwise a guest who may only look.
- **FR-006**: Every booking, cancel and ended-booking sweep MUST be sent to every office connection and every board connection, and the board in `boardWelcome` and in the office's `welcome` MUST come from one function, so the two never differ.
- **FR-007**: When the server has the board turned off, `boardWelcome` MUST carry no board and the page MUST say it is turned off; when the connection returns with the board on, the page MUST show it without a reload.
- **FR-008**: The page MUST show "Connecting…" before the first welcome, "Reconnecting…" after a drop, a line for a guest and for sign-in notices, and the signed-out card when the sign-in ends, and MUST reconnect by itself, including after the browser reports the network back or the page is shown after a minute hidden.
- **FR-009**: The office's board MUST offer one **Open as its own page** link (new tab, keyboard reachable) and the page MUST offer **Open the office**; the office page, with that link aside, MUST behave as before.
- **FR-010**: The build MUST produce `reservations.html` next to `index.html`, and the Dockerfile and the image smoke check MUST include it.
- **FR-011**: A closed page MUST leave nothing in the server (no entry in the board list, no flood key).

### Key Entities

- **Board connection**: a socket whose first message was `board`; `{memberId, name, guest}` decided by the server; lives only in the server's list of boards.
- **Board messages**: `board` (client) and `boardWelcome` (server); the rest are the reserve messages of specs/021-reservations. See `contracts/board-messages.md`.
- **The page**: `reservations.html` and `src/reservations/page.ts`, with the board panel in a page mode.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A booking made on the page shows on an open office board without a reload (7 ms in a browser run), and one made in the office shows on the page (12 ms); a cancel from either side is gone on the other (6 ms and 8 ms).
- **SC-002**: A fresh page and a fresh office connection are given exactly the same bookings (`tests/integration/ws-reservations-page.test.ts`, and both screens after a reload in the browser run); after a server restart the page comes back by itself and its list equals the office's.
- **SC-003**: The page's connection receives only `boardWelcome`, `reservation`, `reservationsGone` and `reserveResult` through a whole office scenario (integration test with an allow-list; in the browser run 5, 5, 4 and 2 frames of those four types over three restarts and nothing else), and the page's person is in no People list or head count.
- **SC-004**: Another member's booking cannot be cancelled from the page (`not-yours`, the booking stays) and a booking from the page behind the portal or a provider sign-in is the account's, whatever the hello says (`portal-reservations-page.test.ts`, `sign-in-reservations-page.test.ts`, browser run).
- **SC-005**: The page opens with no canvas and no join card, makes no camera or microphone request, and fills 1280, 1440 and 1920 wide windows (browser run, screenshots).
- **SC-006**: `/reservations`, `/reservations/` and `/reservations.html` each answer 200 with the board page from the built server, and a build without the page answers 404 (`tests/integration/static-cache.test.ts`, a run of the built server).
- **SC-007**: `npm run typecheck`, the full suite (5683 tests) and `npm run build` pass.

## Assumptions

- **Not Gather behaviour, on purpose.** Gather has no booking board for shared team resources and no page for one (inferred from its calendar features, not observed). This is an original addition; no Gather asset is used and no new art was drawn.
- **No new box, no new tile.** The page is a second page of the same build served by the same server; a company portal needs no new app, tile or step. Rolling back leaves nothing on disk: an older server shows the office at `/reservations` and ignores a `board` hello.
- **Computer only.** There is no phone layout; a narrow window shrinks the board.
- **Ownership is as strong as desks.** With sign-in off the owner is a member id the browser keeps, so anyone who copies it can act as that member; with sign-in on it is the account's. The README says so.
- **Small choices built as below, not asked of the user:**
  1. The address is `/reservations`, with `/reservations/` and `/reservations.html`; the server's own fallback keeps serving the office for any other address.
  2. A browser that never joined the office, with sign-in off, is a guest on the page (it never makes a member id of its own).
  3. The page asks for no camera or microphone, so no setting for them exists.
  4. The wording is new and small: "Open as its own page", "Open the office", "Join the office once with your name to book", "The reservation board is turned off.", "Connecting…", "Reconnecting…", and the title "Reservations · Shyft Office".
  5. The page reconnects by itself when the browser reports the network back and after being hidden for more than a minute.
- **Out of scope:** a phone layout, a page for any other office tool, a tile of its own in a portal, notifications, and showing who has the page open.

### Not checked

- The Docker image: the Dockerfile copies the page and the image smoke check is extended, but no image was built (the first real image is the deploy).
- `/reservations` under `npm run dev` (Vite's html fallback is expected to serve it; not run).
- The real company portal: a fake portal stood in for it (where it lands after its own sign-in is not proven).
- Coming back to a tab that was hidden for over a minute, in a browser.
- Known small items: "Reconnecting…" may flash for a moment when a page is shown again after a minute hidden; `/Reservations` with a capital R opens the office.
