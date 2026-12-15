# Protocol changes: Pointing Room (015)

Additions to the WebSocket JSON messages in `shared/protocol.ts`, plus one HTTP route. Existing messages are unchanged. Types are in [data-model.md](../data-model.md).

## Client to server

One message: `{ t: 'pointing', op, ... }`. The server checks and cleans it with `checkOp` (a fresh object with the known fields, or dropped), then applies it with the shared reducer for the sender's participant. The sender's room is the room they stand in on the server; the message never names a room.

| `op` | Fields | Who | Effect |
|---|---|---|---|
| `new` | `carry?: sessionId` | anyone not in a match, in a room with no live session; `carry` only the host of that ended session | creates a session; the sender is host and starts skipped |
| `start`, `end`, `discard` | | host (`end` and `discard` also an office admin) | start (needs one active person), end, or throw away a session that never started |
| `host` | `to: pid` | host | hand hosting over on purpose (also sets the original host) |
| `skipPerson` | `p: pid`, `skipped` | host | in or out of the rotation |
| `endTurn` | | the turn holder, or the host | the turn passes |
| `skipTask`, `stack`, `samples`, `jira` | `on` / `url` | host | skip the top ticket, stack mode, load the 30 sample tickets, set the Jira address (http or https, at most 2048) |
| `move` | `task`, `to: { column } \| { gap } \| { queue: true, index? }` | the turn holder (open floor: anyone not skipped) | place a ticket; a gap makes a column |
| `addTask` | `key`, `title`, `description?` | anyone on the list | add a ticket to the queue |
| `deleteTask`, `deleteTag` | `task` / `tag` | host | remove |
| `tag`, `newTag`, `comment` | `task`, `tag \| null`; `name`, `color`, `task?`; `text` | anyone on the list | set or clear a tag, create one (and apply it), comment |
| `detail` | `task` | anyone inside | ask for a ticket's description, extra fields and comments |
| `sync` | | anyone inside | ask for a fresh snapshot |
| `report` | `id` | someone who may open it | ask for an ended session's report |
| `scale`, `columnPoints` | `session`, `scale`; `session`, `column`, `points \| null` | host or original host of that ended session, within 12 h, inside the room | change the report |

- Every id matches `[a-z0-9-]{1,32}` (session ids are a lowercase uuid); `gap` and `index` are integers from 0 to 500; `points` an integer from 0 to 9999; text is cleaned of control characters and cut to its limit.
- Rate limits per member per minute: `edit` 90, `create` (new, addTask, newTag, samples) 15, `comment` 20, `sync` and `report` 6 together. A refusal for rate is shown at most once every 10 seconds.
- Refusal codes and plain-words texts are `REFUSAL_TEXT` in `shared/pointing.ts`: `not-in-room`, `rate`, `not-host`, `not-your-turn`, `not-top`, `not-started`, `ended`, `already-started`, `nobody-active`, `no-such-task`, `no-such-column`, `no-such-person`, `no-such-tag`, `task-cap`, `tag-cap`, `comment-cap`, `session-comment-cap`, `builtin-tag`, `guest-host`, `not-ended`, `not-listed`, `report-expired`, `no-session`, `live-session`, `no-report`.

## Server to client (only to connections inside the room, unless noted)

| Message | Meaning |
|---|---|
| `{ t: 'pointing', room: null }` | once, to someone who has just left the room |
| `{ t: 'pointing', room, roomName, me, seq, session }` | snapshot on entering, on being listed, and on `sync`; `me` is the reader's own pid or null until they join the list; `session` is null when the room has none |
| `{ t: 'pointingPatch', seq, patch }` | the changed parts of the view; a gap in `seq` is answered with `sync` |
| `{ t: 'pointingPast', past }` | per person: this room's ended sessions they may open, within 12 h (`id`, `endedAt`, `deleteAt`, tickets, points) |
| `{ t: 'pointingDetail', task, description, extra, comments }` | to the asker only |
| `{ t: 'pointingComment', task, comment }` | a new comment, to the room |
| `{ t: 'pointingReport', report, mayEdit? }` | an ended session's report to those who may open it; `mayEdit` is set per reader only for the host or original host within 12 h |
| `{ t: 'pointingRefused', code, text }` | to the sender only |
| `{ t: 'pointingNote', text }` | a plain line for everyone inside (host passed or back, a session discarded, the room is no longer a Pointing Room) |

- No message carries a member id. People are `pid`s and names; `player` ids in the view are tab ids already known to the browsers.
- Patches are not sent every second: turn time rides on `turnSince` and the browser's own clock.

## HTTP

`POST /api/pointing/import` with the session token from `welcome`: `{ rows: ImportRow[] }`, at most 100 rows and 1 MB, answered `{ added, skipped, truncated }`. Errors: 400 `bad-rows` / `too-many-rows`, 413 over the body limit, 429 `slow-down`, and a refusal code for no session, not the host or not in the room. Each row is clamped again by the server.

## Privacy (Principle III)

- The server decides who is inside from its own position data and sends nothing to anyone else; leaving sends `room: null` once.
- Reports go only to participants and admins who are inside; an outsider's request for an id gets the same refusal whether the report existed or not (an expired one is named only to someone allowed to ask).
- `tests/integration/ws-pointing-privacy.test.ts` has three contexts (inside, outside, inside another private room) and scans every frame of every client for every member id.
