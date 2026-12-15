# Implementation Plan: Deploying the office

**Branch**: `017-deploying` | **Date**: 2026-12-15 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/017-deploying/spec.md`

## Summary

The person who runs the office can build one image, start it from environment settings, stop and restart it without losing saved work, give calls a relay with logins that renew themselves, make and prove a backup, and put it behind an https address with the usual safety headers and connection limits.

- Everything is optional and defaults to today's behaviour, so the zero-infrastructure path of Principle V is unchanged: `npm install && npm run dev` still starts a full office, and the image, the relay and the backups are additions.
- The new rules are small pure modules (settings, client address, start line and log names, safety headers, relay logins, backup copy and check) with unit tests; the server and the entry point only wire them.
- Built and merged in five parts, in this order: the deploy setup (settings, probes, graceful stop, image, README), the call relay (logins in the welcome), backups, the relay refresh (the one protocol message and the page change), and day-one hardening (headers, socket limits, the admin key).

**Technical approach and the decisions behind it** (there is no separate research note):
- **One settings module.** `server/config.ts` turns the environment into one record or a list of plain errors; `server/index.ts` stops with one line (exit 1). Errors never repeat a secret or a value that failed as a URL, because those could hold a password. The names reserved for sign-in are not read (a test keeps it so).
- **Probes before every route.** `/health` and `/ready` are matched ahead of the page fallback, which answers any path. `/health` reads memory only; `/ready` turns 503 when `draining` is set, the first line of the stop.
- **Stop order.** Refuse new work, save (as it always ran), send close code 1012 so pages reconnect to the next process, wait at most 2 seconds, then cut what is left, including HTTP requests held open. The entry point installs its signal handlers before anything else (as process 1 in a container an unhandled signal is ignored) and ends the process after 10 seconds whatever happens. An API write whose body arrives after the stop began is refused after the body is read, not only when it starts.
- **One running copy.** Calls being set up, Pointing Rooms and the arena live in the one process, so a rolling update would split the office; the README says replace, don't overlap.
- **`TRUST_PROXY` for rate limits only.** `X-Forwarded-For` is read from the right, skipping trusted hops, and only when the peer is trusted. It decides the key of two limits (character lookups and open connections) and never a permission.
- **The image runs the server with `tsx`**, as `npm start` does: no second way to run the server and no new dependency. The build stage runs only `vite build` (`tsc` also covers tests and tools and stays the merge gate). `TSX_DISABLE_CACHE=1` lets it run with a read-only root. No `HEALTHCHECK`: the platform probes `/ready`.
- **Relay logins from a shared secret.** coturn's `use-auth-secret` scheme with `node:crypto`: name `<expiry>:<tag>`, password the base64 HMAC-SHA1 of the name. The expiry uses the real clock, not the office clock. A fixed login for everyone would be seen by every member; per-page logins end by themselves.
- **Refresh by message, not by restart.** The server sends `ice` with the whole list to each page every `TURN_TTL_S` / 2; the page calls `setConfiguration` on open connections and restarts nothing. A restart would re-offer every call in the office at once for no reason, and restarting only relayed pairs needs `getStats` per connection. A call on a relay that checks logins again during a call drops when its login runs out and reconnects with the new one.
- **Backups copy files, not a snapshot.** Every store writes beside the real file and renames it into place, so a file copied at any moment is whole. The manifest comes last, so its presence means finished. `--check` starts the server's own start function on a throwaway copy on a free port instead of a child process, so it needs no second install. The command runs as `node --import tsx` so the command itself needs no writable temp folder; only `--check` does.
- **Headers in one place.** Set first in the HTTP handler, so files, the API, the probes and errors alike carry them. Referrer rule `strict-origin-when-cross-origin`: it replaced `no-referrer` (a form posted to the office itself then loses its Origin) and then `same-origin` (the Jam Room's video player then depends on its own script supplying a referrer policy; with that stripped it refuses to play); other sites still get only the office's origin. No script or style rule yet (the page loads a web font from outside).
- **The admin key** moves to `#admin=`: the part after `#` is never sent to a server or written in a proxy log. The page takes it out of the address before the join card, in `sessionStorage` for this tab.

## Technical Context

**Language/Version**: TypeScript (strict), Node 24 in the image (`node:24-bookworm-slim`, pinned by digest), browser client

**Primary Dependencies**: existing only (`ws`, `tsx`, Vite, Vitest). No new dependency: CIDR lists use `node:net`, logins use `node:crypto`, backups use `node:fs`.

**Storage**: nothing new is saved by the office. `npm run backup` writes `office-<stamp>/` folders (files and `MANIFEST.json`, format 1: time, version, commit, and per file its path, size and sha256) wherever `--to` says.

**Testing**:
- Vitest unit, new: `config`, `client-address`, `log-format`, `turn`, `safety-headers`, `backup`, `admin-key`, `media-relay-refresh` (with additions to the fake RTC fixture in `tests/unit/fixtures/fake-rtc.ts`).
- Integration, new: `health`, `shutdown`, `forwarded-address`, `log-privacy`, `entry` (spawns the real entry point), `relay`, `backup-restore`, `headers`, `socket-limits` in `tests/integration/`.
- `npm run docker:smoke` (builds and runs the image) is a hand check, not part of `npm test`.

**Target Platform**: Linux container on a server (arm64 or amd64, built on the machine that builds it); the browser side is desktop Chromium, Firefox and Safari.

**Project Type**: web app (`shared/`, `server/`, `src/`) plus an image and one command-line tool.

**Performance Goals**: none changed. The connection limit check runs once per upgrade; the relay timer runs once per half lifetime (12 hours by default) and does nothing without `TURN_SECRET`.

**Constraints**:
- backward compatible: empty environment = today's values; an older page ignores `ice`; an older server never sends it;
- no secret in an error, a start line or a log line, and no chat text in any log;
- while stopping, nothing is confirmed that the last save does not keep;
- nothing is written outside `DATA_DIR`.

**Scale/Scope**: one process, the documented office scale (about 50 people, possibly all behind one address), 36 files touched across the five parts (about half of them tests).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Result |
|---|---|---|
| I. Gather parity, original assets | Hosting, backups and relays are not a Gather behaviour, so there is nothing to observe or copy; the spec's Assumptions record this. No asset is added. | N/A |
| II. One world, many views | No world-model, layout or renderer change. A call's relay list is the same for both views and a view change never touches it. The admin-key change is in the page's start, before either view. | Pass |
| III. Server-authoritative presence and privacy | No new private context, but one new per-person secret: the relay login. It is made on the server per connection, never broadcast, and never logged; `relay.test.ts` ("never shows one page the login of another, and never logs a login or the secret") proves it and the unit tests for the start line and the errors prove the settings never repeat a secret. New input is validated where it enters: every setting in `readConfig`, `FRAME_ANCESTORS` down to plain host characters, `X-Forwarded-For` honoured only from a trusted peer and only for two rate limits, backup command arguments. Connections are limited by total and by address. Camera and microphone are untouched. | Pass |
| IV. Open sprite pipeline | No sprite, object or item format changes. `SPRITES_DIR` only points the existing loader at another folder; built-in art is unchanged. | N/A |
| V. Simple to run, tested at the core | No new dependency. TURN is added only as optional configuration behind the existing `ice` list, with direct calls over STUN kept as the default path. Docker, backups and the relay are optional. Deterministic logic is pure and unit-tested; real-time and process behaviour (stop, probes, relay refresh, limits, backup and check) has integration tests, and each story has a quickstart scenario. | Pass |

**Post-design re-check**: Pass. The design adds one server message (`ice`) and the type `IceEntry` to `shared/protocol.ts`, no saved format and no dependency. The one part of Principle V not proven is a call through a real relay (see Not checked in `tasks.md`).

## Project Structure

### Documentation (this feature)

```text
specs/017-deploying/
├── plan.md
├── quickstart.md
├── spec.md
└── tasks.md
```

### Source Code (repository root)

```text
Dockerfile, .dockerignore   # NEW: multi-stage image, non-root, data in /data
package.json                # scripts docker:smoke and backup
README.md                   # Settings rows, Deploying (probes, stop, volume, headers, limits, calls, backups)

shared/
└── protocol.ts             # IceEntry; the server message { t: 'ice', ice }

server/
├── config.ts               # NEW: readConfig, every setting
├── client-address.ts       # NEW: TRUST_PROXY and the address a limit counts
├── log-format.ts           # NEW: the start line; ids or names in log lines
├── turn.ts                 # NEW: relayLogin, relayIce
├── safety-headers.ts       # NEW: the headers and FRAME_ANCESTORS
├── backup.ts               # NEW: make, keep, verify, check, the command
├── index.ts                # entry: settings, writable data folder, start line, signals
├── app.ts                  # probes, drain and stop, socket limits, headers, relay timer, welcome list
└── api.ts                  # trusted client address; a late write is refused while stopping

src/
├── admin-key.ts            # NEW: read #admin=, remember per tab, clean the address
├── media.ts                # setIceServers hands the list to open connections
└── main.ts                 # admin key at load; the 'ice' message

tools/
└── docker-smoke.ts         # NEW: image end to end

tests/
├── unit/                   # config, client-address, log-format, turn, safety-headers, backup, admin-key,
│                           #   media-relay-refresh, fixtures/fake-rtc.ts
└── integration/            # health, shutdown, forwarded-address, log-privacy, entry, relay, backup-restore,
                            #   headers, socket-limits
```

**Structure Decision**: the existing single repo. The pure modules sit in `server/` beside the code that uses them, and `server/backup.ts` lives there too so the image already holds it. The only change in `shared/` is the message type, because the page and the server must agree on it.

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| One settings module read once at start | A bad value must stop the office with one line, and the start line must show the same record the server runs on | Reading `process.env` where each setting is used leaves errors for the first request that needs it and spreads defaults around |
| Per-page relay logins from a shared secret | A relay is reachable from outside; a login that every member sees must end by itself | One fixed `TURN_USER` and `TURN_PASS` for everyone never expires; it still works for people who prefer it and is kept |
| A new `ice` message and a timer, not a reload or a restart of calls | A page left open for days must still start relayed calls; nothing a running call does should change | Asking people to reload is a hidden rule; restarting every call re-offers all of them at once; restarting only relayed pairs needs statistics per connection |
| A manifest written last and `--check` that really starts the office | A copy nobody has started from is not known to be a backup | Copying the folder alone, or checking sums alone, passes a copy the office cannot read |
| `npm run backup` as `node --import tsx` and not `tsx` | The `tsx` command needs a writable temp folder to start, so a read-only container could not make a copy; `node --import tsx` is the image's own loader | Giving every container a writable temp folder for a command that otherwise needs none |
| Safety headers without a script or style policy | The page still loads a web font from outside; a policy that breaks it is worse than none yet | Adding a full content policy now would need the font bundled first, which is another feature |
| Open-connection limits counted on the trusted client address | Behind a proxy every visitor shares one address and a limit by peer would cap the whole office | A limit by peer address alone counts a whole company behind one proxy as one visitor; no limit leaves the number of connections open-ended |
