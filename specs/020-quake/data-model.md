# Data Model: Quake (020)

Nothing is added to the world model, the protocol or `data/`. The server keeps no Quake state.

## Quake folder (on the server; `QUAKE_DIR`, default `quake/`)

Filled by `npm run quake:setup`; git-ignored. Read once when the server starts.

| File | What |
|---|---|
| `ftewebgl.js`, `ftewebgl.wasm` | the engine (FTEQW, GPL-2.0) |
| `pak0.pak`, `pak1.pak` | LibreQuake's game data |
| `licence-*.txt` | the licence and credits texts the Credits button links |
| `<file>.gz` | a gzip copy of each file that shrinks |
| `manifest.json` | written last: `{version, files: [{name, size, type, gz}], credits: [{name, what, source, licences: [{label, file}]}]}` |

Rules (`readManifest` in `shared/quake.ts`): `version` is 12 hex characters (the first 12 of the hash over the file hashes); at most 64 files; names are flat and never end in `.gz`; `type` is one of `text/javascript`, `application/wasm`, `application/octet-stream`, `text/plain; charset=utf-8`; every credit's licence file names a manifest file.

## `/quake/index.json`

`{installed:false}` or `{installed:true, version, files:[{name,size}], credits}`. Always 200, `no-cache`. Read by `readQuakeIndex`; anything that does not fit is treated as not installed.

## Browser storage

| Where | Name | Holds |
|---|---|---|
| Cache Storage | `shyft-quake-<version>` | the game files of that version; older versions are removed |
| IndexedDB | `shyft-quake`, store `saves` | the game's saved games and its settings file, by name |

## Saves

A kept name matches `fte/<name>.sav` (name: letters, digits, space, dot, dash, underscore; 1 to 64 characters, starting with a letter, digit or underscore) or is exactly `id1/fte.cfg`. Text is at most 2,000,000 characters, each a character code of 255 or less (the engine stores one byte per character). At most 64 saves and 32,000,000 characters together; at the limit the new save is refused and nothing old is removed.

## Saves file (Download saves / Load saves)

`quake-saves-YYYY-MM-DD.json`:

```json
{ "format": "shyft-quake-saves", "version": 1, "saves": { "fte/quick.sav": "…" } }
```

At most 40,000,000 bytes. Loading checks every field and every save with the rules above; all of it is kept or none of it.
