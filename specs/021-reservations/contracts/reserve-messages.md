# Contract: the reservation messages (021)

Types are in `shared/protocol.ts`; the checks are `readReserve` in `shared/reservations.ts` and the handler in `server/app.ts`. Nothing here is sent when the server has the board turned off, except the answer `off` to a request.

## Client to server

| Message | Fields | Meaning |
|---|---|---|
| `{t:'reserve', op:'book', app, start, hours, req}` | `app` a box id (1 to 32 characters); `start` epoch milliseconds, a whole UTC hour; `hours` 1 to 24; `req` a whole number 0 to 2^31 - 1 | book a block |
| `{t:'reserve', op:'cancel', id, req}` | `id` a booking id (1 to 40 characters) | cancel your own whole block |

`req` is the sender's own number for the request; it comes back in the answer. Any other field is dropped. A frame that does not fit these shapes is dropped without an answer; one that fits is always answered.

## Server to client

| Message | Fields | Sent to | Meaning |
|---|---|---|---|
| `welcome.reservations` | `{apps, bookings, me, readOnly?}` | the joining connection | `apps` the boxes; `bookings` as below; `me` the first name this connection books as, or `null` for a guest; `readOnly: true` when the saved file is from a newer version. Absent when the board is off |
| `{t:'reservation', booking}` | one booking | everyone | a new booking |
| `{t:'reservationsGone', ids}` | booking ids | everyone | cancelled, or ended |
| `{t:'reserveResult', req, ok:true, id}` | the booking's id (book) or the cancelled id | the sender | done |
| `{t:'reserveResult', req, ok:false, code, conflict?}` | `conflict` is the booking that holds the hours, with `code` `conflict` | the sender | refused |

A booking on the wire is `{id, app, name, start, hours, owner}`: a first name and the owner's member id (public to everyone already), and nothing else. No email, no full name, no note.

## Refusal codes

| Code | When |
|---|---|
| `app` | the box is not in the list |
| `hours` | not a whole number from 1 to 24 |
| `past` | the start is not a whole hour, or is before the running hour |
| `horizon` | the block ends more than 15 days after the running hour (the page keeps to its own 14) |
| `conflict` | an hour of the block is held by another booking of that box; `conflict` names it |
| `gone` | the booking to cancel does not exist (cancelled or ended) |
| `not-yours` | the booking belongs to another member id |
| `guest` | the connection has no saved member id |
| `read-only` | the saved file is from a newer version, or could not be opened |
| `off` | the server has the board turned off |
| `limit` | more than 30 requests in a minute from this member (kept across reconnects) |

The order is limit, off, guest, read-only, then the rules. The page words every code in the viewer's own zone; one more, `offline`, exists only in the page (no answer in 5 seconds, or the connection dropped).

## Order of events

For a book: check, insert, save, then `reservation` to everyone, then `reserveResult` to the sender. For a cancel: check, remove, save, then `reservationsGone` to everyone, then `reserveResult`. All of it in one turn of the server, so two overlapping books cannot both be accepted. A client therefore sees the broadcast before its own answer and must not rely on the opposite order.
