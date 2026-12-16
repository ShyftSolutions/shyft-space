# Feature Specification: Quake, play alone from the office

**Feature Branch**: `020-quake`

**Created**: 2026-12-16

**Status**: Implemented (part 1 of 2; playing together is separate work)

**Input**: A user asked for Quake in the office. Run the real open-source engine in the browser, with free game files, from the Arena panel: on your own first, with the office call still running. Playing together comes later.

## Context: what already exists

- The Arena panel starts and joins office matches (specs/010-office-arena-rounds). Calls, hearing and presence run all the time, in both views.
- Gather has no Quake. Its objects can open a web page over the map (inferred, not observed), so a game started from the bar is in the spirit of it, not a copy of it.
- Quake's own data files belong to id Software and may not be handed out by us. The free LibreQuake project replaces them (levels, models, textures, sounds). The engine, FTEQW, is open source (GPL-2.0).

## Clarifications

### Session 2026-12-12

- Q: What did the user ask for? → A: "one user wants to integrate this game called quake into it". Real Quake, not a rebuild.

### Session 2026-12-13

- Q: Alone or with people? → A: "figure out a way to integrate quake so users can ... quake solo or with people". Solo first, together next.

### Session 2026-12-15

- Q: Build it now? → A: "where is quake? lets add that quake feature". Saves stay on your own computer for now, with Download and Load; the engine and the free levels are FTEQW and LibreQuake.

### Session 2026-12-16

- Q: After trying it? → A: "quake solo was sick. need to add a co-op mode for people in the gather sapce." Part 1 is approved as tried; co-op is the next, separate piece of work (not in this folder).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Play Quake alone from the Arena panel (Priority: P1)

Open the Arena panel. Under the match part there is a Quake section with **Play alone**. It fills the window with the game; the office keeps running underneath. The game's menu, mouse and keys work as in Quake.

**Why this priority**: it is the whole feature; everything else makes it safe or comfortable.

**Independent Test**: set the game up, open the office, press Play alone, start a level, move and turn with the mouse, press Back to office.

**Acceptance Scenarios**:

1. **Given** the game is set up and you are not in a match, **When** the Arena panel opens, **Then** it shows Quake and a Play alone button, also while the Arena is switched off.
2. **Given** nothing is set up, **When** the Arena panel opens, **Then** there is no Quake section, no request fails and the office is as it was.
3. **Given** you press Play alone for the first time, **When** the files download, **Then** a progress line says how much and that this happens only the first time; the second opening downloads nothing.
4. **Given** you land in an arena match while playing, **When** the match starts, **Then** the game closes.

---

### User Story 2 - The call goes on, and you can get back (Priority: P1)

While playing, people still hear you and you hear them. A strip along the top has **Back to office**, a microphone and a camera button, **Download saves**, **Load saves** and **Credits**. Ctrl+Backspace (Ctrl+Delete on a Mac, the same key) goes back too, also while the mouse is held by the game; quitting inside the game does the same. Esc only frees the mouse.

**Why this priority**: a full-window game must never trap the person or cut them off from their meeting.

**Independent Test**: be in a call with a second person, start a level, toggle the microphone from the strip, leave by button, key and the game's quit; check the call never dropped.

**Acceptance Scenarios**:

1. **Given** a call, **When** the game runs, **Then** audio keeps flowing both ways, the strip's microphone and camera buttons work and follow the bar's, and the other person sees you standing where you were.
2. **Given** the mouse is held by the game, **When** Ctrl+Backspace is pressed, **Then** the game closes and focus returns to the Arena button.
3. **Given** the game is closed, **When** it is gone, **Then** its sound and processor use end (the frame is removed, not hidden).
4. **Given** the game is open, **When** the person presses an office key (walking, M, C, V, Ctrl+U), **Then** the office does nothing; drawing stops, updates and the call go on.

---

### User Story 3 - Saves stay with you (Priority: P2)

Saved games and the game's settings are kept in this browser, never on the server. **Download saves** puts them in one file; **Load saves** reads such a file back (all of it or none, after asking once) and restarts the game. A save that cannot be kept says so on the strip.

**Why this priority**: a game that forgets your progress is not worth opening; moving to another browser is the only backup there is.

**Independent Test**: save in a level, go back, open again, load the save: same place. Download, open another browser, load the file.

**Acceptance Scenarios**:

1. **Given** a save made in the game's menu or by command, **When** the game is closed and opened again, **Then** loading it puts you in the same place.
2. **Given** a file that is not a saves file or holds a refused name or too big a save, **When** it is loaded, **Then** nothing changes and a reason is given.
3. **Given** 64 saves or 32 MB, **When** a new save arrives, **Then** it is refused with a line and no old save is removed; overwriting an existing name that still fits is allowed.
4. **Given** the browser keeps no database for the page, **When** playing, **Then** the game still plays and says saves last until it is closed.

---

### User Story 4 - The game cannot reach the office (Priority: P1)

The game is a large program written by others. It runs in a sandboxed frame with an origin of its own: it cannot read the office's storage, cookies or page, cannot use the camera or microphone, and its page rules stop it fetching anything. It gets its files and saves in one message and tells the office only about new saves and leaving.

**Why this priority**: Principle III; a third-party program must not be able to read a member's identity or the admin key.

**Independent Test**: the page-and-script checks in `tests/unit/quake-play.test.ts` and `tests/integration/quake-serve.test.ts`, plus a browser run in which an outside page is made to send saves, settings and quit at once.

**Acceptance Scenarios**:

1. **Given** the game's page is opened straight in a tab, **When** it loads, **Then** it has no storage and nothing starts.
2. **Given** the game asks to go to another page, **When** the frame loads again, **Then** the office closes the game with a line, and nothing the new page says is kept.
3. **Given** a file under `/quake/` other than `index.json`, **When** it is fetched, **Then** it carries `sandbox` and a policy that lets nothing be fetched; only names in the manifest are served, never a path built from an address.

---

### User Story 5 - An admin sets it up, or it is not there (Priority: P2)

`npm run quake:setup` downloads the pinned engine and the free game data, checks every file against a pinned checksum and puts them in a git-ignored folder. Without it the office is exactly as before. The Docker image can include the files with `--build-arg WITH_QUAKE=1`.

**Why this priority**: Principle V and the licence: nothing of the game is in the repository.

**Independent Test**: run the setup on a clean checkout; run it again ("already set up"); change one byte and run it again (refused, nothing changed).

**Acceptance Scenarios**:

1. **Given** a clean checkout, **When** `npm run quake:setup` runs, **Then** the folder holds the engine, the data, the licence texts and a manifest written last.
2. **Given** a download whose checksum differs, **When** the setup runs, **Then** it stops and the old install is untouched.
3. **Given** the image built without the argument, **When** it starts, **Then** `/quake` is empty and the game is not offered.

---

### Edge Cases

- A browser without WebGL: the layer says so before downloading anything.
- The game does not start within a minute, or stops by itself: a plain error with **Try again**; if the game's settings are kept, the error also offers **Reset game settings and try again** (only the settings go). Try again fetches that version's kept files afresh.
- A database that never answers is given up after 5 seconds; the game plays with memory-only saves.
- The server is updated while the page is open: Try again asks the server what it has now before downloading; older cached versions are removed.
- A save written as the layer closes is refused or not stored: its line is kept and shown.
- Opened over plain `http://` (other than localhost): the browser has no cache storage there, so the files are fetched each time.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The Arena panel MUST offer Play alone only when the server reports the game installed and the person is not in a match; the Arena switch MUST NOT hide it.
- **FR-002**: The game MUST run in a frame with `sandbox allow-scripts allow-pointer-lock` and no `allow-same-origin`; it MUST receive its files and saves by message and MUST NOT be able to fetch anything.
- **FR-003**: The office MUST accept from the frame only the shapes in `contracts/frame-messages.md`, only from its own frame; after the start message everything except leaving MUST come over a private line the frame's page was given.
- **FR-004**: Only saved games `fte/<name>.sav` and the one settings file `id1/fte.cfg` MUST ever be kept; names, sizes, characters, counts (64) and total size (32 MB) MUST be checked the same way for a message from the game, a loaded file and the start message.
- **FR-005**: Saves MUST stay in the browser (database `shyft-quake`); nothing about playing MUST be sent to the office's server.
- **FR-006**: The call, hearing and presence MUST go on while the game is open; the office's keys and drawing MUST stop, and keys, a Go-to walk and the mouse MUST be let go when it opens.
- **FR-007**: Leaving MUST be possible by a button, by Ctrl+Backspace (also with the mouse held) and by the game's own quit; leaving MUST remove the frame.
- **FR-008**: The game's files MUST be served only under the names in their manifest, with fixed content types, and everything under `/quake/` except `index.json` MUST carry a sandbox policy; the office page's own headers MUST NOT change.
- **FR-009**: `npm run quake:setup` MUST check every download and every extracted file against a pinned sha256, write the manifest last and leave an existing install untouched on any failure.
- **FR-010**: No engine, game or id Software file MUST be in the repository; the Credits button MUST link the exact source and the licence texts the server ships.
- **FR-011**: With no Quake folder, the server MUST answer only `/quake/index.json` (`{installed:false}`) and everything else MUST be as before.

### Key Entities

- **Quake folder**: the engine (`ftewebgl.js`, `.wasm`), the two data files (`pak0.pak`, `pak1.pak`), licence texts and `manifest.json`. See `data-model.md`.
- **Saves file**: `quake-saves-YYYY-MM-DD.json`, `{format, version, saves}`. See `data-model.md`.
- **Frame messages**: what the office and the game's page say to each other. See `contracts/frame-messages.md`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: With no setup, the suite and the image behave as before and no request fails (unit and integration tests; image check without the build argument).
- **SC-002**: In Chromium, a person starts the game, walks and turns with a mouse, saves, goes back and loads the save, and ends in the same place; the second opening downloads 0 MB.
- **SC-003**: In Chromium, with a call running, audio keeps flowing both ways while the game is open, and the other person sees you standing in place.
- **SC-004**: In Chromium, an outside page that sends saves, settings and quit at once and every 20 ms was typed 10 times and loaded once from a saves file; each time the office closed the game with its line, the saves database stayed byte-equal and the outside page's text never showed. One that never finishes loading was closed 19 ms after its request.
- **SC-005**: 25 bots in 5 groups link correctly with the feature present; the slowest link recompute was 3.24 ms (the budget is 20 ms).
- **SC-006**: `npm run typecheck`, the full suite (284 files, 4319 tests) and `npm run build` pass.

## Assumptions

- **Not Gather behaviour, on purpose.** Gather has no Quake; this is an original addition, started from the Arena panel and shown as a full-window layer, not an object on the map. Nobody else sees that you are playing; you stand where you were.
- **Free content only.** The levels, models and sounds are LibreQuake's, made from scratch; no id Software data is used or mentioned beyond the trademark line. No music (28 MB) is included.
- **Three small choices were built as below and were not answered by the user; they can still change:**
  1. Back key while the mouse is held: Ctrl+Backspace (Ctrl+Delete on a Mac, the same key); Esc only frees the mouse, because Esc belongs to the game.
  2. No admin off switch for now; the person who runs the server removes the folder and restarts.
  3. The office's sounds (someone joins, a knock) stay on while playing.
- **Licences.** The engine (FTEQW) is GPL-2.0. LibreQuake's levels, models, textures and sounds are BSD 3-clause (some from Freedoom, BSD 3-clause too), and its game logic (QuakeC / `progs.dat`) is GPL-2.0. None of it is in this repository: the setup fetches pinned releases into a git-ignored folder. The engine stays a separate program in its own sandboxed frame, started with a message and sharing no code with the office; the Credits button shows the exact source and the licence texts the server ships. This is our reading of the licences, not legal advice; a lawyer's view is worth having before the office is public.
- **Quake is a trademark of id Software.** The panel and README say what the game is (the classic shooter, free levels from LibreQuake) and use no logo.
- Phones are not a target; neither is a gamepad (none is read by the office; the engine's own gamepad support is untried).
- **Out of scope:** playing together (co-op or any server), an admin switch, music, a bigger level pack, and `frame-src` on the office page (it would stop the game's window from even asking for an outside page; it needs the jam player's addresses and changes the office's headers).

### Not checked

- Firefox, Safari and a Mac (including the Ctrl+Delete key).
- Speed on real hardware, and sound by ear (the checks used a headless browser with fake devices).
- A gamepad.
- The office inside a company portal's own frame (only the same cookie rule, with a test page). When this meets the portal sign-in work, the cache and database names and the `/quake/` addresses need that branch's helpers.
- Loading a save through the game's own menu and then clicking the mouse: read in the engine's source (the menu closes), not run; a headless run that loaded a save by command with the title menu open failed because the engine takes no mouse while a menu shows.
- `tools/docker-smoke.ts` with its Quake lines was not run; the image itself was checked with and without `WITH_QUAKE=1` before the last merge of main.
- The browser runs were made just before the last merge of main into the branch; the merged tree passed the full gate (typecheck, suite, build, bots) and a short browser run in Chromium (start a level, walk, save, quit in the game, open again and load the save (same place), Back, with sound and picture arriving on both sides of a call all the way through). The longer runs were not repeated on it.
