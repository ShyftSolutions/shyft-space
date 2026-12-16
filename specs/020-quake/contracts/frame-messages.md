# Contract: the game's frame and the office page (020)

The frame is `sandbox allow-scripts allow-pointer-lock` (opaque origin, so events from it carry `origin === 'null'`). The two ends are `server/quake-frame/play.js` and `src/quake/` (`messages.ts`, `gate.ts`, `view.ts`).

## Frame to office

| Message | Fields | Meaning |
|---|---|---|
| `{quake:'ready'}` | none | the page has loaded and waits for the start |
| `{quake:'running'}` | none | the engine started |
| `{quake:'quit'}` | none | the game was quit inside the game |
| `{quake:'back'}` | none | Ctrl+Backspace was pressed in the frame |
| `{quake:'left'}` | none | the frame is leaving the game's page |
| `{quake:'failed', text}` | `text` at most 300 characters | the game would not start or stopped |
| `{quake:'save', name, text}` | the raw name and text; the office checks them (`checkSave`) | the engine wrote a file |

## Office to frame

One message, once per frame, only after `ready`:

`{quake:'start', wasm, engine, files, saves}` with `files` keyed by the engine's paths (`id1/pak0.pak`, `id1/pak1.pak`) and `saves` a map of name to text. The buffers are transferred, and so is one end of a message channel.

## Who is believed

- By the frame: a `start` only from its parent, only from the office's origin, only once; every other message from outside is stopped before the engine's own listener sees it.
- By the office: a window message only from its own frame's window with origin `null`. Before the start it counts `ready`, `back` and `left`. After the start the window counts `left` only, and everything else is read from the private line the frame's page was given (an unexpected shape is dropped; `ready` is ignored). A second load of the frame, or `left`, ends the reading for good and the game is closed with a line.
- Every text shown to the person goes in as text, never as markup.
