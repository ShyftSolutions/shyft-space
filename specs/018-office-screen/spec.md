# Feature Specification: The office screen

**Feature Branch**: `018-office-screen`

**Created**: 2026-12-15

**Status**: Implemented

**Input**: Redesign the screen around the office: one bar of controls at the bottom, a calm look close to Gather's instead of a game's, the small map away from the call controls, nothing that jumps around when a call or a share starts. Keep the office itself, its trees and the first-person world as they are.

## Context: what already exists

- Controls sat in several places: a top bar, floating buttons, a help line, and Share inside the call panel. A call or a share pushed the small map and the view switch around.
- Every feature behind those controls (proximity calls, private rooms, desks, sharing, the builder, the arena, the Pointing Room) exists and keeps its rules.

## Clarifications

### Session 2026-12-14

- Q: Which of the four mock-ups? → A: The one with the bar at the bottom, its Pointing board and its chat in a call; a look like Gather's, not a game's.
- Q: Trees and the first-person world? → A: As they are today.

### Session 2026-12-15

- Q: Is the second mock-up a go? → A: Yes, without a shared screen or Pointing board hung on an office wall.
- Q: When is your hearing circle shown in the map view? → A: Only when someone is near you.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - One bar for everything you press (Priority: P1)

One bar runs along the bottom in both views: your picture (Status), microphone, camera, Share screen, Chat, then Desk, character, Pets and plants and Arena, then Build, Admin (admins only) and Keys. Every button has a name and shows its key.

**Why this priority**: these are the controls people use all day, and they were spread over the screen.

**Independent Test**: join, find and use every control in the bar, switch view and find it in the same place.

**Acceptance Scenarios**:

1. **Given** either view, **When** the view is switched, **Then** the bar is in the same place with the same buttons.
2. **Given** keyboard focus on a bar button, **When** Enter or Space is pressed, **Then** only that button acts: chat does not open and the character does not jump.
3. **Given** sharing is not possible right now, **When** the person points at Share screen, **Then** the button is grey and says why.

### User Story 2 - Nothing moves when a call starts (Priority: P1)

The view switch stays at the top right, with the small map under it in first person. Side panels open on the right, one at a time. Calls, shares and notices have their own places.

**Why this priority**: the small map moving over the call controls was the main complaint.

**Independent Test**: start a call, a share and a side panel one after the other; the switch and the small map do not move.

**Acceptance Scenarios**:

1. **Given** first person with the small map, **When** a call and then a share start, **Then** the switch and the small map keep their places.
2. **Given** Status is open, **When** Keys is opened, **Then** Keys takes its place, and Esc closes it and returns focus to its button.

### User Story 3 - Know where you are and who is here (Priority: P2)

A chip at the top left names the area or room, with a lock and "Private" in a private room, and how many people are here. Clicking it opens the people list with Wave, Ring and Go to for each person.

**Why this priority**: people must be able to tell whether a conversation is private.

**Independent Test**: walk into a private room in each view and read the chip; open the list and use its three buttons.

**Acceptance Scenarios**:

1. **Given** a person walks into a private room, **When** they enter, **Then** the chip shows its name and the private mark.
2. **Given** a long name or a status text, **When** there is no room beside it, **Then** the three buttons stay together on one line under it.

### User Story 4 - A calm, readable look (Priority: P2)

Dark panels, one typeface, one accent colour, readable contrast, and pictures with names instead of emoji buttons. The page loads nothing from other sites.

**Why this priority**: the old look read as a game, not a place to work.

**Independent Test**: load the page with the network log open; every request goes to the office's own address.

**Acceptance Scenarios**:

1. **Given** a fresh load, **When** the page is ready, **Then** no request went to another site.
2. **Given** any text or mark in the overlay, **When** its contrast is computed, **Then** text is at least 4.5:1 and marks at least 3:1.

### User Story 5 - Chat and keys stay out of the way (Priority: P3)

Chat starts closed with its last two lines and an unread count. The Keys card opens by itself once per browser. One line above the bar shows the one hint that matters now.

**Why this priority**: useful, but not what people look at most.

**Independent Test**: receive three chat lines with the chat closed, then open it.

**Acceptance Scenarios**:

1. **Given** chat is closed, **When** three lines arrive, **Then** the last two show and the count reads 3; someone joining does not raise it.
2. **Given** the Keys card was closed once, **When** the page is loaded again, **Then** it stays closed.

### User Story 6 - The slim match bar and the Pointing board (Priority: P3)

During an arena match the bar holds microphone, camera, Leave match and Keys (the host also keeps Arena). The Pointing board sits between the chip and the hint line and never covers the bar.

**Why this priority**: both are special cases of the same layout.

**Independent Test**: play a match with two people; open the Pointing board in both views.

**Acceptance Scenarios**:

1. **Given** two players and one person watching, **When** the match starts, **Then** only the players get the slim bar.
2. **Given** the Pointing board is open, **When** the person turns the microphone on, **Then** the button is in reach and the board stays open.

### Edge Cases

- 1024x768 and 1280x600 with a call, a share, the chat, Status and a notice together: nothing overlaps; a side panel scrolls when it is taller than its room.
- A match is joined from build mode: build mode closes and the draft is kept.
- The browser blocks saved settings: the Keys card opens on each load until closed.
- Below about 660 px wide the bar does not fit. Phones get only the join screen, as before.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The controls MUST sit in one bar with the same place and order in both views; every button MUST have a name that assistive tools can read.
- **FR-002**: The bar MUST show only what the person may use now: Admin for admins, Build when building is allowed, the slim bar in a match.
- **FR-003**: A call, a share, a notice or a panel MUST NOT move the view switch or the small map.
- **FR-004**: At most one side panel MUST be open; Esc MUST close it and return focus to its button.
- **FR-005**: The chip MUST name the place and mark a private room in both views.
- **FR-006**: A key pressed on a focused control MUST act on that control only. Tab MUST move focus; V alone switches the view.
- **FR-007**: The page MUST load its typeface and everything else from the office's own address.
- **FR-008**: Text MUST have a contrast of at least 4.5:1, and marks and focus rings at least 3:1.
- **FR-009**: Who can see, hear or share with whom MUST stay the server's decision; this feature changes no such rule.
- **FR-010**: This feature MUST NOT change how the first-person world is drawn. (Its room light and floor shadows are separate work that was merged together with this one.)

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: At six window sizes, in every place and with every panel, the layout check finds no new overlap, covered control or piece off the page.
- **SC-002**: The view switch and the small map move 0 px when a call, a share or a notice starts.
- **SC-003**: A page load makes 0 requests to other sites.
- **SC-004**: The client keeps 60 frames a second in both views, with 95 of 100 frames drawn within 17.3 ms.

## Assumptions

- Deviations from Gather, on purpose: the bar floats and is not full width; the frame is dark; the people list opens from the place chip; there is no device picker beside the microphone; the match bar has no Gather equivalent.
- Chat tabs, direct messages and a new layout for call tiles are separate work.
- Phones are not a target.
