# Implementation Plan: Signing in through a company portal

**Branch**: `feat/portal-sign-in` (a draft pull request on top of `feat/sign-in`) | **Date**: 2026-12-15 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/019-portal-sign-in/spec.md`

## Summary

A second way to sign in: the office runs behind a company portal at `/apps/<name>/`; the portal signs people in and sends a signed token, good for 60 seconds, on every request; the office checks it and takes the person from it. Off by default. No WebSocket message, saved file or world-model change. The same release makes half-set sign-in settings refuse to start in both ways of signing in (this replaces two sentences of [016's FR-001](../016-sign-in/spec.md); see the spec).

- `SIGN_IN=portal` beside `off` and `oidc`, with three required settings and one optional (research is in the spec's Context and the decisions below).
- One new runtime file, `server/portal.ts`, behind the seam `server/oidc.ts` already uses; the only importer of `jose`, loaded only in this mode.
- The page learns where it is served from (`src/base.ts`) so it works under `/apps/<name>/`, and learns what to do when a sign-in ends (`src/portal-session.ts`, `src/portal-client.ts`, `src/signed-out.ts`).
- A pretend portal (`tools/fake-portal.ts`) and bots that can go through it, so all of it is tested without the company's portal.

## Technical Context

**Language/Version**: TypeScript (strict), Node 20+ server, browser client

**Primary Dependencies**: existing plus **`jose` 6.3.1**, pinned exactly, under `dependencies` (the image installs without dev packages). It was already in the lockfile through `openid-client`; it is now also a direct dependency. MIT, no dependencies of its own. See Complexity Tracking.

**Storage**: none new on the server. In the browser, every stored name gets the prefix when the page has one (`src/storage.ts`, `src/admin-key.ts`, `src/jam/mixer.ts`); without a prefix the names are unchanged.

**Testing**:
- Unit: `tests/unit/portal-config.test.ts` (settings, both ways, the refusals), `portal-claims.test.ts` (who a token is about), `page.test.ts` (prefix taking off and writing in), `base.test.ts`, `addresses-scan.test.ts` (fails on any new bare `/api`, `/sprites`, `/objects`, `/ws` address or direct storage use), `portal-session.test.ts`, `portal-client.test.ts`, `signed-out.test.ts`, `net-close-hook.test.ts`, `bots-options.test.ts`; `tests/unit/config.test.ts` has the one edit the new rule needs.
- Integration, new: `tests/integration/fake-portal.test.ts` (the pretend portal), `portal-sign-in.test.ts` (every token fault, key rotation and outages, refused sockets, both prefix ways, limits per person, roles, session mismatch), `portal-privacy.test.ts` (nothing of the token but the name leaves the server), `bots-portal.test.ts`, with `portal-helpers.ts`.
- Unedited and green: `sign-in-off`, `sign-in-flow`, `socket-limits` and `net.test.ts`.
- Full checks on the last code commit: `npm run typecheck`, `npm test` (294 files, 4311 tests) and `npm run build`, all clean.
- Load check: `npm run bots -- --count 25 --groups 5x5` passes directly and through the pretend portal; the slowest link recompute on the way was 4.51 ms (budget 20 ms).
- Browser runs through the pretend portal, two people with a pretend camera and microphone, the prefix kept and taken off, both views: all steps pass (both join under their account names, video on both sides within 1.1 s of coming into range, a sprite sheet and an uploaded object load, drafts survive a reload, nothing asked outside the prefix, the card, the notice, the devices off, no connection for 30 s after the card, back by itself after 1011 and 1012). The same build at the root with sign-in off asks nothing new.
- `npm run docker:smoke` passes: the image starts in portal mode (`/health` 200, `/` 401 without a token), and one sign-in setting without `SIGN_IN` stops it with one line.
- Not yet done: `npm run dev` on this branch, the users' try, anything against a real portal.

**Target Platform**: desktop Chromium, Firefox, Safari; the office behind a reverse proxy or portal

**Project Type**: web app (`shared/`, `server/`, `src/`)

**Performance Goals**: presence tick within 20 ms and 60 fps unchanged: the token is checked once per request or upgrade, a signature check and a lookup; nothing portal-related runs in the tick or the message path.

**Constraints**:
- off is exactly today: no change to any message in `shared/protocol.ts`, no new saved file, earlier tests unedited, the page is byte for byte a root build when there is no prefix;
- the identity comes from the token only; the prefix comes from the setting, never from a header;
- nothing of the token except the person's id, name, times and admin flag is kept, shown or logged;
- a refused socket must never be able to crash or flood the office.

**Scale/Scope**: the documented office scale (about 50 people); 51 files on top of the sign-in branch (9 new source and tool files, 18 new or edited test files, 20 more edited files under `server/`, `src/`, `tools/` and `index.html`, plus README, `package.json`, the lockfile and `vite.config.ts`).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

**Scope line.** Accounts and auth beyond the admin token are out of scope until specified; [016](../016-sign-in/spec.md) is that specification and this one extends it with a second source of identity. It adds no accounts, roles or billing of its own. The pull request is a draft on top of the sign-in pull request and nothing is switched on anywhere by it.

| Principle | Check | Result |
|---|---|---|
| I. Gather parity, original assets | Gather has no company portal; this is a deployment choice. No asset is added; the card and the notice use the existing look. Differences on purpose are listed in the spec's Assumptions (no guests while on; a fixed name behind a portal). | Pass |
| II. One world, many views | No change to the world model or either renderer. The check happens before either view; the card and the notice are page elements that look the same in both views. | Pass |
| III. Server-authoritative presence and privacy | Who is who: **stronger**. A signed token is checked on every request and on every upgrade; the id and the name come from it and the page cannot change them; email, groups and token ids never leave the check (tests search every frame, answer and log line for the address); a refused socket is inert; a session token that belongs to someone else is useless (403); inputs and settings are clamped; camera, microphone and share go off when the card shows. **Weaker in one way that comes with the portal and that this feature cannot fix: every app behind the portal shares one web address with the office, so the browser treats them all as one site.** A page of another app (or a flaw in a script of one) can open the office's socket and API as the signed-in person, read what the office keeps in that browser, and has the same camera and microphone permission. The office's part is to put its own name in front of what it stores (tidiness, not a wall), to say so in the README, and to leave the choice of way to the people who run it. | Pass, with one stated weakness |
| IV. Open sprite pipeline | No sprite, object or item format is added or changed; addresses stay bare on the wire and the page prefixes them when it sets a picture. | N/A |
| V. Simple to run, tested at the core | Off by default; `npm install && npm run dev` unchanged; `jose` is never loaded when off; the pretend portal needs no network. Rules are pure and unit-tested (settings, claims, page, prefix, session reasoning); each story has a quickstart scenario. One dependency, justified below. | Pass, with one justified dependency |

**Post-design re-check**: Pass. The design adds no message, no saved file and no format; it adds one runtime file, one answer's extra fields, one close code the page reads (4403, sent by the portal), a few settings and one dependency.

## Decisions

| # | Decision | Why |
|---|---|---|
| D1 | `SIGN_IN=portal` beside `off` and `oidc`; the portal's own names for its settings (`SHYFT_PORTAL_ISSUER`, `SHYFT_PORTAL_JWKS_URL`, `SHYFT_APP_AUD`); half-set settings and settings of both ways refuse to start; `SIGN_IN=off` written out is a choice | One switch, so never both. Forgetting the switch must not leave an open office that looks protected |
| D2 | `server/portal.ts` implements the seam `server/oidc.ts` uses, plus `prepare(req)` that checks once per request and keeps the result; the identity lookups stay synchronous | Smallest change to `server/app.ts`; the `oidc` mode is untouched |
| D3 | The check is the portal's own rules, stricter in three places: `exp` must be present, only RS/ES algorithms, `user_id` must be a UUID | `user_id` is the same provider user id as in `oidc` mode, so desks and characters carry over |
| D4 | Everything needs a token, the page too; 401 for a bad token, 503 when the keys cannot be read | The office's own address may be reachable; a portal hiccup must not tell people to sign in again |
| D5 | A refused upgrade is accepted and closed 4401, inert, cut after 2 s, at most 20 | A browser cannot read a refused upgrade (it sees 1006) |
| D6 | Name and member id come from the token and cannot be edited; the join card shows the name as text | The account behind the portal is the person. Differs from `oidc`, where the name can be edited |
| D7 | Admin by `PORTAL_ADMIN_ROLE` only; `member` refused | Everyone would be admin otherwise |
| D8 | On `/api`, the session token's person must be the token's person (403 otherwise) | Someone else's session token is useless (Principle III) |
| D9 | Socket and character-lookup limits count per person | The portal sends no visitor address |
| D10 | Prefix `/apps/<slug>` from the setting; taken off once, on a whole segment, for HTTP and upgrades; bare paths served too; the server writes the prefix and one `<meta name="office">` tag into the page; the page builds every address from the tag | Works with the portal keeping or taking off the prefix, with or without the trailing slash |
| D11 | The portal's origin is an allowed origin; no HSTS in this mode | The portal rewrites `Host`; the header would speak for its address |
| D12 | The page asks `/api/me` (no redirects) after 4401, 4403 or a socket that never opened; at most one such reconnect a minute | Without asking, a signed-out page would retry for ever |
| D13 | One card for 4401 and 4403, in both views, devices off | Principle III; plain words |
| D14 | A notice 10 minutes before the end, from a duration at each connect, kept as a local time | No clock comparison between machines |
| D15 | `/.well-known/app-roles` answers without a token | The portal's form reads it |
| D16 | The one-day longest stay of 016 stays as the backstop | Nothing to build |

## Project Structure

### Documentation (this feature)

```text
specs/019-portal-sign-in/
├── plan.md
├── spec.md
├── quickstart.md
├── contracts/
│   └── http-and-close-codes.md
└── tasks.md
```

There is no `data-model.md`: nothing is saved. There is no `research.md`: the findings are in the spec's Context and Assumptions and in the decisions above.

### Source Code (repository root)

```text
server/
├── portal.ts       # NEW: checks the token (the only jose importer, loaded only in this mode)
├── page.ts         # NEW: pure: take the prefix off a path, write it into the page
├── sign-in.ts      # union config, settings of both ways and their refusals, portalIdentity, portalMe, appRoles
├── app.ts          # prepare step, prefix, gate, refused sockets, per-person limits, app-roles, /api/me
├── api.ts          # 403 not-your-session; /api/character for the token's person
├── clean-name.ts   # NEW: the one rule for what a display name may hold, whoever it comes from
├── config.ts, log-format.ts   # settings read, "sign-in portal" in the start line
└── oidc.ts         # types only: its config type is its own, and the seam gains the optional prepare step

src/
├── base.ts, storage.ts, admin-key.ts, jam/mixer.ts   # NEW/edited: every address and stored name from one place
├── art.ts, custom-objects.ts, world-client.ts, net.ts, studio/helper-ui.ts   # addresses through at()
├── portal-session.ts   # NEW: pure reasoning (probe answer, what to do after a close, the notice)
├── portal-client.ts, signed-out.ts   # NEW: the requests, timers and the card
└── join.ts, main.ts, style.css       # id and name from /api/me, wiring, card style

tools/
├── fake-portal.ts   # NEW: pretend portal (dev and test only; not in the image)
├── bots.ts, bots-options.ts   # --url with OFFICE_BOTS_TOKEN / OFFICE_BOTS_COOKIE
└── docker-smoke.ts  # two more steps: a portal-mode start, a sign-in setting without SIGN_IN

index.html, vite.config.ts, package.json, README.md   # the meta tag, base './', jose and fake-portal script, "Behind a company portal"

tests/   # as in Technical Context
```

**Structure Decision**: the existing single repo. The rules are split from the runtime as in 016: the settings, the claims, the prefix and the page's reasoning are pure; the network is in two files that are not loaded when sign-in is off or the other way is used.

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| New direct dependency `jose` 6.3.1 (MIT, no dependencies) | Checks a token's signature, algorithm, issuer, audience and times and reads the portal's key set with caching | Hand-written signature checking is security code to own and review. It is already installed through `openid-client`; the company's own checking package is private and not usable here |
| A pretend portal in `tools/` | Tests and try ports need a portal without waiting for the real one, and must be able to send every broken token | Mocks would not test the real header, prefix and socket handling. It binds `127.0.0.1`, is imported only by tests and is outside the image; it signs with `node:crypto`, not `jose`, so the two sides are independent |
| A prefix written into the page by the server, plus a meta tag | The same build must serve at the root and under `/apps/<name>/`, with the portal keeping or taking off the prefix | A build per prefix would break "one image"; a header-driven prefix would let a request decide it |
| A refused socket is accepted and then closed | A browser cannot read why an upgrade was refused | A plain 401 would make the page retry for ever; the cost (an inert socket for at most 2 s, at most 20 at once) is bounded and tested |
| Refusing to start on half-set settings in both ways | An office that looks protected must not run open | It changes the first way too (016), which is why the spec says so and replaces two sentences there |
