# Feature Specification: Deploying the office

**Feature Branch**: `017-deploying`

**Created**: 2026-12-14

**Status**: Implemented (merged in five parts: deploy setup, call relay, backups, relay refresh, day-one hardening)

**Input**: Get the office ready to deploy: an image to run it from, a health check and settings from the environment, built now but invisible, nothing live until the user says so. Then finish the job: a call relay and backups, merge the deploy setup, and expect an https domain for internal company use. Sign-in is a separate feature (016) and is not part of this one.

## Context: what already exists

- **One Node server** serves the built client and the WebSocket and HTTP API (`npm run build && npm start`, or `npm run dev` for work on the office). Everything it saves is in one data folder, `data/` (desk claims, the published office, custom objects, studio items, Pointing Room sessions).
- **Settings from the environment** already exist one by one: `PORT`, `ADMIN_TOKEN`, `ALLOWED_ORIGINS`, `TURN_URL`, `TURN_USER`, `TURN_PASS`, the item helper's keys, `OFFICE_FAKE_DATE`, `OFFICE_HEMISPHERE`. They are read in different places.
- **Server hardening** (earlier work): picture upload checks, the origin check on connections, per-person flood limits, call-setup limits counted in bytes, safe saves and a refusal of saved files written by a newer version.
- **Calls** go directly between browsers over public STUN. People on strict company or hotel networks cannot always connect that way.
- **The admin role** is `ADMIN_TOKEN` plus a link. There are no accounts yet (sign-in is feature 016).

Before this feature nothing in the repository built an image, answered a platform's health probes, stopped with a goodbye to the open pages, made a copy of what is saved, or said what a person who runs the office has to set.

## Clarifications

### Session 2026-12-14

- Q: Prepare the office to be deployed now? → A: Yes, plan it now: a Dockerfile, a health check and settings from the environment, all invisible. Nothing goes live until the user says so.

### Session 2026-12-15

- Q: How much to build? → A: Build all of it, including a call relay and backups, and merge the deploy setup.
- Q: Where will it run? → A: Under an https domain, for internal company use only.

## User Scenarios & Testing *(mandatory)*

The person in these stories is the one who runs the office (an admin or a platform engineer), not someone who walks around in it.

### User Story 1 - Run the office from a container image (Priority: P1)

The person builds one image from the repository, starts it with settings in environment variables and a volume for the saved data, and reads a single start line that says how the office is set up. A setting with a bad value stops the office at once with one plain line naming the setting. The image runs as a normal user, writes only to its data volume and also runs with a read-only root.

**Why this priority**: nothing else in this feature matters until the office can be started the same way every time, by someone who did not write it.

**Independent Test**: build the image, run it with `DATA_DIR=/data` on a volume, open it, claim a desk, stop and start it: the desk is still claimed and the start line shows no secret. Run it with `PORT=abc`: it ends with exit code 1 and one line naming `PORT`. `npm run docker:smoke` does this end to end.

**Acceptance Scenarios**:

1. **Given** no settings, **When** the office starts, **Then** it behaves as it always has (port 3001, `data/` and `sprites/` in the repository, names in the log, no relay; only the connection limits of User Story 5 are new).
2. **Given** `PORT=abc`, `MAX_SOCKETS=0`, a `TURN_SECRET` shorter than 32 characters, or `FRAME_ANCESTORS` with an entry that is not a plain web origin, **When** the office starts, **Then** it stops with exit code 1 and one line naming that setting; every bad setting is listed, and no secret or address with a password is repeated in the line.
3. **Given** a data folder that cannot be written, **When** the office starts, **Then** it stops with one line naming the folder.
4. **Given** a good start, **When** the person reads the start line, **Then** it shows the address, version, commit, data and sprites folders, whether a proxy is trusted, whether names are logged, and yes or no for the admin token, the relay and the item helper, but never their values.
5. **Given** the image, **When** it runs, **Then** the process is not root, nothing is written outside `/data`, and the log names people by id only unless `LOG_NAMES=1`.
6. **Given** a proxy in front, **When** `PUBLIC_URL` is set, **Then** the origin of that address is accepted for connections without listing it in `ALLOWED_ORIGINS`.

---

### User Story 2 - Stop and restart without losing work (Priority: P1)

The platform asks the office for `/health` and `/ready`, and tells it to stop with `SIGTERM`. The office saves what it holds, tells every page to reconnect, answers `/ready` with 503 from that moment and ends with exit code 0 within a few seconds. Pages come back to the next process by themselves.

**Why this priority**: a platform restarts things; an office that loses desks or hangs on stop cannot be run by one.

**Independent Test**: with two people in the office and one desk claimed, send `SIGTERM`: both pages are closed with code 1012, `/ready` answered 503 after the signal, the process ends 0, and after the next start the desk is still claimed. `tests/integration/shutdown.test.ts` and `entry.test.ts` run this.

**Acceptance Scenarios**:

1. **Given** a running office, **When** `GET /health` is asked, **Then** it answers 200 with `ok`, version, commit and uptime, from memory, and `GET /ready` answers 200.
2. **Given** a stop signal, **When** the office begins to stop, **Then** `/ready` answers 503 with `draining`, new connections get 503, messages that arrive after that are dropped, and API writes get 503 with `restarting`, while API reads still answer.
3. **Given** an API write whose body is still arriving when the stop begins, **When** it finishes arriving, **Then** it is refused with 503 and nothing is applied after the last save.
4. **Given** a page that ignores the goodbye, or an HTTP request left open, **When** the stop has run for a few seconds, **Then** both are cut and the process ends; it never waits for them.
5. **Given** a second stop signal, **When** the first is still running, **Then** the process ends at once with exit code 1; with no second signal it ends by itself within 10 seconds.

---

### User Story 3 - Calls across strict networks (Priority: P2)

On a network that blocks direct connections, calls need a relay, a server that passes audio and video along. The person runs one (coturn) and gives the office its address and a shared secret. Every page that connects then gets its own relay login that stops working after a set time, and a page left open is sent a new one before the old one runs out. Without the settings, calls work as they always have.

**Why this priority**: it makes calls work for everyone on a company network, but the office is fully usable without it.

**Independent Test**: start the office with `TURN_URL` and `TURN_SECRET`; two people join and each gets a login with a different name; wait half the lifetime and each gets a new login in an `ice` message; neither page's login appears in the other's messages or in any log line. `tests/integration/relay.test.ts` runs this.

**Acceptance Scenarios**:

1. **Given** `TURN_URL` (one or several addresses) and `TURN_SECRET`, **When** a person joins, **Then** the welcome lists STUN first and then the relay with a login whose name is an expiry time and a random tag (never a person's name or id) and whose password is made from it with the secret.
2. **Given** a login with `TURN_TTL_S` (600 to 172800 seconds, 86400 by default), **When** half its lifetime has passed, **Then** each open page is sent a new login of its own; a running call is not restarted, and a call that has to reconnect later uses the new login.
3. **Given** a person whose page reconnects, **When** it joins again, **Then** it gets a new login.
4. **Given** `TURN_SECRET` with fewer than 32 characters, with no `TURN_URL`, or together with `TURN_USER` or `TURN_PASS`, **When** the office starts, **Then** it stops with a line saying which rule broke; a `turn:` address with no login at all stops it too, because browsers would refuse every call.
5. **Given** no `TURN_SECRET`, **When** a person joins, **Then** the list is exactly what it was before (STUN, and a fixed `TURN_USER` and `TURN_PASS` login if set), and no timer runs.
6. **Given** one connection that cannot take the new list, **When** a refresh arrives, **Then** the other calls still get it and the page logs a warning for that connection.

---

### User Story 4 - Back up, check and go back (Priority: P2)

The person makes a dated copy of everything the office saved while it runs, proves a copy can be started from, and goes back to a copy when something is lost or a bad change was published. One command makes, one checks, and the README says how to go back, for a source folder and for a container volume.

**Why this priority**: the office saves state that people care about (desks, the office they built, custom furniture), and an unproven copy is not a backup. It is P2 because a platform's disk snapshots can cover the same need.

**Independent Test**: with an office running and a desk claimed, `npm run backup -- --to <folder>` makes `office-<stamp>/` with a manifest, `npm run backup -- --check` on it passes, and an office started from the copy still shows the desk claimed; changing one byte of a copied file makes `--check` fail and name the file. `tests/integration/backup-restore.test.ts` runs this.

**Acceptance Scenarios**:

1. **Given** a running office, **When** the person makes a copy, **Then** the copy holds the data folder's files without half-written saves or files the office set aside as unreadable, and a `MANIFEST.json` with each file's size and sha256 is written last; a folder without one is an unfinished copy.
2. **Given** `--keep 7`, **When** a copy finishes, **Then** only the oldest finished copies beyond the newest 7 are removed; unfinished copies and anything not named like a copy are never counted or removed.
3. **Given** a `--to` inside the data folder, **When** the command runs, **Then** it refuses with one line, unless it is `<data folder>/backups`, which is left out of every copy; folders are compared as they really are, so a symbolic link cannot bring the copy inside.
4. **Given** a copy, **When** `--check` runs, **Then** every file is compared with the manifest, the office is started from a throwaway copy on a free port, `/health` is asked, the start-up log is read for a file it could not read, and the throwaway copy is always removed, also when the command is stopped by a signal (then it ends 1).
5. **Given** a changed byte, a missing file or an extra file, **When** `--check` runs, **Then** it prints a `FAIL` line naming the file and ends 1.
6. **Given** a copy and the steps in the README, **When** the person stops the office, sets the data folder aside and copies the chosen copy in, **Then** the office starts with the saved state; a copy written by a newer version is refused by an older one with one line saying so.

---

### User Story 5 - Safe on day one (Priority: P3)

Behind an https address on a company network, the office sends the browser the safety headers a public site would, limits how many connections it holds open, and no longer leaves the admin key in the address bar.

**Why this priority**: the office works without it, and the proxy and the network add their own protection; but these are the checks a reviewer asks for first.

**Independent Test**: fetch the page, a file, `/health`, an API answer and a missing file and find the same four headers on each (and HSTS only with an https `PUBLIC_URL`); open sockets past `MAX_SOCKETS_PER_ADDRESS` and see 429; open the page with `#admin=<key>` and see the key gone from the address. `tests/integration/headers.test.ts`, `socket-limits.test.ts` and `tests/unit/admin-key.test.ts` run this.

**Acceptance Scenarios**:

1. **Given** any HTTP answer (page, file, API, probe, error), **When** it is sent, **Then** it carries `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(self), microphone=(self), display-capture=(self)` and a `Content-Security-Policy` of `frame-ancestors`, `base-uri 'self'` and `object-src 'none'`, with its status, content type and cache header unchanged.
2. **Given** a `PUBLIC_URL` that starts with `https://`, **When** an answer is sent, **Then** it also carries `Strict-Transport-Security: max-age=15552000`; with `http://` or none it does not.
3. **Given** `FRAME_ANCESTORS` with web origins separated by spaces, **When** an answer is sent, **Then** those origins may frame the office besides itself; an entry with a path, wildcard, user name, semicolon or any character a host name cannot hold stops the office at start.
4. **Given** `MAX_SOCKETS` (500 by default) and `MAX_SOCKETS_PER_ADDRESS` (100), **When** one more connection would pass a limit, **Then** it is refused (503 for the total, 429 for one address), the open ones keep working, a closed one frees its place at once, and the refusal is logged at most once a minute per reason, naming the setting to raise.
5. **Given** a page opened at `/#admin=<key>` (or the older `?admin=<key>`), **When** it loads, **Then** the person is an admin, the key is out of the address and its history entry before the join card, it is kept for this tab only, and other parts of the address stay as they were.

---

### Edge Cases

- **An empty `PORT`** counts as unset; `PORT=0` picks a free port. A relative `DATA_DIR` resolves against the folder the server is started from.
- **A stop signal before the office has started** ends the process at once with 0; there is nothing yet to save.
- **Behind a proxy with `TRUST_PROXY` off**, every visitor looks like the proxy's address, so the whole office would stop at the per-address limit. With it on, the header is believed only when the connection itself comes from a trusted proxy, and an address a visitor wrote into the left of the header is never chosen.
- **A refused socket while stopping** is the stop's 503, not the limit's.
- **A relay login uses the real clock**, not the office clock that `OFFICE_FAKE_DATE` moves.
- **A refresh that fails** (the timer's round throws) logs one line and the next round still runs; the timer never keeps the process alive and stops when the office closes or fails to start.
- **A copy made at the very moment a custom object is removed** can fail `--check` on that object; the person makes a new copy.
- **`--check` without a writable temp folder** (a read-only container) fails with one line saying to set `TMPDIR`.
- **A top-level `lost+found`** on a fresh volume is left out of every copy.
- **An older image meeting newer saved data** refuses it; the person keeps the previous image too when upgrading.
- **An admin key in the query and in the hash** at once: the hash wins and both are cleaned. A key value that is empty forgets the remembered one. Blocked storage counts as none.

## Requirements *(mandatory)*

### Functional Requirements

**Settings and start**
- **FR-001**: The server MUST read every setting from the environment in one place, each optional with today's default, so `npm install && npm run dev` and `npm run build && npm start` behave as before.
- **FR-002**: A bad value MUST stop the server at start with exit code 1 and one line naming each bad setting; a secret or an address that failed as a URL MUST NOT be repeated in it.
- **FR-003**: The server MUST create `DATA_DIR` if missing and prove with a real write that it can use it; otherwise it MUST stop with one line naming the folder.
- **FR-004**: The server MUST print one start line with the address, version, commit, data and sprites folders, proxy, names, and yes or no for the admin token, relay (and which login) and item helper; it MUST NOT contain a secret and MUST stay one line whatever the settings hold.
- **FR-005**: Join, leave and flood lines MUST name people by id only when `LOG_NAMES` is off (the image's default); chat text is never logged.
- **FR-006**: With `TRUST_PROXY`, the address a request counts against (character lookups and open connections) MUST come from `X-Forwarded-For` only when the peer is a trusted proxy, read from the right, skipping trusted hops.

**Image**
- **FR-007**: The repository MUST have a `Dockerfile` and `.dockerignore` that build the client and run the server as the non-root `node` user with only `/data` writable, with the base pinned by digest, the commit passed as `GIT_SHA`, and no new dependency.
- **FR-008**: `npm run docker:smoke` MUST build the image on this machine's platform, run it on its own network or on 127.0.0.1 only, check health, a desk surviving stop and start, a read-only root, a bad setting and the user, and remove only what it made.

**Probes and stop**
- **FR-009**: `GET /health` MUST answer without touching the disk and `GET /ready` MUST answer 503 once the office is stopping; both are answered before every other route, with `405` for other methods.
- **FR-010**: On `SIGTERM` or `SIGINT` the server MUST, from its first moment, refuse new sockets and API writes with 503 and drop socket messages; then save, send close code 1012 to every page, cut stragglers after 2 seconds and any open HTTP request, and exit 0.
- **FR-011**: A signal MUST be handled from the first moment of the process, a second one MUST end it at once with 1, and a stop that hangs MUST end within 10 seconds.

**Calls**
- **FR-012**: `TURN_URL` MUST take one address or several separated by commas, each `turn:`, `turns:`, `stun:` or `stuns:`; a relay address without a login (fixed or from `TURN_SECRET`) MUST stop the server.
- **FR-013**: With `TURN_SECRET` (at least 32 characters, never printed) the server MUST put one login in every welcome after STUN: name `<expiry>:<random tag>`, password the base64 HMAC-SHA1 of the name with the secret, lifetime `TURN_TTL_S`.
- **FR-014**: With `TURN_SECRET` the server MUST send each connected page a new login of its own every half lifetime in an `ice` message; one page's login MUST never reach another page or any log.
- **FR-015**: The page MUST keep the latest list, give it to every open call for its next reconnect without restarting it, and start new calls with it; a connection that refuses it MUST NOT stop the others.

**Backups**
- **FR-016**: `npm run backup -- --to <folder> [--from <folder>] [--keep <n>]` MUST copy the data folder into `office-<YYYYMMDDTHHMMSSZ>/` while the office runs, leave out in-between and set-aside files and a top-level `lost+found`, and write `MANIFEST.json` last.
- **FR-017**: `--to` inside the data folder MUST be refused (compared as real folders) except `<data folder>/backups`, which MUST be left out of the copy; `--keep` MUST remove only finished copies beyond the newest `n`, from 1 to 9999.
- **FR-018**: `npm run backup -- --check <copy>` MUST compare every file with the manifest, start the office from a throwaway copy on a free port, ask `/health`, read the start-up log for unreadable or set-aside files, and always remove the throwaway copy; it MUST never write into the copy, and MUST end 0 or 1 with `PASS` or `FAIL` lines.
- **FR-019**: The README MUST say what is saved and where, how to make, check and go back to a copy (source folder and container volume), and that a copy on the data volume does not replace a copy of the volume.

**Day one**
- **FR-020**: Every HTTP answer MUST carry the four safety headers; HSTS only when `PUBLIC_URL` is https; `FRAME_ANCESTORS` adds origins after the office's own.
- **FR-021**: The server MUST refuse the connection that would pass `MAX_SOCKETS` (503) or `MAX_SOCKETS_PER_ADDRESS` (429), count by the trusted client address, and log each reason at most once a minute.
- **FR-022**: The page MUST read the admin key from `#admin=<key>` or `?admin=<key>`, remember it for this tab only, and remove it from the address at load; the server's rule for who is an admin is unchanged.

### Key Entities

- **Settings**: everything the person can set, read once at start into one record; invalid values never reach the running server.
- **Relay login**: a name made of an expiry time and a random tag, and a password made from it with the shared secret; belongs to one page connection and is replaced every half lifetime.
- **Copy**: a dated folder `office-<stamp>` holding the data folder's files and a manifest of their sizes and sums; finished only when the manifest exists.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: With no settings set, the server starts with exactly today's values, and every bad value in the tests stops it with one line that names the setting.
- **SC-002**: A stop with an unresponsive page and an HTTP request held open ends in under 3 seconds, every responsive page is closed with code 1012, and a desk claimed before the stop is still claimed after the next start.
- **SC-003**: `/ready` answers 503 from the first moment of the stop, and no API write that finishes arriving after it is applied.
- **SC-004**: Each page that joins gets a login of its own whose expiry is within 2 seconds of now plus `TURN_TTL_S`, receives a new one every half lifetime, and no login or secret appears in another page's messages or in any log line.
- **SC-005**: A copy made while the office runs passes `--check`, an office started from it keeps a claimed desk, one changed byte makes `--check` fail naming the file, and no throwaway folder is left behind.
- **SC-006**: Five different answers (page, built file, `/health`, an API answer, a missing file) and a malformed request all carry the safety headers, with their earlier status, type and cache header unchanged.
- **SC-007**: The default limits let 25 people join from one address; with small limits the next socket is refused with the right status and a closed one lets another in.
- **SC-008**: After the page loads, the key is gone from the address in every form the tests cover (hash, query, both), and the other parts of the address are unchanged.

## Assumptions

- **Gather parity (Principle I)**: hosting, backups and call relays are not Gather behaviour (it is a hosted service), so none of this is modelled on it. No Gather asset is used and there is no research note to cite; this is recorded rather than inferred.
- **One instance only.** Everything live (who is where, calls being set up, a Pointing Room, the arena) lives in one process, so the office is run as exactly one copy and replaced, not rolled in beside the old one.
- **Settings choices made while building**: the open-connection defaults are 500 and 100, the second high because a whole company can sit behind one address; HSTS lasts 15552000 seconds; a login lasts 24 hours unless `TURN_TTL_S` says otherwise and is renewed at half that time, so the older one always has at least 5 minutes left; the referrer rule is `strict-origin-when-cross-origin`, so the Jam Room's video player gets the referrer it needs and does not depend on its own script supplying one, while other sites still get only the office's origin, never the path or the admin key.
- **The relay is not part of the office.** The office does not run coturn; it only makes the logins coturn checks and the README gives the lines to match. Calls stay direct over public STUN when no relay is set.
- **A page without the new `ice` message** ignores it and keeps the list from its welcome, so an older page keeps working against a newer server.
- **Backup schedules, copies kept off the machine and encryption** are the platform's job: the command makes and proves a copy; when and where to keep it is chosen by whoever runs the office.
- **No rule for scripts, styles, fonts or connections** is in the content policy yet, because the page still loads a web font from outside.

## Out of scope

- Sign-in and accounts (feature 016); the admin role stays `ADMIN_TOKEN`.
- Running the relay, terminating https, scheduling backups, copying them off the machine, and any platform's own settings.
- More than one office process, a shared store for live state, or a media server.
- A full content policy for scripts and styles, rate limits beyond sockets, changing the admin key without a restart.
