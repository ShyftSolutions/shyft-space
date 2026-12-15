# Data Model: Pointing Room (015)

Types are in `shared/pointing.ts` (session, limits, ops), `shared/pointing-view.ts` (what a browser gets), `shared/pointing-report.ts` (reports) and `shared/pointing-csv.ts` (import rows). Times are epoch milliseconds on the server's clock.

## Layout

| Field | Type | Meaning |
|---|---|---|
| `Room.pointing?` | `true` | The room hosts a session. Additive; `normalizeLayout` keeps only `true`. A room with `jam` and `pointing` both set is a publish problem. |

## Session (saved as `data/pointing/<id>.json`, `v: 1`)

| Field | Type | Notes |
|---|---|---|
| `v` | `1` | File version. A larger value is skipped and left untouched. |
| `id` | uuid | Minted by the server. |
| `roomId`, `roomName` | string | The room it belongs to. |
| `host`, `hostHome` | pid | Current host; the original host (changed only by an intended hand-over). |
| `createdAt`, `startedAt?`, `endedAt?`, `emptySince?` | ms | Lifecycle; `emptySince` drives the 15-minute idle end. |
| `turn` | pid or null | Whose turn it is. |
| `turnSince?` | ms | Set only while someone's clock runs; dropped on load. |
| `stackMode` | boolean | Only the top ticket can be picked up. |
| `scale` | `fibonacci` / `powers_of_2` / `tshirt` / `linear` | Report points by column position. |
| `jiraBase` | string | An http or https address of at most 2048 characters, or empty. Carried into the next session. |
| `next` | number | Counter for every id the session mints (`p1`, `t1`, `c1`, `g1`, `m1`). |
| `participants[]` | see below | In join order. |
| `tasks[]`, `columns[]`, `tags[]`, `comments[]` | see below | |

### Participant

`pid`, `member` (office member id; **server only**), `name`, `guest`, `joinedAt`, `skipped`, `awaySince?`, `turnMs?` (total turn time, absent means 0).

### Ticket

`id`, `key` (at most 50, duplicates allowed), `title` (500), `description` (5000), `issueType` / `status` / `priority` (50 each), `extra { estimate (20), project (100), assignee (100) }`, `column` (a column id, or null while queued), `order` (queue place), `by?` and `at?` (who placed it last, and when), `tag?`.

### Column, Tag, Comment

- **Column**: `id`, `order` (a number between neighbours), `points?` (the host's own value for this column).
- **Tag**: `id`, `name` (50), `color` (yellow, green, red, blue, purple, orange, pink, cyan), `builtin`. Built-ins: Ready for Dev (green, the default of every new ticket), Needs Updates (yellow), Blocked (red). Up to 20 custom tags.
- **Comment**: `id`, `task`, `by` (pid), `name` (the writer's office name at the time), `text` (5000), `at`. Up to 50 per ticket and 1000 per session.

## Limits and timings

| Constant | Value |
|---|---|
| tickets per session | 500 |
| import part | 100 rows and 1,000,000 bytes; 40 parts a minute per member |
| points typed by the host | 0 to 9999 |
| `AWAY_TURN_MS` | 10 s out of the room, then the turn passes |
| `HOST_AWAY_MS` | 2 min out of the room, then hosting passes |
| `JOIN_DWELL_MS` | 3 s inside before joining the list |
| `IDLE_END_MS` | 15 min empty, then a started session ends (report kept) and an unstarted one is dropped |
| `RETENTION_MS` | 12 h after End, then the session file and report go |

## What a browser gets (`PointingView`)

- `head`: `id`, `roomName`, `host`, `hostHome`, `turn`, `lastPlaced`, `createdAt`, `startedAt?`, `endedAt?`, `turnSince?`, `stackMode`, `scale`, `jiraBase`.
- `participants[]`: `pid`, `name` (made unique: "Sam", "Sam (2)"), `guest`, `skipped`, `away`, `player?` (a player id of one of their tabs inside the room, for the avatar), `turnMs?` (omitted at 0).
- `columns[]`, `tags[]`, and `tasks[]` without description or extra, plus a comment count.
- Never: member ids, descriptions, comments (those come on request).

## Report (`PointingReport`)

`id` (the session's), `roomName`, `createdAt`, `endedAt`, `deleteAt`, `scale`, `stats { durationMs (Start to End; created to End if never started), totalPoints, tasksPointed, participants }`, `columns[] { id, label, points, tasks }`, `tasks[] { id, key, title, column, label, points, by?, tag, comments[], jira }`, `queue[]` (tickets left), `people[] { pid, name, turnMs, placed }`.

- Points of a column are the host's own value or the scale's value for its position (Fibonacci keeps growing past 89).
- Built from the session each time; sessions saved before turn time was counted give 0.

## CSV formats

- **Import**: Jira columns `Issue key` / `Key`, `Summary` / `Title`, `Description`, `Issue Type` / `Type`, `Priority`, `Status`. Linear (an ID or Identifier and a Title, plus Labels, Estimate, Project or a Cycle column): `ID`, `Title`, `Description`, `Status`, `Priority`, `Estimate`, `Labels` (as issue type), `Project`, `Assignee`. A missing key becomes `TASK-<row>`; a row without a title is skipped and counted. Duplicate headers keep the first column. BOM, CRLF and LF, quotes, doubled quotes and line breaks inside cells are read.
- **Export**: `ID,Title,Column,Points,Tag`, one row per visible sized ticket, CRLF line ends, cells quoted when they hold a comma, quote or line break, and a cell starting with `=`, `+`, `-` or `@` prefixed with `'`. File name `<room>-<date>-report.csv`. No turn time.
- **Copy**: `KEY  Title  points` per ticket, then `Total  N tickets  M points`.

## State changes

```
(none) --new--> setup --start--> running --end / empty 15 min--> ended --12 h--> gone
setup --discard / empty 15 min / room unticked--> gone
running --room unticked--> ended (report kept)
```
