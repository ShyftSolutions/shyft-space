# Implementation Plan: The office screen

**Branch**: `018-office-screen` | **Date**: 2026-12-15 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/018-office-screen/spec.md`

## Summary

A client-only redesign of the overlay around both views. Pure rules decide which buttons the bar shows, where each piece may go, who gets a key press and which hint wins; the page only measures, asks those rules and writes the answer. No message, world-model, server-rule or saved-data change. The server gains one line: the content type of `.woff2` files.

## Technical Context

**Language/Version**: TypeScript (strict), Node for the server

**Primary Dependencies**: none added. Inter (SIL Open Font License 1.1) is a pair of font files in `src/fonts/`, with its licence.

**Storage**: none on the server. One browser flag, `keysSeen`, through `src/storage.ts`.

**Testing**: vitest for the rules, the style sheet and the colour pairs; a browser sweep (`tools/e2e/ui-sweep.mjs`) for the layout; `quickstart.md` with two browser windows

**Target Platform**: current desktop Chromium, Firefox and Safari

**Project Type**: web application (one client, one server, one shared model)

**Performance Goals**: 60 fps in both views (measured results in `tasks.md`, T018)

**Constraints**: the overlay is measured only when something it depends on changed, never on every frame

**Scale/Scope**: one page, about 660 px wide and up

## Design

- **Zones**: the overlay is a set of stacked zones (place, view switch and side panel, pills, call, chat, hint line, bar). `src/hudLayout.ts` holds the arithmetic; `src/hudZones.ts` measures once per change, in one animation frame, and writes only values that differ.
- **Bar**: `barButtons()` in `src/hudSlots.ts` gives the buttons for a person's rights and the match state.
- **Panels**: `src/hudPanels.ts` keeps one side panel open at a time and returns focus on Esc.
- **Keys**: `keyTarget()` in `src/hudKeys.ts` decides whether a key goes to the focused control or the game.
- **Share**: the button moved from the call panel to the bar. Its grey state is the client's guess; the server still decides.
- **Look**: colours are named tokens in `src/style.css`; `tests/unit/contrast.test.ts` checks the pairs. Canvas name tags use the same colours and typeface.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Result |
|---|---|---|
| I. Gather parity, original assets | The layout follows what Gather's office shows (a bottom bar, panels at the side); the differences are listed in the spec's Assumptions. The icons are our own and Inter is an open font. Nothing of Gather's is copied. | Pass |
| II. One world, many views | No world-model change. The bar, chip, panels and board are the same elements in both views; only the small map belongs to first person. A call, a share or the board goes on across a view switch. | Pass |
| III. Server-authoritative presence and privacy | No message or server rule changes and no new private context. The chip keeps the private-room mark, and microphone, camera and share states still show to the person and to others. | Pass |
| IV. Open sprite pipeline | No sprite, object or item format is touched. | N/A |
| V. Simple to run, tested at the core | No new dependency and one fewer outside service (the web font). The layout, bar, key, hint and text rules are pure modules with unit tests, and `quickstart.md` has a scenario per story. | Pass |

**Post-design re-check**: Pass.

## Project Structure

### Documentation (this feature)

```text
specs/018-office-screen/
├── spec.md
├── plan.md
├── quickstart.md
└── tasks.md
```

### Source Code (repository root)

```text
index.html                 the bar, chip, zones and cards
src/
├── fonts/                 Inter and its licence
├── hudLayout.ts           where each piece may go (pure)
├── hudZones.ts            measures the overlay and writes the layout
├── hudSlots.ts            which buttons the bar shows (pure)
├── hudPanels.ts           one side panel at a time
├── hudKeys.ts             who gets a key press (pure)
├── hudText.ts             chip, chat count, hints, reasons (pure)
├── main.ts, office-ui.ts, callPanel.ts, status.ts     wiring
├── arena/, pointing/, builder/, desk-look/, pets-panel.ts     the same panels in the new places and colours
├── render2d.ts            name tags
└── style.css
server/app.ts              content type for .woff2
tests/unit/                hud-*, place-chip, chat-ui, keys-card, name-tag, contrast, no-outside-urls, perf-gate
tools/e2e/                 the layout sweep follows the new pieces
```

**Structure Decision**: the existing single project. The new modules sit in `src/` because nothing in them is shared with the server.

## Complexity Tracking

No violations.
