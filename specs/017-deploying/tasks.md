---
description: "Tasks for Deploying the office (017)"
---

# Tasks: Deploying the office

**Input**: Design documents from `specs/017-deploying/`

**Prerequisites**: plan.md, spec.md, quickstart.md

**Tests**: included. Constitution V asks for unit tests of deterministic logic and a runnable scenario per story, and Constitution III asks for a test that a per-person secret reaches only its person. The quickstart gives a runnable scenario for each story.

**Delivery**: the work merged in five parts, each its own branch and pull request. Each task names its part: **[setup]** (settings, probes, stop, image), **[relay]** (logins in the welcome), **[backups]**, **[refresh]** (relay logins renewed while a page is open) and **[hardening]** (headers, limits, the admin key). The commit of each task is in backticks.

## Format: `[ID] [P?] [Story]` Description

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1-US5 from spec.md

## Notes for every task

- **Defaults are today's.** Every new setting is optional; a test per setting group proves an empty environment gives the old values.
- **No secret in text.** `ADMIN_TOKEN`, `TURN_USER`, `TURN_PASS`, `TURN_SECRET` and `ITEM_AI_KEY` are never in an error, the start line or a log line.
- **No new dependency** in any part (`package.json` gained two scripts only).
- Run `npm run typecheck` and `npm test` at the end of each part, and `npm run build` where the page changed.

---

## Phase 1: Foundational (the pure modules the stories share)

**Purpose**: settings, the client address and the log text. Every story builds on these.

- [X] T001 [P] [setup] `server/client-address.ts` and `tests/unit/client-address.test.ts`: `TRUST_PROXY` off, `1`/`true`/`private` or a list of addresses and ranges (IPv4 and IPv6); the walk from the right through `X-Forwarded-For`, trusted hops skipped, a forged left-most entry never chosen, a header from an untrusted peer ignored, IPv4-mapped addresses, garbage ending the walk. `19d55af`
- [X] T002 [setup] `server/config.ts` and `tests/unit/config.test.ts`: one `readConfig` for `PORT`, `DATA_DIR`, `SPRITES_DIR`, `PUBLIC_URL`, `TRUST_PROXY`, `LOG_NAMES`, `APP_REVISION`, `ADMIN_TOKEN`, `ALLOWED_ORIGINS`, `TURN_*`, `OFFICE_*`; an empty environment gives today's values; each bad value gives one error naming the setting; no error repeats a secret or a URL; the names reserved for sign-in are not read. `b097890`
- [X] T003 [setup] `server/log-format.ts` and `tests/unit/log-format.test.ts`: the start line (yes or no for secrets, one line whatever the settings hold) and `who()`, a name and id or the id alone. `c4e2fa4`

**Checkpoint**: nothing visible yet; the entry point does not use them until T004.

---

## Phase 2: User Story 1 - Run the office from a container image (Priority: P1) MVP

**Goal**: build the image, start it from settings, read one start line, stop on a bad setting.

**Independent Test**: quickstart US1.

- [X] T004 [US1] [setup] `server/index.ts` and `tests/integration/entry.test.ts`: the entry point reads settings through `readConfig`, creates `DATA_DIR` and proves it takes a write, prints the start line once, stops with exit 1 and one line on a bad setting or an unwritable folder, and ends 0 within 5 seconds on `SIGTERM`; the test spawns the real entry point. `cb9f006`
- [X] T005 [US1] [setup] `server/app.ts`, `server/api.ts` and `tests/integration/forwarded-address.test.ts`: the per-address limit on character lookups counts the client behind a trusted proxy and the peer otherwise; 300 a minute when not set. `37246e3`
- [X] T006 [US1] [setup] `server/app.ts` and `tests/integration/log-privacy.test.ts`: join, leave and flood lines carry the id only when `LOG_NAMES` is off, and the name as before when on. `90ec101`
- [X] T007 [P] [US1] [setup] `Dockerfile` and `.dockerignore`: three stages, the base pinned by digest, the client built with `vite build`, production dependencies only at run time, app files owned by root, `/data` owned by `node`, `LOG_NAMES=0`, `TSX_DISABLE_CACHE=1`, `GIT_SHA` into `APP_REVISION`, no `HEALTHCHECK`. `74fff6e`
- [X] T008 [P] [US1] [setup] `tools/docker-smoke.ts` and `package.json` (`docker:smoke`): builds the image, runs it on its own network or on 127.0.0.1 only, and checks health, two players, a desk claim surviving `docker stop` and `docker start`, a read-only root, a bad setting and the user; removes only what it made. `d7c36c0`
- [X] T009 [US1] [setup] `README.md`: the Settings rows (`DATA_DIR`, `SPRITES_DIR`, `PUBLIC_URL`, `TRUST_PROXY`, `LOG_NAMES`, `APP_REVISION`) and the Deploying section for the image. `72cba28`

---

## Phase 3: User Story 2 - Stop and restart without losing work (Priority: P1)

**Goal**: probes the platform can use, and a stop that saves, says goodbye and ends.

**Independent Test**: quickstart US2.

- [X] T010 [US2] [setup] `server/app.ts` and `tests/integration/health.test.ts`: `/health` and `/ready` answered before every other route (a path that only starts with `health` still gets the page), `405` for other methods, `HEAD` works, `/ready` is 503 with `draining` once the stop began. `a776643`
- [X] T011 [US2] [setup] `server/app.ts` and `tests/integration/shutdown.test.ts`: stopping saves first, then sends close code 1012 to every page; from the first moment new sockets and API writes get 503 and socket messages are dropped; a desk claimed before the stop is kept and one sent after it began is not; a page that ignores the goodbye or an open HTTP request is cut and the stop ends within 3 seconds; closing twice returns the same promise. `56a9c21`
- [X] T012 [US2] [setup] `server/api.ts`, `server/app.ts` and `tests/integration/shutdown.test.ts`: an API write whose body is still arriving when the stop begins is refused with 503 once the body is read, and nothing is applied after the last save. `653b44e`

---

## Phase 4: User Story 3 - Calls across strict networks (Priority: P2)

**Goal**: a relay with logins the office makes, kept fresh while a page stays open.

**Independent Test**: quickstart US3.

- [X] T013 [P] [US3] [relay] `server/turn.ts` and `tests/unit/turn.test.ts`: the pure maker (shared-secret scheme, real clock, random tag), a fixed check value, expiry in whole seconds, a single address kept as a string and several as a list, a new tag each time. `2e67d08`
- [X] T014 [US3] [relay] `server/config.ts`, `server/log-format.ts` and their unit tests: `TURN_SECRET`, `TURN_TTL_S` (default 24 hours), `TURN_URL` with several addresses, the start line saying `time-limited` or `fixed login` or no relay, and never the secret. `e27389e`
- [X] T015 [US3] [relay] `server/app.ts`, `server/index.ts` and `tests/integration/relay.test.ts`: every welcome carries a login of its own after STUN, with the expiry within 2 seconds of now plus the lifetime and a name that holds no member id, player id or display name; a person who reconnects gets a new one; without a secret the list is exactly as before. `8aff41b`
- [X] T016 [US3] [relay] `README.md`: `TURN_SECRET`, `TURN_TTL_S` and the comma list in Settings, and how to set the relay up (coturn lines, ports) in Deploying. `a623a3c`
- [X] T017 [US3] [relay] `server/config.ts`, `server/log-format.ts`, `README.md` and the config, start line, turn and relay tests: the secret must be at least 32 characters; a relay address needs a login (stun addresses need none); `TURN_SECRET` with `TURN_USER` or `TURN_PASS` is refused; no relay frame carries the secret; the README says coturn keeps the relay out of private networks (`no-multicast-peers`, `denied-peer-ip`). `1a138ef`
- [X] T018 [US3] [refresh] `shared/protocol.ts`, `server/app.ts`, `server/config.ts` and `tests/integration/relay.test.ts`: the `ice` message and `IceEntry`; a guarded timer that does not keep the process alive sends each page a new login every half lifetime, is cleared on close and when the port is taken, and does not exist without a secret; one page's login never reaches another or a log. `db75fc5`
- [X] T019 [US3] [refresh] `src/media.ts`, `tests/unit/fixtures/fake-rtc.ts` and `tests/unit/media-relay-refresh.test.ts`: `setIceServers` gives a changed list to every open connection with `setConfiguration` and restarts nothing; tested on a settled pair, after a drop that heals, during setup at several moments, with the same list again and with one connection that refuses it. `239d537`
- [X] T020 [US3] [refresh] `src/main.ts`: the page keeps the latest list from an `ice` message and hands it to the call transport. `bc65698`
- [X] T021 [US3] [refresh] `README.md`: open pages are sent a new login before the old one runs out, what that means for a running call and for a relay that checks again during a call. `00cdb73`

---

## Phase 5: User Story 4 - Back up, check and go back (Priority: P2)

**Goal**: make, prove and use a copy of everything saved.

**Independent Test**: quickstart US4.

- [X] T022 [P] [US4] [backups] `server/backup.ts`, `package.json` (`backup`) and `tests/unit/backup.test.ts`: the copy into `office-<stamp>/` minus in-between and set-aside files, the manifest last, `--keep` removing only finished copies, a `--to` inside the data folder refused (`<data folder>/backups` allowed and left out), a missing data folder and an existing copy refused. `c96ebe3`
- [X] T023 [US4] [backups] `server/backup.ts` and `tests/integration/backup-restore.test.ts`: `--check` verifies the files, starts the office on a throwaway copy on a free port, asks `/health`, reads the start-up log, and always stops and removes it; a copy made while the office runs passes and keeps a claimed desk; one changed byte fails naming the file; a file the office sets aside while starting from the copy fails the check; a folder with no manifest is refused. `9bc9216`
- [X] T024 [P] [US4] [backups] `README.md`: what is saved and where, how to make and check a copy while the office runs, how to go back, and what a copy in a container protects against. `15fa36c`
- [X] T025 [US4] [backups] `server/backup.ts` and `tests/unit/backup.test.ts`: folders compared as real folders so a `--from` or `--to` through a symbolic link cannot put the copy inside the data folder; `--keep` counts only real folders with a readable manifest; a top-level `lost+found` is left out; start-up log lines are cut before any quoted text; `--keep` says 1 to 9999. `52f125f`
- [X] T026 [US4] [backups] `server/backup.ts` and `tests/integration/backup-restore.test.ts`: `--check` stopped by Ctrl+C or a stop signal removes its throwaway copy and ends 1; with no writable temp folder it says `FAIL start: no writable temp folder (set TMPDIR)`; a failed `/health` is named `FAIL health`. `ed6dad4`
- [X] T027 [US4] [backups] `package.json`: `npm run backup` runs through `node --import tsx`, the image's own loader, so the command needs no writable temp folder in a read-only container. `f86ac53`
- [X] T028 [US4] [backups] `README.md`: Backups and going back adds the restore for the container's named volume that leaves the copies in `/data/backups` in place, how much room copies on the volume take, that `--check` needs a writable temp folder, and what a copy leaves out. `435a9a1`
- [X] T029 [US4] [backups] `README.md`: the container restore first checks the chosen copy is a finished one and leaves a `lost+found` where it is. `51dea43`

---

## Phase 6: User Story 5 - Safe on day one (Priority: P3)

**Goal**: headers, connection limits and an admin key that does not stay in the address.

**Independent Test**: quickstart US5.

- [X] T030 [P] [US5] [hardening] `server/safety-headers.ts`, `server/app.ts`, `server/config.ts`, `server/index.ts`, `tests/unit/safety-headers.test.ts`, `tests/integration/headers.test.ts` and `tests/unit/config.test.ts`: the headers on every answer (page, built file, `/health`, an API answer, a missing file, a malformed request) with status, type and cache header unchanged; HSTS only with an https `PUBLIC_URL`; `FRAME_ANCESTORS` parsed to plain origins. `aa965a2`
- [X] T031 [US5] [hardening] `server/app.ts`, `server/config.ts`, `server/index.ts`, `README.md`, `tests/integration/socket-limits.test.ts` and `tests/unit/config.test.ts`: `MAX_SOCKETS` and `MAX_SOCKETS_PER_ADDRESS` refused with 503 and 429 in `verifyClient`, after the stop and the origin check; a closed socket frees its place at once; one log line a minute per reason; 25 people from one address fit the defaults. `18a5ac6`
- [X] T032 [P] [US5] [hardening] `src/admin-key.ts`, `src/main.ts`, `README.md` and `tests/unit/admin-key.test.ts`: the key from `#admin=` or `?admin=`, remembered for this tab, taken out of the address; the hash wins; an empty value forgets; other parts of the address kept. `abb393b`
- [X] T033 [US5] [hardening] `server/safety-headers.ts`, `README.md` and the header tests: the referrer rule becomes `same-origin` so a form posted to the office keeps its Origin. `4f97be8`
- [X] T034 [US5] [hardening] `src/main.ts`: the admin key is read at page load, before the join card, so it is not in the address or its history entry while the card is open. `915a624`
- [X] T035 [US5] [hardening] `server/safety-headers.ts`, `README.md` and the header tests: the referrer rule becomes `strict-origin-when-cross-origin`, so the Jam Room's video player gets the referrer it needs. `29c896f`
- [X] T036 [US5] [hardening] `server/safety-headers.ts` and `tests/unit/safety-headers.test.ts`: a `FRAME_ANCESTORS` entry with a semicolon or any character a host name cannot hold is refused, since it would split the policy header in two. `bff1313`
- [X] T037 [P] [US5] [hardening] `README.md`: the `TRUST_PROXY` row names both per-address limits it decides. `fd252d6`

---

## Phase 7: Polish and checks

- [X] T038 Gate: `npm run typecheck`, `npm test` and `npm run build` passed on each part before it merged, and again on `main` after the last one (221 test files, 2202 tests).
- [X] T039 Hand check, image: `npm run docker:smoke` passed on the machine that built the image (its own architecture). Under a read-only root, `npm run backup` in the container makes a copy and `--keep` removes the older one; `--check` without a temp folder ends 1 with its one line and passes with `--tmpfs /tmp`; the README's restore for a named volume was run as written and the office started healthy.
- [X] T040 Hand check, page: a production build in Chromium: the admin key from the hash and from the query leaves the address before the join card and survives a reload; the headers are on the page, `/health` and an API answer; the web font loads; a two-person call with camera, microphone and a screen share works; the office framed by its own page loads and framed by another origin is refused; a queued song plays in the Jam Room under the final referrer rule.
- [X] T041 Hand check, relay refresh: in Chromium with short logins, a settled call takes four renewals with no new offer and no change of state, and a call started after the first login expired used a valid one; no `ice` message is sent without a secret.

---

## Not checked

These were not tried. Each is a place where a real setup may differ from the tests.

- **A call through a real relay.** No coturn was run. How coturn treats a login during a call was read in its source (4.6.1), not tried on a running relay.
- **Firefox and Safari** for the relay refresh: `setConfiguration` on open connections was measured in Chromium only. A browser that gathers again inside the same ICE session still uses the old login until the existing restart runs.
- **The image running on amd64.** It has been started on arm64 only.
- **The container on a real cluster behind a real https proxy**: the probes, the stop grace, the writable volume and `TRUST_PROXY` have been run only on a single machine.
- **Any schedule for backups.** The command makes and proves one copy; when to make it and where to keep it is the platform's job.

---

## Dependencies & execution order

- **Phase 1** first: T002 needs T001 (the `TRUST_PROXY` setting) and T003 needs T002 (the start line reads the settings).
- **US1** needs Phase 1; T007 and T008 can run beside T005 and T006.
- **US2** needs the entry point (T004) so the stop can be run as a process.
- **US3**: T014 needs T013 and T002; the refresh (T018 to T021) came after the backups and needs T015.
- **US4** needs `DATA_DIR` (T002) and the stores' own save-beside-and-rename, which already existed.
- **US5** needs T002 and T001 (the limits count the trusted client address).
- **Polish** after the stories it checks.

## Parallel examples

- **US1**: T007 and T008 beside T005 and T006.
- **US4**: T024 (README) beside T023 (the check and its test).

## Implementation strategy

1. **Setup first** (settings, probes, stop, image, README), merged dark: nothing goes live, every default is today's.
2. **MVP = US1 + US2**: build, start, probe, stop.
3. **+ US3**: the call relay with per-page logins, then the refresh once the backups were in.
4. **+ US4**: backups and the tried restore.
5. **+ US5**: headers, limits and the admin key, tightened afterwards (the referrer rule and the `FRAME_ANCESTORS` characters).
