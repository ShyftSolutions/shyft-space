# Implementation Plan: Sign-in

**Branch**: `feat/sign-in` (part 1) and a later branch for part 2 | **Date**: 2026-12-15 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/016-sign-in/spec.md`

## Summary

With one setting switched on, only people signed in with their Shyft account can open the office, and the server takes who they are from that sign-in, never from a message. Switched off (the default), the office is exactly today's.

- One identity seam on the server: `SIGN_IN` unset or `off` creates nothing; `oidc` runs an OpenID Connect authorization-code flow with PKCE against the company's provider (research R1, R2).
- The sign-in is a signed cookie, not a server-side record, so restarts do not sign anyone out and no file is added to `data/` (R3).
- The gates are in one place: the socket upgrade, and `/api/*`, `/sprites/*`, `/objects/*` (R5).
- Shipped in two parts: **part 1 (server)** is built and is invisible with sign-in off; **part 2 (the page)** is the signed-out card, **Sign out**, the account-name default and the 401 and 4401 handling, and is not started.

**Technical approach**:
- **Pure rules**: `server/sign-in.ts` holds the settings parser, cookie sealing and opening, cookie names and `Set-Cookie` text, which paths are open, the `/api/me` answer, the account name and the one-day rule. No I/O, no clock of its own.
- **Runtime**: `server/oidc.ts` is the only importer of `openid-client`; the server loads it with a dynamic import only when sign-in is on.
- **Wiring**: `server/app.ts` (the gates, the identity at join, the sweep), `server/api.ts` (`/api/character`), `server/config.ts`, `server/index.ts`, `server/log-format.ts` (small, listed in Project Structure).
- **Try it without the company's provider**: `tools/fake-oidc.ts`, a pretend provider bound to `127.0.0.1`, used by the tests and by `npm run fake-issuer`.
- **Part 2** (`src/sign-in.ts` and small edits to `src/main.ts`, `src/join.ts`, `src/net.ts`, `index.html`, `src/style.css`) only reads `/api/me` and the close code; it adds no message.

## Technical Context

**Language/Version**: TypeScript (strict), Node 20+ server, browser client

**Primary Dependencies**: existing (`ws`, Vite, Vitest) plus **`openid-client` 6.9.1**, pinned exactly, under `dependencies` (the image installs without dev packages). It brings `jose` and `oauth4webapi` by the same author. See Complexity Tracking. Cookie signing uses `node:crypto`.

**Storage**: none new. No file or field in `data/`; `office-state.json` and every other format keep their shape (a user UUID from the provider passes the existing `isUuid`). Rollback is unsetting `SIGN_IN` or shipping the previous image.

**Testing**:
- Vitest unit, new: `tests/unit/sign-in.test.ts` (cookies, settings, paths, `/api/me`, names, the one-day rule) and `tests/unit/sign-in-config.test.ts` (settings, start line).
- Integration, new: `tests/integration/fake-oidc.test.ts` (the pretend provider), `sign-in-off.test.ts` (off is today; written first and green before any server change), `sign-in-flow.test.ts` (start, callback, sign-out, refusals, limits, provider down), `sign-in-privacy.test.ts` (gates, identity from the cookie only, no claims leak), `sign-in-max-stay.test.ts` (the one-day rule), with `sign-in-helpers.ts`.
- `tests/` changes against `main` are added files plus one type widening in `tests/integration/helpers.ts`; the earlier tests are not edited.
- Last full run (part 1, at the head of the branch): 217 files, 2118 tests; `npm run typecheck`, `npm run build` and `npm run docker:smoke` (including a start with sign-in on) clean.
- Browser check by hand on two try ports (sign-in off; sign-in on with the pretend provider, two windows, both views): passed, see quickstart.

**Target Platform**: desktop Chromium, Firefox, Safari

**Project Type**: web app (`shared/`, `server/`, `src/`)

**Performance Goals**: presence tick within 20 ms and 60 fps unchanged: the one check per socket is a single HMAC at upgrade, there is no sign-in code in the tick or message path except the join, and one sweep a minute walks the open sockets only with sign-in on.

**Constraints**:
- off is exactly today: no change to any message in `shared/protocol.ts`, no new saved file, earlier tests unedited;
- the identity comes from the cookie; the redirect address and the `Secure` choice come from `PUBLIC_URL`, never from `Host` or `X-Forwarded-*`;
- an open page is never cut by the 12-hour end, and a call is never cut by the one-day rule;
- the server stays the only gate on a public address, so every route that reaches data needs the cookie.

**Scale/Scope**: the documented office scale (about 50 people); 22 files in part 1 (10 new source and tool files, 6 new test files plus a helper, README, `package.json`, lockfile, the Vite proxy, the docker smoke step); part 2 about 8 files.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

**Scope line.** The constitution lists "accounts and auth beyond a simple admin token" as out of scope until specified. **This spec is that specification.** It adds optional sign-in and no billing, roles or accounts of its own (the accounts live with the provider). Paul's OK is pending, and the pull request stays a draft until then; nothing is switched on anywhere by this change.

| Principle | Check | Result |
|---|---|---|
| I. Gather parity, original assets | Gather asks for an account to enter a space and takes the display name from it (R6, **inferred**; the earlier captures show only an anonymous guest session). Differences, listed in the spec's Assumptions: no guests while sign-in is on, admin stays a key. No asset is added; the sign-in card (part 2) reuses the join card's look. | Pass |
| II. One world, many views | No change to the world model or either renderer. Sign-in happens before either view loads; once in, the top-down and first-person views behave as today. The card (part 2) shows before the views, so neither needs anything of its own. | Pass |
| III. Server-authoritative presence and privacy | Strengthened. The server decides who a connection is, from a signed cookie, and ignores the page's id; a socket without an identity is closed. Every route that reaches data is behind the cookie; the origin check still runs first. Claims, emails and cookie values are never sent to another page or logged (scope has no `email`); inputs (names, cookies, settings) are clamped; sign-in routes are rate-limited per address; `sign-in-privacy.test.ts` covers no cookie / tampered / expired / signed-out cookie, a message that tries to change who you are, the route walk, and what is sent and logged. Camera and microphone are untouched. Residual, out of scope: colleagues see each other's account id (not a secret); hiding ids is its own follow-up. | Pass |
| IV. Open sprite pipeline | No sprite, object or item format is added or changed. | N/A |
| V. Simple to run, tested at the core | Off by default: `npm install && npm run dev` is unchanged, the library is never loaded and no timer runs while off; the provider is optional configuration behind a seam. Rules are pure and unit-tested; each story has a quickstart scenario. One new dependency, justified below. | Pass, with one justified dependency |

**Post-design re-check**: Pass. The design adds one HTTP route family (`/auth/*`), one answer (`/api/me`), one close code (4401) and one runtime dependency; no message, saved file or format changes.

## Project Structure

### Documentation (this feature)

```text
specs/016-sign-in/
├── plan.md
├── research.md
├── quickstart.md
├── contracts/
│   └── http-and-close-codes.md
└── tasks.md
```

There is no `data-model.md`: nothing is saved; the cookie contents are in the contract.

### Source Code (repository root)

```text
server/
├── sign-in.ts      # NEW: pure rules (settings, cookies, open paths, /api/me, names, one-day rule)
├── oidc.ts         # NEW: the flow and the gates' runtime (the only openid-client importer)
├── app.ts          # ServerOptions.signIn(+Loader), /api/me, route + 401 gate, verifyClient identity, join identity, sweep
├── api.ts          # /api/character takes the id from the sign-in when on
├── config.ts       # SIGN_IN settings read with the others
├── index.ts        # passes the setting to startServer
└── log-format.ts   # "sign-in off|on" in the start line

tools/
├── fake-oidc.ts    # NEW: pretend provider (dev and test only; not in the image)
└── docker-smoke.ts # one more step: image starts with sign-in on

vite.config.ts      # '/auth' proxied to the server under npm run dev
package.json        # openid-client 6.9.1 (exact), script fake-issuer
README.md           # Signing in section, five Settings rows, a Deploying bullet

src/                # PART 2 (not built): sign-in.ts (pure), main.ts, join.ts, net.ts, index.html, style.css

tests/
├── unit/sign-in.test.ts, sign-in-config.test.ts
└── integration/fake-oidc.test.ts, sign-in-{off,flow,privacy,max-stay}.test.ts, sign-in-helpers.ts
```

**Structure Decision**: the existing single repo. The rules are split from the runtime as Arena, Jam and Pointing are, so nearly all of the behaviour is testable without a socket, and the one importer of the library is a single file that is not loaded when sign-in is off.

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| New dependency `openid-client` 6.9.1 (MIT; `jose`, `oauth4webapi`) | One call checks state, nonce, PKCE, issuer, audience, expiry and signature; already used in another company app | Hand-written sign-in is about 150 lines of security code to own and review; `oauth4webapi` alone is lower level and easier to misuse. Pinned exactly, loaded only when sign-in is on (Principle V) |
| A signed cookie instead of a stored session | A restart or release must not bounce every page through the provider and cut calls; no new file in `data/` | A memory store signs everyone out on each release; a file in `data/` is a new saved format. Cost: one person's sign-in cannot be cancelled early across a restart (see the spec's edge cases) |
| A pretend provider in `tools/` | Tests and try ports need a provider without waiting for the real one | Mocking the library would not test the real flow; the tool binds `127.0.0.1`, is imported only by tests and is outside the image |
| `http` issuer allowed on a loopback host only | The pretend provider is plain http | A test-only setting could be left on by mistake; deciding from the URL means the same rule serves tests and try ports and is useless in production |
| A one-minute sweep for the one-day rule | A call must never be cut and the limit must still apply | A per-socket timer costs a timer per person; the sweep exists only with sign-in on |
