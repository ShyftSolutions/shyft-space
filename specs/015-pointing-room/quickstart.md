# Quickstart: Pointing Room (015)

## Setup

```bash
npm install
npm test            # includes the pointing unit and integration tests
npm run dev         # open http://localhost:5173 in three windows: Ana, Ben, and Walt in a private window
```

Each window needs its own browser identity (a private window gets one). Meeting Room B is a Pointing Room in a new office; with a saved layout, a builder ticks it first (US7). Walt stays in the lobby.

## US1: size a backlog together

1. Ana and Ben walk into Meeting Room B. After 3 seconds both are on the list. Ana presses the cue (or **P**), then **New session** and **Load sample tickets**, then **Start**.
2. Ana starts out of the rotation, so it is Ben's turn. Ben drags the top ticket to the right of the first column (a new column appears), then presses **End turn**. Both boards match.
3. Ana presses **Skip turn** and Ben drops a ticket on the existing column, then one back to the queue. Walt sees no cue and no board; his browser's console shows no pointing frame.
4. Ben presses **V**: the view changes, the board and the call stay. Ben walks out: after 10 seconds his name is grey and the turn moves on; back in, he has his old place.
5. Import: Ana (new session) presses **Import CSV** and picks a Jira export of 500 rows: the preview lists them, **Select all**, **Import**: "Imported 500 of 500". A file without a title column shows an error.

## US2: end and read the results

1. Continue US1, size five tickets, Ana presses **End session** twice (confirm). Both boards turn into the same results.
2. Ana changes the scale to Powers of 2 and the last column to 20: Ben's totals change; Ben has no edit field.
3. Ana: **Export CSV** (`ID,Title,Column,Points,Tag`, one row per sized ticket) and **Copy** (paste shows `KEY  Title  points` lines and a total).

## US3: tags and comments

1. Ben opens a ticket, tags it Blocked, comments "needs API". Ana's card shows the tag and a count of 1; she opens it and reads the comment.
2. Ben makes a custom tag "Spike" (purple); Ana (host) deletes it.

## US4: host controls and hand-off

1. Ana skips Ben from the rotation, turns stack mode off, skips the top ticket. Ben and Cara see none of the host buttons.
2. Ana walks out for 2 minutes: Ben, whose turn it is, gets the host buttons and a line saying why. Ana walks back in: after 3 seconds she has them again and Ben's are gone.
3. Ana presses **Make host** for Ben: Ben keeps hosting when Ana leaves and returns.
4. Before Start, Ana presses **Discard** twice: both boards go back to "No session yet" and no report exists.

## US5: turn time

1. Ben holds his turn 30 seconds and presses **End turn**: both screens show about 0:30 next to Ben. During Ana's turn her time counts up on both.
2. Ben walks out mid-turn: his time stops at once. Reload Ben's page: totals are unchanged. Open the browser's network tab: no message each second.
3. With the board open and two people inside, the call is one row of small tiles under 80 px tall, and the board starts 8 px below it. Alone, there is no row.

## US6: recent sessions and carrying on

1. End a session with 4 tickets queued: Ana sees **New session with 4 tickets left**, Ben does not. Ana presses it: both see a new session whose queue holds those 4 with their tags.
2. Ben walks out and back in: he sees the results again. **Recent sessions** lists the ended session; **Open** shows it and **Close** brings the board back.
3. Restart the server (`Ctrl-C`, `npm run dev`): the live session or the ended report is still there. Walt, who never took part, sees no entry.

## US7: tick a room

1. As an admin (`?admin=<token>`), open build mode, Rooms tab: tick **Pointing Room** on the Library and publish. The diamond and tint show in top-down and first person. Tick **Jam Room** too: the box is greyed.
2. Untick it during a session: people inside see "no longer a Pointing Room" and the results stay on screen with **Close** and no New session.

## Edge checks

- A guest (a window with no member id) can drag on their turn and has no **New session**.
- A second tab of Ben in the room is one name in the list, and both boards are live.
- A file dropped on the page by someone who is not the host explains why and the tab does not navigate.
- With a session of 500 tickets and the board open, the frame rate stays at 60 in both views.
- Load check: `npm run bots -- --count 25 --groups 5x5 --door meet-b` (it starts its own server, builds its own Pointing Room, imports 500 tickets and walks bots in and out). The presence tick stays within 20 ms.
