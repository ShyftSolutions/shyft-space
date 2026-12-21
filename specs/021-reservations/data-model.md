# Data Model: Reservation board (021)

One new saved file. Nothing is added to the world model, the map or `office-state.json`.

## `data/reservations.json`

`{ "v": 1, "bookings": [ Booking, ... ] }`, written beside itself (`reservations.json.tmp`) and renamed on every change, before the request is answered. Rolling back is safe: an older build ignores the file; deleting the file clears the board.

### Booking

| Field | Type | Rule |
|---|---|---|
| `id` | string | made by the server (a UUID); a saved one holds only letters, digits, `-` and `_`, 1 to 40 characters |
| `app` | string | a box id: 1 to 32 characters; a booking whose box is no longer in `RESERVATION_APPS` is kept, not shown, and runs out |
| `name` | string | the owner's first name (cleaned, never empty); a nameless account reads "Colleague" |
| `owner` | string | the owner's member id (a UUID); the only thing that may cancel it |
| `start` | integer | epoch milliseconds, a whole UTC hour |
| `hours` | integer | 1 to 24; the block ends at `start + hours` hours |

There is no other field: no note, no description, no ticket. A field not listed is dropped when read.

### Load rules (`server/reservations.ts`)

- A leftover `reservations.json.tmp` is removed.
- No file: an empty board. A file that does not parse, has the wrong shape or a `v` that is not a positive whole number: moved aside as `reservations.unreadable-<ms>.json` (kept for the admin; backups skip it), one warning, an empty board.
- `v` above 1 (written by a newer build) or a file that cannot be opened: left untouched, one warning, and the board is read-only for the run (a newer file is shown as far as it can be read; one that cannot be opened shows nothing).
- Each entry must pass the rules a live request is held to; a bad entry, a repeated id or an entry that overlaps a kept one on the same box is skipped (one warning for all of them; it is gone from the file at the next save).
- Bookings that have ended (`start + hours` at or before now) are dropped and the file is rewritten; the sweep does the same every minute.

## The setting

`RESERVATION_APPS`: unset or blank is `vw_1:VW Box 1,vw_2:VW Box 2,vw_3:VW Box 3,vw_4:VW Box 4,ogc_services:OGC Services,shredder:Shredder`; `off` (any case) turns the board off; otherwise 1 to 12 `id:Name` pairs, ids of 1 to 32 lower-case letters, digits or underscores used once, names of 1 to 40 printable characters. Read at start.

## In the browser

Nothing is stored. The list comes in `welcome` and is patched by each message.
