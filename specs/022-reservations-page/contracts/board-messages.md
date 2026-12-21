# Contract: the board page's messages (022)

Types are in `shared/protocol.ts`; the identity rule is `boardIdentity` in `server/board.ts` and the handling is in `server/app.ts`. The reserve messages themselves (`reserve`, `reserveResult`, `reservation`, `reservationsGone`, and the board's shape) are unchanged and described in `specs/021-reservations/contracts/reserve-messages.md`.

## Client to server

| Message | Fields | Meaning |
|---|---|---|
| `{t:'board', memberId?, name?}` | `memberId` a UUID, `name` a name; both read **only with sign-in off** | the first message of a board-only page, instead of `join` |
| `{t:'reserve', ...}` | as in 021 | book or cancel, from a board connection too |

With sign-in on (portal or provider) the fields are not read at all: the owner and name are the connection's account.

## Server to client

| Message | Fields | Sent to | Meaning |
|---|---|---|---|
| `{t:'boardWelcome', now, memberId, reservations?}` | `now` the office clock in ms; `memberId` the id this connection books as, or `null` for a guest; `reservations` the board as in `welcome.reservations` (absent when the board is off) | the board connection | the answer to `board`, sent once |
| `{t:'reservation', booking}`, `{t:'reservationsGone', ids}` | as in 021 | every office connection and every board connection | a new booking; cancelled or ended bookings |
| `{t:'reserveResult', req, ...}` | as in 021 | the sender | the answer to its `reserve` |

A board connection is sent nothing else: no presence, positions, People, chat, desks, pets, shares, ink, call or ICE messages, layout, arena, jam or pointing.

## Who the connection is

| Sign-in | Connection | Owner and name |
|---|---|---|
| portal or provider | has an account | the account's member id and first name; the hello is ignored |
| portal or provider | no account | refused: the request is answered as the office's (401), or the socket is closed with 4401 |
| off | hello with a UUID `memberId` | that id lower-cased, and the cleaned `name` |
| off | no or a bad `memberId` | a guest for this connection: may look, `reserve` is refused with `guest`, `boardWelcome.memberId` is `null` |

## What a board connection may send

Only `reserve`. `join` and a second `board` are dropped; anything else is dropped; `reserve` before `board` is dropped. A `board` on a connection that already joined is ignored. The per-second flood line applies with a key of its own, and the 30 requests a minute are kept per member, shared with the member's office connections.

## Order and cleanup

The first message decides the kind and cannot change it. When the connection closes, the server removes it from the board list and forgets its flood keys; a sign-out or the day-old sign-in limit closes it with 4401 like an office connection.
