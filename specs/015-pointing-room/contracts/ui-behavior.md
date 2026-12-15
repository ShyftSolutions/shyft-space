# UI behavior: Pointing Room (015)

The board is one HTML layer over either view. It is built with plain DOM in `src/pointing/`, driven by what the server sends, and holds no rule of its own: what a person may do comes from shared view rules (`shared/pointing-view.ts`) that the server also uses.

## Opening and closing

- A cue at the bottom left shows in a Pointing Room (with the session's state). **P** or the cue opens the board; **Esc**, **P** or **✕** closes it.
- Open: walking keys do nothing and typing never moves the person; **V** switches the view, **M** and **C** still switch mic and camera. The board fills the page under the call panel, fully opaque. What it covers (chat, people list, Build button) is inert; the call panel and the top-right buttons stay on top and usable; **Esc** closes the top-most open panel before the board.
- A screen share folds to one line in the call panel ("Ana is sharing · Show"); **Show** closes the board and brings the share back.
- Walking out closes the board, except in the second after the room stopped being a Pointing Room, when the session's results stay read-only with **Close**.

## Call strip

- While the board is open the call panel is one row of small tiles (112 by 63), under 80 px tall at every width; alone in the room there is no row. Closing the board brings the normal panel back with the same video elements.

## Board states

| State | What shows |
|---|---|
| no session | "No session yet" and **New session** (hidden for guests) |
| not started | header, people, the host's buttons (Load sample tickets, Add ticket, Import CSV, Start, Discard with a second click), the queue |
| running | header with the turn, banners ("Your turn", "Open floor"), people with turn time, columns and the queue, **End turn**, host buttons (Skip turn, Skip ticket, stack mode, Make host, End session with a second click) |
| results (after End, or **Open** from Recent sessions) | totals, columns with tickets and points, tickets left, a small turn-time list; **Export CSV**, **Copy** and **New session** (with N tickets left for the host) directly under the totals; the host's scale and points fields; **Close** back to the board |

- Not-listed people (the first 3 seconds, or a late arrival to a running session) can read, but their other buttons answer "You join the session after 3 seconds in the room".
- A turn holder sees the top queue ticket highlighted and the others dimmed (stack mode); the last-placed ticket keeps a plain outline for everyone.

## Dragging and keyboard

- Pointer Events drag a card to a column, a gap (which shows a drop mark and makes a column), or the queue panel; the columns scroll only while the pointer is over them. A move shows "placing..." until the server answers; a refusal shows its words and the card stays.
- **Tab** stays inside the board and its dialogs; the ticket details trap Tab and **Esc** in one of its fields closes the details. **Move to** buttons in the details place a ticket without dragging.

## Import

- **Import CSV** or a file dropped anywhere on the page shows a preview (format, rows, a checkbox each, rows without a title left out, "Only the first N fit" when the session is nearly full) and sends rows in parts, stopping if the board closes or the room goes. A file dropped by someone who cannot import says why and the tab never opens the file.

## Accessibility

- The board is a dialog labelled "Pointing board"; icon-only controls have labels; dragging has the **Move to** alternative; nothing relies on colour alone (tags have names); no animation.
