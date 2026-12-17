# Research: Quake (020)

## R1. Gather parity (Principle I)

| Question | Finding | Status |
|---|---|---|
| Does Gather have Quake or a game launcher? | No Quake known. Its objects can carry an embedded website that opens a page over the map; it offers ready-made game objects. | **inferred** |
| Who sees it? | Only the person who opened it; others see the avatar standing there. | **inferred** |

- **Decision**: an original feature, started from the Arena panel as a full-window layer; the avatar stays put and others see nothing of the game.

## R2. Which engine

| Option | For | Against |
|---|---|---|
| **A. FTEQW, compiled for the web** (chosen) | Mature, the real engine, runs the free data, can host games later | 6 MB, GPL-2.0, a large foreign program |
| B. QuakeShack (TypeScript engine) | Closest to our stack | Young |
| C. Rebuild Quake ourselves | Ours | Not Quake |

- **Decision**: A, pinned to a release (c781d13, 2025-09-27), checked by sha256.

## R3. Which game data

- id Software's files stay their copyright; the shareware licence lets service providers pass it on only compressed and only as a whole, and forbids commercial use. Serving the unpacked files to every visitor is none of that.
- **Decision**: LibreQuake v0.09-beta ("lite"): levels, models, textures and sounds BSD 3-clause (some from Freedoom, BSD 3-clause too), its game logic GPL-2.0; 13 deathmatch levels. It is a beta and may hold placeholders. No music (28 MB).

## R4. Licences and the repository

- The GPL asks that whoever is sent the engine can get its source. The Credits button links the exact upstream commit and the licence texts the server ships.
- Two separate programs side by side, talking at arm's length, are "mere aggregation" in the GPL FAQ's terms; the engine stays in its own frame with its own files, started with a message. Importing engine code into the client would not be that, and none is.
- Nothing of the engine or the data is committed: the setup fetches pinned releases into a git-ignored folder (`/quake/`).
- This is our reading, not legal advice.

## R5. Where the game runs

| Option | For | Against |
|---|---|---|
| Same-origin page (the first try-out) | Simplest; HTTP cache works | The game could read the office's storage (member id, admin key) |
| **Sandboxed frame with an opaque origin** (chosen) | No office data reachable; no network by policy | Files and saves cross by message; no HTTP cache for the frame |

- **Decision**: the sandboxed frame. The browser runs showed the engine works inside it: menu, level, save, load, quit, pointer lock, with no policy violation, and its one `eval` path not hit in those paths.

## R6. What the engine writes

- Saved games `fte/quick.sav` (menu, `save quick`), `fte/lq_quick.sav` (F6) and `fte/<typed>.sav`; the settings file `id1/fte.cfg` (on `cfg_save`, or by itself with `cfg_save_auto 1`). A level change writes no autosave. Screenshots cannot be written.
- The engine runs `id1/fte.cfg` as commands at start, so no other command file is ever kept; only these names are.

## R7. Hardening that came out of review and the browser runs

- Data handed over under the wrong names (`pak0.pak` instead of `id1/pak0.pak`): fixed, with one map in `shared/quake.ts`.
- A loaded saves file could have sent the frame to an outside page: the frame is closed on any second load; only `.sav` files in `fte/` and the one `id1/fte.cfg` are kept.
- A page the frame is sent to could still send what the game's page sends: the private line, then only `left` from the window.
- The game's page carries its script inline, named by hash, so it asks for nothing after itself.

## R8. Not settled

- Firefox, Safari, real-hardware speed, sound by ear and a gamepad: not checked.
- `frame-src` on the office page would stop the frame even asking for an outside page; it needs the jam player's addresses and changes the office's headers. Left open.
