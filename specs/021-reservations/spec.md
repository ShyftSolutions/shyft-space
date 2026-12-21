# Feature Specification: Reservation board, book the shared test boxes from the office

**Feature Branch**: `021-reservations`

**Created**: 2026-12-21

**Status**: Implemented

**Input**: The team books a few shared test boxes (VW Box 1 to 4, OGC Services, Shredder) on a small separate "Reservation Board" app. Bring that board into the office: one key or button opens it, everyone sees who has what at once, and nothing about the work itself is on it.

## Context: what already exists

- The bar, the Keys card and the call strip are shared by both views; panels open over the map or the first-person view and during a call (specs/010-office-arena-rounds, specs/018-office-screen).
- Presence, desks and pets already treat a member id as the owner of something, and the server is the one judge (Principle III). A member id is already public to everyone in the office (`PlayerState.memberId`).
- Gather has no booking board for shared team resources; its calendar features show meetings from outside calendars (inferred, not observed). This board is an addition, see Assumptions.
- The server keeps its saved state in `data/`, each file written beside itself and renamed into place; a file from a newer build is never overwritten (specs/013-pointing-rooms, specs/014-pets-and-plants).

## Clarifications

### Session 2026-12-21

- Q: What did the user ask for? → A: "we need to integrate this to the board. like anywhere you can click a hotkey or something that will bring up this board ... i want our board to be an iteration of this whereas it's better lowkey. but some decisions made with this app is important so that not too much work info is on there yk. like uhh no ticket info." A mock came first; this is the real board built on it.
- Q: Is the look right? → A: After trying the mock and then the full-width board: "looks sick". The look is carried as tried: call strip higher, the board between the call strip and the bar, chat on top of the board, Esc closes chat first and then the board, chat closes after 15 s unused and its preview fades after 6 s.
- Q: Real or mock? → A: "Build real, then main": the same bookings for everyone, saved on the server, no fake data; to main once the user has tried it.
- Q: Who sets the list of boxes? → A: "Fixed, set on the server": the six stay as they are; changing them is a server setting and a restart, like the old app.
- Q: Who may cancel? → A: "Only the owner": nobody else can touch a booking; it runs out by itself.
- Q: What about a crash or a restart? → A: "the server might crash or restart would be sick if there was a simple way where it removed the old useless data and just kept everything current and the future." Bookings are saved at once; ended ones are deleted; current and future ones stay.
- Q: After trying it on the branch? → A: "looks good send it to main if everything is good."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Book a box and everyone sees it at once (Priority: P1)

Press **R** or the calendar button in the bar. A board opens over the map or the first-person view (also during a call) with one row per box and a column of hours for each day. Click a free hour, or drag across several, and press **Book**. Everyone with the board open sees your first name on those hours within a moment, without reopening it. The top row says who has each box now, until when, and when it is free again. **Mine** lists your own bookings.

**Why this priority**: it is the whole feature; the rest keeps it honest and safe.

**Independent Test**: two browsers; A drags VW Box 2 from 2 PM to 5 PM and books; B has the board open in first person and sees "Jesse" on those hours without reopening it.

**Acceptance Scenarios**:

1. **Given** the board is open, **When** I drag over free hours and press Book, **Then** the booking appears for me and for everyone else at once, with my first name only.
2. **Given** a booking runs now, **When** anyone looks at the top row, **Then** the box says who has it, until when, and when it is free for good (back-to-back bookings count).
3. **Given** a call, a view and a chat, **When** the board opens, **Then** it fits between the call strip and the bar, the chat opens on top of it, and Esc closes the chat first and the board next.
4. **Given** the server has the board turned off, **When** the page loads, **Then** there is no calendar button, R does nothing and the Keys card has no R row.

---

### User Story 2 - Only the owner cancels, and the whole block goes (Priority: P1)

Click one of your own hours, then **Cancel**: the whole block is cancelled for everyone. Someone else's booking offers no Cancel, and the server refuses it if it is asked anyway. There is no admin cancel.

**Why this priority**: the old app was strict about it and the user kept it so.

**Independent Test**: B sends a cancel for A's booking: refused, the booking stays. A cancels one hour: the whole block is gone for both.

**Acceptance Scenarios**:

1. **Given** two people with the same first name, **When** one tries to cancel the other's booking, **Then** it is refused (the owner is the member id, never the name).
2. **Given** I cancel from my Mine list with the keyboard, **When** it is done, **Then** focus lands on the next Cancel (or the grid), not on the map.
3. **Given** I am a guest (no saved member id), **When** I open the board, **Then** I can look but not book or cancel, and the header says to join with a name.

---

### User Story 3 - Two people book the same hour, one wins (Priority: P1)

If two people press Book on overlapping hours of one box at the same moment, exactly one booking is made. The other is told who has it and when ("VW Box 1 is already booked by Jesse, Today 2 PM - 4 PM.") and nothing is added for them.

**Why this priority**: a shared board that can double-book is worse than none.

**Independent Test**: two clients send overlapping bookings back to back: one `reserveResult` is ok, the other refuses with `conflict` and the booking that holds the hours.

**Acceptance Scenarios**:

1. **Given** overlapping requests, **When** the server handles them, **Then** checking, adding, saving and telling everyone happen in one turn, so both can never win.
2. **Given** a refusal, **When** it is shown, **Then** it is a sentence in the viewer's own zone (a past hour, more than 14 days ahead, a block of 0 or over 24 hours, too many requests, no answer in 5 seconds, the connection dropped).

---

### User Story 4 - A restart keeps what is current and future (Priority: P1)

Bookings are saved on the server the moment they are answered. After a crash or a restart, current and future bookings are there; bookings that have ended are gone (dropped at start and every minute). A damaged file never stops the office.

**Why this priority**: the user's own ask; a board that forgets on restart cannot be trusted.

**Independent Test**: book two blocks, one ending at the next hour; kill the server without a clean stop; start it after the first has ended: the later one is there, the earlier one is gone from the board and the file.

**Acceptance Scenarios**:

1. **Given** an ended booking in the file, **When** the server starts, **Then** it is dropped and the file is rewritten.
2. **Given** a file the office cannot read as a board, **When** the server starts, **Then** it is moved aside as `reservations.unreadable-<time>.json` and the board starts empty.
3. **Given** a file written by a newer version, **When** the server starts, **Then** the file is left byte for byte as it is, the board shows it and is read-only for that run.
4. **Given** the file cannot be written, **When** a booking is made, **Then** it is kept in memory and the write is tried again, as the other stores do.

---

### User Story 5 - Overnight blocks (Priority: P2)

One block can run past midnight, 8 PM to 8 AM, as one booking. It shows in both days' columns and in Mine as "Today 8 PM - Tomorrow 8 AM". It conflicts with another booking only in the hours they share.

**Independent Test**: book Shredder from 8 PM to 8 AM next day: one booking in both columns; a booking from 8 AM on the next day is allowed.

---

### User Story 6 - Times in my own time zone (Priority: P2)

Slots are whole UTC hours; every viewer sees days, labels and the cut-off in their own zone, and the board names it. In a half-hour zone slots start at :30 and labels show the minutes; at a clock change a day has 23 or 25 slots.

**Independent Test**: A in America/New_York and B in America/Los_Angeles see the same booking as 2 PM and 11 AM, each board naming its own zone.

---

### Edge Cases

- A booking for a box that is no longer in the server's list stays in the file, is not shown, and runs out as usual.
- Hand-edited files: a bad, repeated or overlapping entry is skipped with one warning (and is gone from the file at the next save); a booking id may hold only letters, digits, `-` and `_`.
- A late answer after "No answer, try again" still shows up through the broadcast; a request is also failed when the connection drops or a new welcome arrives.
- An old browser tab on a newer server ignores the new messages; a new page on a server without the board hides the button, R and the Keys row.
- A signed-in account without a name reads "Colleague", never "Shyft".
- With `OFFICE_FAKE_DATE` set the board runs on the office clock like the page does, so bookings are not all refused as past.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The board MUST open from **R** and from a calendar button in the bar, in both views and during a call, and MUST be absent (no button, no R, no Keys row) when `RESERVATION_APPS=off`.
- **FR-002**: A booking MUST hold only a box, a start on a whole UTC hour, a number of whole hours (1 to 24), the owner's first name and the owner's member id. There MUST be no field for notes, tickets or any free text in the page, the protocol or the file.
- **FR-003**: The server MUST be the only judge of a booking: the box exists, hours are 1 to 24, the start is a whole hour no earlier than the running hour, the block ends within 15 days of it, and no hour of the block is held by another booking of that box. Checking, adding, saving and sending MUST happen in one turn.
- **FR-004**: Only the owner, by member id, MUST be able to cancel a booking, and a cancel MUST remove the whole block. There MUST be no admin or override path.
- **FR-005**: Guests (a connection without a saved member id) MUST be able to view the board and MUST NOT be able to book or cancel.
- **FR-006**: The list of boxes MUST come from `RESERVATION_APPS` (the six by default; 1 to 12 `id:Name` pairs; `off` turns the board off) and a bad value MUST stop the server at start with one line per problem.
- **FR-007**: Bookings MUST be kept in `data/reservations.json`, written beside itself and renamed on every change, before the request is answered. Ended bookings MUST be dropped at load and by a sweep every minute.
- **FR-008**: A file that cannot be read as a board MUST be moved aside and the board start empty; a file with a newer version number, or one that cannot be opened, MUST be left untouched and the board be read-only for the run. Reading MUST never stop the server.
- **FR-009**: Every `reserve` message MUST be read through one validator (types, ranges, lengths); a malformed one MUST be dropped, any other one MUST be answered with its `req`. A member MUST be limited to 30 requests a minute, kept across reconnects.
- **FR-010**: Only the first name, the box, the time and the owner's member id MUST go on the wire; no email, no full name, no account detail. Log lines MUST follow the office's name setting.
- **FR-011**: The page MUST show every day, label and cut-off in the viewer's own zone and MUST name that zone; the server MUST send codes and the conflicting booking, and the page MUST word them.
- **FR-012**: A chip's time MUST never be cut; the name is shortened or dropped ("Busy until Tue 12 PM") before any time part is.
- **FR-013**: The board's keyboard path MUST work: R opens it, Enter books on a focused hour, Esc closes chat first and then the board.

### Key Entities

- **Booking**: `{id, app, name, owner, start, hours}`. See `data-model.md`.
- **Box (app)**: `{id, name}`, from `RESERVATION_APPS`.
- **Reservation file**: `data/reservations.json`, `{v: 1, bookings}`. See `data-model.md`.
- **Reserve messages**: `reserve`, `reserveResult`, `reservation`, `reservationsGone` and the `reservations` part of `welcome`. See `contracts/reserve-messages.md`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: With two browsers, a booking made by A shows for B (board open, first person) within 50 ms of the answer, without reopening the board (browser run: 49-50 ms).
- **SC-002**: Two overlapping bookings sent together leave exactly one booking; the other client gets the refusal naming who has it (integration test and browser run).
- **SC-003**: After a hard kill and a restart, a booking in the future is still there and an ended one is gone, from the board and from the file (`tests/integration/reservations-restart.test.ts` and a browser run with a real kill).
- **SC-004**: A second member with the same first name cannot cancel another's booking; a guest books and cancels nothing (unit and integration tests, browser run).
- **SC-005**: The frames and the file carry only the six booking fields: no email, no free text (`tests/integration/ws-reservations.test.ts`, "(i)").
- **SC-006**: At 1280, 1440 and 1920 wide the board sits under the call strip and above the bar, full width and centred, and no chip cuts a time; at 1280 the busy chip reads "Busy until Tue 12 PM" (browser run, screenshots).
- **SC-007**: `npm run typecheck`, the full suite (5606 tests) and `npm run build` pass.

## Assumptions

- **Not Gather behaviour, on purpose.** Gather has no booking board for shared team resources (inferred from its calendar features, not observed). This is an original addition, drawn in code (the calendar icon too); no Gather asset is used.
- **One office, one copy.** The file belongs to one running office at a time; there is no shared storage, no reminders, no notifications and no calendar integration.
- **Ownership is as strong as desks.** With sign-in off the owner is a member id the browser keeps, so anyone who copies someone's member id can act as them; with sign-in on it is the account's. The README says so.
- **Deviations from the old app, on purpose:** no database; ended bookings are deleted at once, not kept 7 days; cancelling any hour cancels the whole block; the list is a server setting, not a screen.
- **Small choices built as below, not asked of the user, to be shown at the try:**
  1. The setting is called `RESERVATION_APPS`.
  2. Guests view only (their id changes each visit, so they could never cancel); in a signed-in office nobody is a guest.
  3. A newer file or an unreadable one keeps the board read-only for the run instead of overwriting it.
  4. The server answers codes and the page words them in the viewer's zone; the server's horizon is one day lenient (15 days from the running hour), the page keeps to its exact 14.
  5. Half-hour and quarter-hour zones show minutes; the wording of the chips, the refusals and the read-only line is new and small.
  6. A write that fails keeps the booking in memory and retries; it is not refused.
- **Out of scope:** notes or ticket details, an admin cancel, an editable list in the page, a cap per person (one member can hold every box for two weeks; only they can cancel), recurring bookings, an fsync before answering (a power cut on the host, not a crash, could leave an empty file), and several offices sharing one data folder.

### Not checked

- Firefox and Safari; a phone-sized window.
- A real wait for an hour to end (the browser run moved one entry's start back two hours in a throwaway file; the hard kill was real).
