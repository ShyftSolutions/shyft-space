# Research: Reservation board (021)

## R1. Gather parity (Principle I)

| Question | Finding | Status |
|---|---|---|
| Does Gather have a board for booking shared team resources? | No such board known; its calendar features show meetings from outside calendars. | **inferred** |

- **Decision**: an original addition, named in the spec's Assumptions; no Gather asset is used.

## R2. What the old app had and what is kept

The team's small separate app offers six boxes, blocks of whole hours up to 14 days ahead, an overnight block as one booking, owner-only cancel of the whole block, and a notes-free card. Kept: the six boxes, whole hours, 14 days, overnight blocks, owner-only whole-block cancel, first-name display (an address is cut at "@"). Not kept: its database, its 7-day keep of ended bookings (the user asked for ended ones to be deleted), single-hour cancel.

## R3. Time

The old app used the server's local day. In the office people sit in different zones and the page already runs on the office clock (`welcome.now`), so slots are whole UTC hours, the server only checks hours against the running UTC hour (one day lenient on the far end), and the page draws local days. Tested around a clock change (23 and 25 slots) and in a half-hour zone (Asia/Kolkata) and a quarter-hour zone (Kathmandu).

## R4. Who owns a booking

The member id (a UUID) owns it, never the name: two people called Jesse cannot cancel each other's bookings. The id is already on the wire for every player. With sign-in off a member id is as strong as a desk claim; with sign-in on it is the account's (both sign-ins give a UUID, so the load check drops no real booking).

## R5. Choices that were not asked of the user

| Choice | Pick | Why it can still flip |
|---|---|---|
| Setting name | `RESERVATION_APPS` (`APPS` is ambiguous next to the other settings) | a rename and a README line |
| Guests | view only | their id changes each visit; a signed-in office has none |
| Newer file after a rollback | left untouched, read-only for the run | one rule in the store |
| `RESERVATION_APPS=off` | no board, no button, no file | other offices should not show Shyft's boxes |
| Half-hour zones | slots start at :30 and labels show minutes | wording only |
| Chip wording | a ladder from "Jesse until tomorrow 12 PM" to "Busy until Tue 12 PM", the name given up before a time is cut | wording only |
| Booking ids | made by the server (`randomUUID`); the page matches answers with its own `req` | internal |
| Removed box | its bookings stay in the file, are not shown, run out as usual | internal |
| Unreadable file | moved aside as `reservations.unreadable-<ms>.json` and kept for the admin (backups already skip it) | internal |

## R6. Left for after the user has used it

No cap per person; no fsync before answering; no admin cancel (the README tells how to remove one booking by hand with the office stopped).
