# Feature Specification: Reservation board, easier to see

**Feature Branch**: `023-reservations-polish`

**Created**: 2026-12-22

**Status**: Implemented

**Input**: The team liked the free and in-use cards at the top of the Reservation board (specs/021-reservations, specs/022-reservations-page) but found the calendar below hard to read, and the cards showed no space between a name and "until".

## Context: what already exists

- One panel and one stylesheet draw the board in the office (R or the calendar button) and on the page `/reservations`, so both change together.
- A booking is saved as one app, a start on a whole hour and 1 to 24 hours. Cancelling any of its hours cancels that saved booking. The server is the only judge.
- The calendar drew a booking as tinted hour cells with the name over them.

## Clarifications

### Session 2026-12-22

- Q: What should change? → A: make the calendar blocks stand out more, give the whole board a tidy-up, fix the missing space on the cards, keep the cards' look, and lose no bookings.
- Q: Two bookings of the same person that touch look like two people. → A: show them as one box.
- Q: Box size? → A: the boxes a little flatter and the hour columns a little wider.
- Q: Hovering? → A: the hover on a free hour should fill its square and show the time, and hovering a booked box should still show the single hours in it.
- Q: Good to merge? → A: yes, after trying the final version.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See who has what at a glance (Priority: P1)

Each booking is one solid rounded box across its hours: mine in the accent blue and labelled "You", other people's in slate with their first name, the hours under the name. Touching bookings of one person on one app are one box. On the cards, the name and "until" have a space between them.

**Why this priority**: it is what was asked for.

**Independent Test**: book a few hours as two people, two of them back to back for one person: two colours, one box for the back-to-back pair, names and hours readable.

**Acceptance Scenarios**:

1. **Given** a booking of several hours, **When** I look at the board, **Then** it is one box with no hour lines through it, with the name and "9 AM – 4 PM".
2. **Given** a 1-hour booking, **Then** its box shows the name and the compact time ("10–11 AM").
3. **Given** a box that began before the first column, **Then** it says "until 4 PM", and its name and hours stay beside the app names while any useful part of it is on screen.
4. **Given** two people with the same first name, or a gap between two bookings, **Then** they stay two boxes.
5. **Given** a busy card, **Then** it reads "Jesse until 4 PM" with the space, and "until" is the end of the whole box.

---

### User Story 2 - Point at an hour and know what a click does (Priority: P2)

A free hour under the pointer shows a dashed box filling its square, with "+" and the hour it would book. A booked box under the pointer shows thin lines between its hours and an outline round the hour pointed at. On my box, the saved booking that a click would cancel lights up.

**Independent Test**: hover a free hour, then each hour of a joined box of mine and of someone else's box.

**Acceptance Scenarios**:

1. **Given** a free hour that can be booked, **When** I point at it, **Then** I see "+" and its time, which cannot be taken for a booking.
2. **Given** a joined box of mine, **When** I click one of its hours, **Then** only the saved booking under that hour is offered for cancelling, and the dialog says what stays booked.
3. **Given** the keyboard, **When** I move with the arrows, **Then** the focus ring and the hour outline follow; after a click with the pointer no ring is left behind.

---

### User Story 3 - A tidy board (Priority: P3)

"Today" is no longer written a third time beside the date, the "you have a booking" dot has its own place in each day pill, the columns that name a day are wider so "12 AM / Tomorrow" fits, past hours are dimmed quietly and the row lines are clearer.

**Independent Test**: look at the board at 1440x900, 1920x1080 and 1100x760.

---

### Edge Cases

- A booking that runs past the last column stops at the last column; its hours still give the real end.
- A one-column sliver of a longer booking shows the name only.
- In a half-hour time zone a single hour shows its start only ("10:30 AM").
- The hour before noon reads "11–12 PM" and the hour before midnight "11–12 AM": AM or PM is the end's.
- A finished box is shaded; a running one is not.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Each booking MUST be drawn as one solid box across its hours, at least 3:1 against the grid by fill or edge, with its words at least 4.5:1 on the fill; mine and other people's MUST differ.
- **FR-002**: Touching bookings on one app with the same owner and name MUST be drawn as one box. This MUST be for display only: what is saved, sent and cancelled stays each booking on its own.
- **FR-003**: A box MUST carry the name ("You" for mine) and its hours, and both MUST stay in view while the box scrolls under the app names.
- **FR-004**: The cells under a box MUST keep the pointer, the keyboard and the spoken labels. My cells MUST speak the hours of the saved booking that Enter would cancel.
- **FR-005**: The cancel dialog MUST name the hours that stay booked when the booking is part of a longer box, and MUST NOT also say "cancels the whole booking" then.
- **FR-006**: A hovered free hour MUST show "+" and its time; a hovered or keyboard-focused box MUST show its hour lines and one hour's outline.
- **FR-007**: The hour columns MUST be 66 px, and 78 px where they name a day.
- **FR-008**: Booking by click and drag, cancelling, the keyboard, **Mine** and redrawing MUST work as before, and saved bookings MUST NOT change.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Box edges stand out from the grid at 7.1:1 (mine) and 9.7:1 (others), and white text on the fills is 7.1:1 and 5.9:1 (browser run; `tests/unit/reservations.test.ts` holds the 3:1 and 4.5:1 floors).
- **SC-002**: Every busy card shows a 3 px gap between the name and "until" (browser run).
- **SC-003**: Cancelling one hour of a joined box removes only that saved booking, and a second person sees the same (browser run).
- **SC-004**: `npm run typecheck`, `npm run build` and the full suite (366 files, 5727 tests) pass.

## Assumptions

- **Not Gather behaviour, on purpose.** Gather has no booking board for shared team resources; this polishes the addition of specs/021-reservations. No Gather asset is used and no new art was drawn.
- **Look of the board only.** No change to the server, the shared rules, the messages or `data/reservations.json`, so no booking can be lost and rolling back needs nothing.
- **Checked in desktop Chromium only.**
