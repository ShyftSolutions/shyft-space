# Feature Specification: Pointing Room

**Feature Branch**: `015-pointing-room`

**Created**: 2026-12-12

**Status**: Implemented (draft PR, part 3 of 3)

**Input**: "integrate Relative Pointing into our current app ... reuse and make better a lot of the code ... integrate it into like a room inside the office workspace ... keep all the core functionality ... hook it up so it works properly with the users and their names". Relative Pointing is the team's own sizing app (a Vue and Express web app where a team drags tickets into columns of complexity, one person's turn at a time, then reads a report).

## Context: what already exists

- **Meeting rooms** with calls between the people inside them, a **Jam Room** flag on a room (feature 011) and a builder **Rooms** tab where builders tick it.
- **Members** keep one identity across visits and use their office name. **Guests** get a temporary identity.
- **Arena** matches take players out of the meeting rooms (feature 010).
- Relative Pointing, the original app, runs on its own with room codes, typed names and a database. It stays as it is: nothing here embeds or replaces it.

Nothing in the office today lets a team size tickets together.

## Clarifications

### Session 2026-12-12 (the request and the first questions)

- Q: How should the app be brought in? → A: Rebuild it natively in the office, staying true to how Relative Pointing works and what it is for. The logic is reused; its Vue, Express and database stack is not brought in.
- Q: Which rooms? → A: Any room, when a builder ticks it.
- Q: Who is in a session? → A: Everyone standing in the room (office names, no sign-up, no room codes).
- Q: Who runs it? → A: Whoever starts it.
- Q: What happens when someone walks out? → A: They are greyed out and the turn passes after a short while.
- Q: Who sees the board? → A: Only the people in the room.
- Q: How long are reports kept? → A: 12 hours after the session ends, like the old app.
- Q: What about the build plan and the extras? → A: Go with the recommendation, in parts, with a first try after the board. Lose the sand timer and anything gimmicky like it (no snow, no decoration).

### Session 2026-12-13

- Q: What if the host leaves? → A: "If host leaves just give it to the first person who's in turn. If the host comes back they can get their admin roles back."
- Q: What if the room stays empty? → A: After 15 minutes the session ends and its report is kept; a session that never started is dropped.
- Q: Merge the shared rules and the server first? → A: Yes, both were merged before the board (parts 1 and 2).

### Session 2026-12-14

- Q: What do people see right after End until a report page exists? → A: First a short summary with Export CSV; replaced the same day by the next answer.
- Q: How big is the board? → A: It fills the page under the call panel. After trying it ("only half the screen ... horrible") the call shrinks to one row of small tiles so the board gets the page.
- Q: How should a session end? → A: The board turns into the full results for everyone, in place; no separate report page.
- Q: What can the host do with what is left? → A: Both: a host-only "New session with the N tickets left" and a "Copy" (plain-text table) next to Export CSV.
- Q: Turn time? → A: "Like just to their name and at the end a leaderboard or something minor. Don't take away from the important stuff or let this get in the way."

### Session 2026-12-15

- Q: Someone walks back into the room after End: what do they see? → A: The results again.
- Q: Tickets carried into a new session: what do they keep? → A: Their Jira link and tags.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Size a backlog together (Priority: P1)

A team walks into a Pointing Room. One person presses **New session**, becomes the host, loads sample tickets, adds tickets by hand or imports a Jira or Linear CSV (a file, or dropped on the page) after checking a preview, and presses **Start**. People take turns: on your turn you drag the top ticket into a column of complexity, into a gap between columns (which makes a new column) or back to the queue, then press **End turn**. Everyone sees the same board. People outside the room see nothing.

**Why this priority**: it is the whole purpose of the feature and the part the old app did.

**Independent Test**: with two browser windows in the room and one outside, A starts a session with sample tickets, B drops the top ticket in a column and ends the turn. Both boards match; the outside window receives no pointing message.

**Acceptance Scenarios**:

1. **Given** a room ticked as a Pointing Room, **When** someone stands in it for 3 seconds, **Then** they are on the list and can take part; guests take part but cannot host.
2. **Given** a running session, **When** the person whose turn it is drops the top ticket on a column, a gap or the queue, **Then** the server places it and every board shows it; someone else dropping gets a plain-words refusal and the card stays where it was.
3. **Given** the queue is empty, **When** anyone not skipped moves a card, **Then** the move is allowed ("open floor").
4. **Given** a CSV with 500 rows with long descriptions, **When** the host imports it, **Then** all 500 tickets arrive, in parts, and a session never holds more than 500.
5. **Given** a person's turn and they walk out, **When** 10 seconds pass, **Then** their name is greyed and the turn passes; when they come back they are in their old place.
6. **Given** the board is open, **When** the person presses **V**, **Then** the view switches between top-down and first person and the board and the call stay.

---

### User Story 2 - End the session and read the results (Priority: P1)

The host presses **End session** and confirms. The board stays open and turns into the results for everyone who took part: totals (tickets sized, points, time, people), each column with its tickets and points, the tickets left in the queue, and a small turn-time list. The host can change the scale (Fibonacci, powers of 2, T-shirt, linear) and type their own points for a column. Anyone on the list can **Export CSV** or **Copy** the sized tickets.

**Why this priority**: sizing is only useful if the answer can leave the room.

**Independent Test**: size five tickets in two windows, end the session; both show the same results; the host changes column 8 to 10 and the other window's totals change; Export CSV downloads `ID,Title,Column,Points,Tag` with five rows.

**Acceptance Scenarios**:

1. **Given** an ended session, **When** a participant looks at the board, **Then** they see the same totals and tickets as everyone else, with no edit fields unless they are the host.
2. **Given** the host changes the scale or a column's points within 12 hours, **When** the server saves it, **Then** everyone's totals and the next export use the new points.
3. **Given** a person had typed a comment in a ticket's details when the session ended, **When** it ends, **Then** the comment stays on screen with "Not sent: the session ended" and a **Close**.
4. **Given** a ticket title that starts with `=`, `+`, `-` or `@`, **When** exported, **Then** the cell is prefixed so a spreadsheet does not run it.

---

### User Story 3 - Tag and comment on tickets (Priority: P2)

Anyone on the list can open a ticket's details to read the description, set one tag (Ready for Dev, Needs Updates, Blocked or their own, with a colour), and add comments. Cards show the tag and a comment count. The host can delete a custom tag. **Move to** buttons in the details give a keyboard path to every column.

**Why this priority**: it keeps the old app's discussion tools; sizing works without them.

**Independent Test**: B tags a ticket Blocked and comments "needs API"; A's card shows the tag and a count of 1; A opens it and reads the comment; the results list both.

**Acceptance Scenarios**:

1. **Given** a ticket, **When** someone sets or clears its tag, **Then** every card shows it.
2. **Given** 50 comments on a ticket or 1000 in a session, **When** another is added, **Then** the server refuses with a plain-words message.
3. **Given** a long description, **When** the board loads, **Then** descriptions and comments travel only when a ticket is opened.

---

### User Story 4 - The host keeps things moving (Priority: P2)

The host can skip a person's turns, skip the turn in progress, skip the top ticket (it goes to the bottom), switch stack mode, hand over hosting on purpose and discard a session that has not started. If the host is out of the room for 2 minutes, hosting passes to the person whose turn it is; when the original host is back, the powers return, unless it was handed over on purpose. An office admin can end or discard any session.

**Why this priority**: a session cannot stall because one person left, and the old app had no checks at all on who may do what.

**Independent Test**: A (host) walks out for 2 minutes; B, whose turn it is, gets the host buttons and a line saying why; A walks back and has them again and B's are gone.

**Acceptance Scenarios**:

1. **Given** a non-host, **When** they send a host-only request, **Then** the server refuses it and nothing changes.
2. **Given** a host who handed over on purpose, **When** they leave and return, **Then** the new host keeps hosting.
3. **Given** a session that never started, **When** the host (or an admin) presses Discard and confirms, **Then** the session is gone and no report exists.

---

### User Story 5 - See how long everyone held the turn (Priority: P2)

A small, quiet time (m:ss) sits next to each name. It counts up on the person whose turn it is, stops at once if they leave the room, and is the same on every screen. The results end with a small turn-time list. While the board is open, the call panel shrinks to one row of small tiles above it (and is hidden when you are alone).

**Why this priority**: asked for, but explicitly "minor" and never in the way.

**Independent Test**: B holds a turn for 30 seconds and ends it; both screens show about 0:30 next to B; B walks out mid-turn and the time stops; B reloads and the total is unchanged.

**Acceptance Scenarios**:

1. **Given** a running turn, **When** the people in the room look at the board, **Then** the number moves on their screens without a message each second.
2. **Given** an ended session, **When** the results show, **Then** turn time is in the small list and is not in the CSV or the Copy text.

---

### User Story 6 - Come back to past sessions and carry on (Priority: P3)

A **Recent sessions** button in the board's header lists the room's ended sessions from the last 12 hours, newest first, for the people who may open them. **Open** shows that session's results in place of the board. Someone who walks back into the room after an End sees the latest results again. The host can start **New session with N tickets left**: the next session starts with those tickets (text, Jira link and tags; no column, placement or comments).

**Why this priority**: it matches the old app's 12-hour reports and makes a long backlog easier to continue.

**Independent Test**: end a session with 4 tickets left; the host sees "New session with 4 tickets left", others do not; pressing it starts a session whose queue holds those 4 with the same tags; restart the server; the ended session is still listed.

**Acceptance Scenarios**:

1. **Given** a report older than 12 hours, **When** anyone asks for it, **Then** it is gone and the refusal says so.
2. **Given** someone who was never on the list, **When** they ask for a report, **Then** the server refuses; admins can open any.
3. **Given** someone walking from this room straight into another Pointing Room, **When** they arrive, **Then** they see that room's results, not the previous room's.

---

### User Story 7 - Builders mark a room (Priority: P3)

A builder ticks **Pointing Room** in the Rooms tab and publishes. The room shows a diamond and a tint in both views, and a cue for people inside. A room is a Jam Room or a Pointing Room, not both. Meeting Room B starts as a Pointing Room in a new office. Unticking ends the session and keeps its report for 12 hours.

**Why this priority**: it is how rooms get switched on, but one shipped room already works.

**Independent Test**: as a builder, tick Pointing Room on another room and publish; the mark shows in top-down and first person; the Jam Room checkbox is greyed.

**Acceptance Scenarios**:

1. **Given** a ticked room with a running session, **When** a builder unticks it and publishes, **Then** people inside are told, the results stay on screen read-only, and the report is kept.

---

### Edge Cases

- **Two tabs of one person** are one participant; the list shows one name.
- **Two people with the same name** show as "Sam" and "Sam (2)".
- **Guests** take part but cannot host or start a session; after a server restart they come back as new participants.
- **Arena players** are never in a session.
- **A screen share** while the board is open folds to one line ("Ana is sharing · Show"); **Show** closes the board and brings the share back.
- **A room empty for 15 minutes**: a started session ends with its report; one that never started is dropped.
- **A server restart** keeps live sessions and reports; the turn that was running at the time is not counted.
- **A file dragged onto the page** by someone who cannot import still does not make the browser open the file; they read why.
- **A big board** (500 tickets) keeps 60 frames per second in both views.

## Requirements *(mandatory)*

### Functional Requirements

**Rooms and people**
- **FR-001**: Builders MUST be able to mark any room as a Pointing Room, not together with Jam Room; the mark MUST show in both views. Meeting Room B MUST be one in a new office.
- **FR-002**: Everyone whose server position is inside the room, and not in an Arena match, MUST be a participant after 3 seconds, by office name, with no sign-up or room code. One participant per member, whatever the number of tabs.
- **FR-003**: The board and everything about a session MUST reach only the connections inside the room. Member ids MUST never be sent to a browser.
- **FR-004**: A guest MUST be able to take part and MUST NOT be able to host.

**Session and turns**
- **FR-005**: A room MUST hold at most one live session. Whoever starts it is the host and starts out of the turn rotation.
- **FR-006**: The server MUST decide turns, host, open floor, the top of the queue, column order and ids, and points. Browsers send intents only. Every request MUST be validated and clamped on the server and limited per person per minute.
- **FR-007**: Only the person whose turn it is MAY move a ticket, only the top ticket when stack mode is on, and anyone not skipped when the queue is empty.
- **FR-008**: A turn MUST pass when its holder has been out of the room for 10 seconds; hosting MUST pass after 2 minutes and come back to the original host on return, unless handed over on purpose.
- **FR-009**: Dropping beside or between columns MUST create a column; a column left empty MUST be removed; headings MUST show the Fibonacci value by position.

**Tickets**
- **FR-010**: Tickets MUST have a key, a title and a description, with limits (key 50, title 500, description 5000, comment 5000, tag name 50), up to 500 tickets, 50 comments a ticket, 1000 a session and 20 custom tags.
- **FR-011**: The host MUST be able to import a Jira or Linear CSV (RFC 4180: quotes, embedded commas and line breaks, BOM, duplicate headers) from a file or a drop, after a preview with a checkbox per row. Rows travel over HTTP in parts of at most 100 rows and 1 MB; the server clamps every row again.
- **FR-012**: Anyone on the list MUST be able to add a ticket, comment, and set one tag per ticket; the host MUST be able to delete tickets and custom tags.
- **FR-013**: The server MUST keep the old app's built-in tags (Ready for Dev as the default, Needs Updates, Blocked) and 8 tag colours.

**Results and reports**
- **FR-014**: At End the board MUST turn into the results for everyone on the list: totals, columns with tickets and points, tickets left, and the turn-time list. The report MUST be kept for 12 hours and survive a server restart.
- **FR-015**: Reports MUST open only for people who were on the list and for admins, only from inside the room. The host or original host MUST be able to change the scale or a column's points within 12 hours.
- **FR-016**: Export CSV MUST write `ID,Title,Column,Points,Tag` for the sized tickets with formula-looking cells prefixed; Copy MUST put `KEY  Title  points` lines and a total on the clipboard. Neither includes turn time.
- **FR-017**: The host MUST be able to start a new session with the tickets left in the newest ended session of the room within 12 hours, keeping their Jira link and tags.
- **FR-018**: A person walking into a room with no live session MUST see the newest ended session's results when they may open it.

**Turn time and layout**
- **FR-019**: The server alone MUST count each person's turn time; browsers only draw it. No message per second.
- **FR-020**: While the board is open, the call panel MUST shrink to a single row of tiles no more than 80 px tall (hidden when alone) and the board MUST sit right under it.

**Views and input**
- **FR-021**: The board MUST work in both views, open from a cue or **P**, keep the call going when the view changes, and stop walking while open. **Esc**, **P** or the close button MUST close it.
- **FR-022**: Everything MUST be reachable by keyboard (Tab inside the board and the ticket details, **Move to** buttons in place of dragging).

### Key Entities

- **Session**: one sizing run in one room: host, original host, columns, tickets, tags, comments, scale, Jira address, turn and its clock. Saved as one file.
- **Participant**: a member inside the room, known inside the session by an opaque key (`p1`, `p2`, ...), with a name, a skipped flag, an away flag and turn time.
- **Ticket**, **Column**, **Tag**, **Comment**: as in the old app, with ids minted by the server.
- **Report**: the results of an ended session, built from the session and kept 12 hours.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A host can go from walking into the room to a started session with 30 sample tickets in under 30 seconds.
- **SC-002**: A move is on every board in the room within 1 second of the server accepting it.
- **SC-003**: People outside the room, or in another private room, receive no pointing message and no member id, in any frame, tested for every kind of message.
- **SC-004**: A 500-ticket import completes with all 500 tickets, and a session never exceeds its limits.
- **SC-005**: Live sessions and reports keep 100% of their content across a server restart, and reports are gone 12 hours after End.
- **SC-006**: With the board open and 500 tickets the page keeps 60 frames per second in both views, and the server's presence tick stays within 20 ms with a live session.
- **SC-007**: With the board open the call strip is at most 80 px tall at every window width from 1024 px.

## Assumptions

- **Gather parity (Principle I)**: Gather has no known equivalent of a team sizing board, so this is treated as an original feature, like Jam Mode. No Gather asset is used. The behaviour to match is the team's own Relative Pointing app.
- **Differences from Relative Pointing**, on purpose:
  - people come from the office, so there are no room codes, name entry, share links or "rejoin" pill;
  - a session does not start with 30 sample tickets: it starts empty and the host presses **Load sample tickets**;
  - the turn passes after 10 seconds away (the old app never moved it) and hosting passes and returns;
  - an empty room ends a started session and keeps the report, instead of deleting it;
  - every host power is checked by the server (the old app trusted the browser for almost everything);
  - columns, tickets and tags get their ids from the server;
  - Fibonacci keeps growing past 89 on the report, so headings and points agree;
  - the sand timer, snow, a dark/light switch and any animation are left out on purpose;
  - report points can be fixed by the host (the old app only changed scales), and a report opens inside the board instead of on its own page.
- Reports are for the people who were on the list and for admins; guests count as people on the list while the server runs, and not after a restart.
- A passer-by joins the list after 3 seconds inside the room, so walking through does not change anyone's turn.
- Sessions are one file each under `data/pointing/`; the old app keeps running untouched outside this repo.
- After End a person who is not on the list sees "Session ended" only.

## Out of scope

- A place to set the Jira address and links on ticket keys in the board. The address is stored in the session and carried into the next session, and the server accepts a request to set it, but the browser has no control for it and shows keys as plain text. The product owner decides this separately.
- Things the old app had that are left for later: hide and sort controls on the results, the 12-hour countdown banner, the distribution chart, a scale bar above the columns and a narrow-window layout. The old app had no way to reorder the queue by hand or rename columns, and neither does this.
- Showing the board from outside the room, sign-in based access and group-limited reports.
