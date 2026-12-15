# Research: Pointing Room (015)

## R1. Gather parity (Principle I)

| Question | Finding | Status |
|---|---|---|
| Does Gather have a team sizing or planning-poker board in a room? | None known. | **unknown** |
| Does Gather open a shared activity as an overlay over the map? | Its embedded-website objects open a page over the space. | **inferred** |

- **Decision**: treat the Pointing Room as an original feature, like Jam Mode (specs/011-jam-mode, R1). The behaviour to match is the team's own Relative Pointing app. If a capture of Gather ever shows a sizing board, add it here and revisit the spec's Assumptions.

## R2. How to bring Relative Pointing in

| Option | For | Against |
|---|---|---|
| **A. Rebuild natively as a room mode** (chosen) | One server, one identity; privacy enforced where calls already are; fixes the old app's missing checks; real-time push instead of polling | Biggest build: the old client's drag and drop, modals and results redone in plain DOM |
| B. Embed the old app in a frame, fed an identity token | Fastest to "everything works" | Brings Vue, Pinia, Tailwind, a drag library, a CSV library, Express and SQLite (a native module); two data models; its open endpoints stay open; room privacy cannot be enforced; breaks Principle V |
| C. Port its server rules, keep its Vue client in a frame | Fixes server authority | Still a UI framework and a second client stack |

- **Decision**: A, as the user asked ("rebuild it but notice how it did things and its purpose"). A **flag on any room** (like `jam`) rather than a dedicated room kind, so any meeting room can host it and one place decides what a room is.
- **No new dependency**: a hand-written RFC 4180 reader and writer (about 100 lines, pure, tested) replaces the old app's CSV library; drag and drop uses Pointer Events (the builder already does) plus **Move to** buttons for keyboard and first person; the browser's own file drop is kept only for dropping a CSV.

## R3. What the old app did (the parity list)

The old app's behaviour was traced end to end and every item was kept, changed on purpose (see the spec's Assumptions) or left out with a reason.

- **Session**: owner is the first participant and starts out of the rotation; built-in tags seeded; start (owner, once, needs one active person) gives the turn to the first active person by join order and the top ticket is placed in a first column; end (owner, confirmed) sets Fibonacci points by column order; unended sessions are deleted after 15 minutes without activity; ended ones 12 hours after the end.
- **Turns**: rotation by join order minus skipped; End turn by the holder or the owner; skipping the holder advances the turn; all skipped means no turn; once the queue is empty the turn rule drops ("open floor"); the old app never moved a turn or the owner when someone went offline.
- **Stack mode**: the top ticket is the only one that can be picked up; Skip task sends the top ticket to the bottom.
- **Board**: no default columns; a drop zone before, between and after columns makes a new one with an order between its neighbours; a column left empty is removed; headings are Fibonacci by position; the last-pointed card is highlighted; the queue floats over the board; a keyboard alternative (**Move to**) exists in the ticket details.
- **Tickets**: Jira (Issue key, Summary, Description, Issue Type, Priority, Status) and Linear (ID, Title, Description, Status, Priority, Estimate, Labels, Project, Assignee) CSVs, a preview with per-row checkboxes, limits 50 / 500 / 5000; manual add; delete; a card with key, title, tag, comment count and a Jira link; a details dialog.
- **Tags and comments**: one tag per ticket, three built-in, custom ones with a name and one of 8 colours; comments up to 5000 characters.
- **Report**: duration, total points, tickets pointed, participants; four scales; per-column and per-ticket hide toggles (browser only); tickets left; Export CSV (`ID,Title,Column,Points,Tag`); a retention banner.
- **Looks**: presence by polling every 2 seconds, offline after 15; identicon avatars; a sand timer, snow and a dark/light switch (left out, see the spec).
- **Missing checks fixed here**: the old server did not check who may change the skip list, stack mode, the Jira address, columns, tags, skip-top, delete or CSV upload, and trusted the browser for names, user ids and column ids.

## R4. Identity and privacy

- A member is a browser identity (a UUID kept by the browser, sent when joining; invalid or missing means a guest). The name is the office name. Several tabs are one member.
- Inside a session a person is an opaque key `p1`, `p2`, ... so no member id ever travels in a board message. Host-only requests are bound to the connection's member id. The server already sends member ids to browsers elsewhere (a known weakness outside this feature), so pointing must not add leaks.
- When sign-in lands, the member id becomes the signed-in subject and reports keep a name snapshot, so nothing here has to change.
- **Decision**: the board is sent only to connections whose server position is inside the room and who are not in an Arena match (a membership worked out on the server from the position, like Jam). A report is sent only to people who were on the list and to admins. Both tested with three browser contexts: inside, outside, and in another private room.

## R5. Rules are pure, the engine is thin

- **Decision**: all rules live in `shared/pointing*.ts` as pure functions around one reducer (`applyOp(session, actor, op, now)`); nothing there reads the clock or mints a uuid. `server/pointing.ts` works out who is in which room, runs the reducer, keeps the timers, saves files and sends. This matches the Arena and Jam split and makes the whole rule set unit-testable, which is where most of the 1,900 tests are.
- **Decision**: board changes travel as patches (`diffView`) after a first snapshot; a sequence number lets a browser notice a gap and ask for a `sync` (6 a minute). The big part of a snapshot (the ticket list text) is built once per change and reused. Descriptions and comments travel only on request.

## R6. Imports go over HTTP

- Inbound WebSocket frames are capped at 64 KiB, so a CSV cannot travel there. **Decision**: the browser parses the file for its preview, clamps each row, and sends at most 100 rows and 1 MB per part to `POST /api/pointing/import` with the session token from `welcome`; the server clamps every row again and caps the session at 500 tickets. 40 parts a minute per member.

## R7. Saved state

- **Decision**: one JSON file per session in `data/pointing/<sessionId>.json`, written to a temporary file and renamed, debounced and flushed on close, with `v: 1`. A file that cannot be read is renamed aside and deleted after 12 hours; a file of a newer version is left untouched with one warning and the server still starts (unlike the desk-claim state, which refuses newer files); ended sessions are deleted 12 hours after End. On start every participant is "away since load time"; the turn that was running at a crash is not counted.
- `Room.pointing` is an additive layout field (like `jam`); no format bump. An older build drops the field and loses only the ticks.

## R8. Host passing and returning

- **Decision** (the user's words: give it to the first person in turn; the host can get it back on return): away means out of the room. After 2 minutes out, hosting passes to the person whose turn it is, else the next present non-guest in turn order, else the first present skipped non-guest. `hostHome` keeps the original host, who gets the powers back after 3 seconds back inside, unless they handed over on purpose (which also moves `hostHome`). The 2-minute delay is an assumption: the user named none.

## R9. Turn time

- **Decision**: one `turnClock` runs at the server's commit points (every change it saves, End, and an unticked room), not inside each rule, because missing one path is the main risk. It adds the running segment to the holder's `turnMs`. The view carries `turnSince` so browsers count up on their own clock offset; there is no per-second message. The turn running at a crash is dropped on load. Ranking in the results is by total turn time, most first, ties by name.

## R10. Results in place

- **Decision**: the board turns into the results where it stands; the report arrives as a message carrying its session id and replaces only a report of the same id, so an old report never covers a new session. `mayEdit` rides on the report message per reader. **New session with the tickets left** carries the newest ended session's queue (same room, within 12 hours, no live session, sent by that session's host), copying text, Jira address and tags; never columns, placement or comments. Walking back in after End asks for the newest report once per visit.

## R11. The call while the board is open

- **Decision**: the call panel gets a compact mode: one row of tiles 112 by 63, under 80 px tall, hidden when alone; the board sits 8 px under it. The board fills the page and is fully opaque; what it covers (the chat, the people list, the Build button) is inert. Panels opened from the top-right stay above it, and **Esc** closes the top-most thing first.

## R12. Performance

- Snapshot at the caps (500 tickets, every field at its limit, no description): about 418 KB, sent only on entry, a new session or a `sync`. Presence runs on the 1-second tick and on the last person leaving; at 25 bots with a Pointing Room the pointing tick measured 0.33 ms and the group links 1.38 ms against a 20 ms budget. With 500 tickets and the board open the page held 60 frames per second in both views.
