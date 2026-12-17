# Implementation Plan: Quake, play alone from the office

**Branch**: `020-quake` | **Date**: 2026-12-16 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/020-quake/spec.md`

## Summary

The real FTEQW engine and LibreQuake's free game data run in a sandboxed frame over the office, started from the Arena panel. The game's page has an origin of its own, no network and no office storage; the office page downloads the files (kept in Cache Storage by version), hands them over in one message, and keeps the game's saves in its own database. No protocol message, world-model or server-rule change: nothing about playing is sent to the server. An optional setup tool fetches the pinned files into a git-ignored folder; without it nothing changes.

## Technical Context

**Language/Version**: TypeScript (strict), Node for the server and the setup tool; the frame's page is one plain script checked by `@ts-check`

**Primary Dependencies**: none added. The setup reads zip files with a small reader on `zlib` (`tools/quake-zip.ts`). The engine and data are downloaded files, never npm packages.

**Storage**: none on the server (the Quake folder is read-only files). In the browser: Cache Storage `shyft-quake-<version>` for the game files, IndexedDB `shyft-quake` for saves.

**Testing**: vitest for the rules and the server (`tests/unit/quake-*.test.ts`, `tests/integration/quake-serve.test.ts`); the frame's script is run in `node:vm`; browser runs in Chromium (`quickstart.md`)

**Target Platform**: desktop Chromium (checked); Firefox and Safari (not checked)

**Project Type**: web application (one client, one server, one shared model)

**Performance Goals**: link recompute stays under 20 ms with the feature present (measured 3.24 ms with 25 bots in 5 groups); frame rate of the game on real hardware is not measured

**Constraints**: the engine is 6 MB of foreign code and the game data 27 MB: nothing of it may read office data, and the files are downloaded once per version

**Scale/Scope**: one player at a time per browser; about 41 files changed, no existing behaviour changed

## Design

- **The frame is locked out of the office.** `<iframe sandbox="allow-scripts allow-pointer-lock">` gives the game an opaque origin: no office storage, cookies, popups, downloads or top navigation, and the page's own Permissions-Policy keeps camera and microphone for the office only. Its page rules (`server/quake.ts`) set `default-src 'none'`, `connect-src 'none'`, and allow only its own inline script by hash, the engine as a blob and WebAssembly. A page that asks for nothing after itself also loads inside a portal's frame, where requests from a frame without an origin carry no login cookie.
- **Files and saves cross by message.** The office page downloads the engine, the wasm and `pak0.pak`/`pak1.pak` (`src/quake/files.ts`, progress, abort, Cache Storage by version, older versions removed), and sends them with the saves in one `start` message after the frame says `ready`. The data goes under the paths the engine looks for (`id1/pak0.pak`), from one map in `shared/quake.ts`.
- **The private line.** With the start message the office hands over one end of a message channel. The game's page uses it for everything it says afterwards; the window is heard only for `left` (the frame leaving the page). A page the frame is sent to later has no port, so what it says is never kept (`src/quake/gate.ts`).
- **Saves.** The frame replaces `localStorage` with an in-memory copy and reports each write. The office checks it (`checkSave` in `shared/quake.ts`, one rule for the game, a loaded file and the start message) and keeps it in IndexedDB; at the limits the new save is refused and nothing old is removed (`fitsSaves`). A write that is not kept shows one line on the strip.
- **The layer.** `src/quake/view.ts`: a full-window dialog with a strip (Back to office, microphone, camera, Download saves, Load saves, Credits), a progress line, then the frame or a plain error. While it is open `src/main.ts` stops the office's keys and drawing and lets go of what the office holds, but keeps updating, so the call, hearing and presence go on. Landing in a match closes it.
- **Serving.** `server/quake.ts` reads `manifest.json` once at start and serves `/quake/<version>/<name>` only from a Map built from it (never a path joined from an address), with fixed content types, gzip twins and a year of caching. `/quake/index.json` always answers. `/quake/play.html` is `server/quake-frame/play.html` with `play.js` put inline and named in its policy by hash. Every other `/quake/` answer carries `sandbox`. The office page's headers are unchanged.
- **Setup.** `tools/quake-setup.ts` pins the two releases (URL, size, sha256) and every extracted file's sha256, extracts only the named entries, writes gzip copies and licence texts, writes the manifest last and renames the finished folder into place. The image's `quake` stage runs it when `WITH_QUAKE=1`.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Result |
|---|---|---|
| I. Gather parity, original assets | Gather has no Quake (an object can open a web page over the map, inferred). This is an original addition; no Gather asset is used. The game files are free third-party content (LibreQuake, FTEQW), fetched by the server's owner, credited in the game and never in the repository. No id Software data. | Pass |
| II. One world, many views | An overlay over either view. The avatar, the meeting and the world model are untouched; the call goes on across opening and closing; the other person sees you standing where you were. | Pass |
| III. Server-authoritative presence and privacy | No message and no server rule is added, and no new private context: nothing about playing is sent to the server or shown to anyone. The game's frame cannot read office data, the network or the camera and microphone. The server decides what it serves and only by manifest names. | Pass |
| IV. Open sprite pipeline | No sprite, object or item format is touched. | N/A |
| V. Simple to run, tested at the core | Optional: without `npm run quake:setup` everything is as before and `npm install && npm run dev` still works. No new dependency. The rules (names, limits, messages, the gate, the manifest, the zip reader, the setup's checks) are pure modules with unit tests; `quickstart.md` has a scenario per story. | Pass |

**Licence note** (not a principle): the GPL engine stays a separate program in its own frame, started with a message and sharing no code with ours. See the spec's Assumptions.

**Post-design re-check**: Pass.

## Project Structure

### Documentation (this feature)

```text
specs/020-quake/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── tasks.md
└── contracts/
    └── frame-messages.md
```

### Source Code (repository root)

```text
shared/quake.ts                 the manifest, the index, credits, engine paths, which saves are kept and their limits (pure)
server/
├── quake.ts                    loads the manifest, serves /quake/*, builds the game's page and its policy
├── quake-frame/play.html       the game's page
├── quake-frame/play.js         its script: one start message, shims for what the engine needs, the private line
├── safety-headers.ts           contentPolicy(): the office's policy plus what a part adds (office headers unchanged)
├── app.ts, config.ts, index.ts QUAKE_DIR, the route
src/quake/
├── messages.ts                 the messages from the frame, read and checked (pure)
├── gate.ts                     whom to listen to and when (pure)
├── files.ts                    the game download, Cache Storage by version
├── saves.ts                    IndexedDB, the saves file, the write queue and its lines
├── keys.ts                     the back key
└── view.ts                     the layer
src/arena/panel.ts, panel-plan.ts   the Quake section; src/main.ts, status.ts, style.css, index.html   keys quiet, the layer
tools/quake-setup.ts, quake-zip.ts  the setup; package.json, Dockerfile, .dockerignore, .gitignore, vite.config.ts, tools/docker-smoke.ts
tests/unit/quake-*.test.ts, tests/integration/quake-serve.test.ts, arena-panel, config, hud-keys
README.md                       a Quake section, the QUAKE_DIR setting, the image argument, the controls row
```

**Structure Decision**: the existing single project. The game's page is its own small folder because it is the one file served to another origin.

## Complexity Tracking

| Choice | Why it is needed | Simpler alternative rejected because |
|---|---|---|
| A sandboxed frame with files handed over by message, instead of a same-origin page | A 6 MB foreign program must not read the member id or the admin key held in the office's storage | A same-origin page was the first try-out; it can read everything the office can |
| The private line (a message port) after the start | The engine has a command that sends its frame to another page, which would then share the window and its origin `null` and could send what the game's page sends | Trusting the window alone lets such a page fill the saves |
| Cache Storage by version from the office page | The sandboxed frame gets no HTTP cache (27 MB on every opening) | Loosening the frame to get the cache |
| A manifest-driven server and a pinned setup tool | Serving only named files by checksum keeps traversal and drift out | Serving a folder by address |
