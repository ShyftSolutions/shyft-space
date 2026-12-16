# Quickstart: Sign-in (016)

Part 1 (the server) is built; steps marked **part 2** need the page work. A try port is any free port from 3320 up.

## Setup

```bash
npm install
npm test            # includes the sign-in unit and integration tests
npm run build
```

## US4: off is exactly today

1. `PORT=3320 npm start` with no sign-in settings. The start line ends `... sign-in off`.
2. Open `http://localhost:3320` in two windows: the join card appears, both walk in, the call connects. No request to `/auth/*` is made.
3. `curl -s localhost:3320/api/me` prints `{"signIn":"off"}`. `curl -s -o /dev/null -w '%{http_code}' localhost:3320/auth/start` prints `200` (the page, as for any path).

## US1 and US2: on, with the pretend provider

1. `npm run fake-issuer -- --port 3399 --redirect http://localhost:3321/auth/callback` (it prints the settings; it binds `127.0.0.1` only).
2. Start the server with those settings:
   `SIGN_IN=oidc OIDC_ISSUER_URL=http://127.0.0.1:3399 OIDC_CLIENT_ID=office OIDC_CLIENT_SECRET=pretend-secret SESSION_SECRET=$(openssl rand -hex 32) PUBLIC_URL=http://localhost:3321 PORT=3321 npm start`. The start line says `sign-in on` and shows no secret.
3. Without signing in: `curl -s -o /dev/null -w '%{http_code}' localhost:3321/sprites/x.png` prints `401`; a WebSocket to `/ws` is refused 401. (Before part 2 the page loads but keeps reconnecting.)
4. Open `http://localhost:3321/auth/start`, choose **Sign in as Alex**: back on `/`; `/api/me` shows Alex's id and name; join and walk (press the view key for first person).
5. A second browser profile signs in as Sam the same way; both are in the office and the call connects.
6. Choose **Sign in with a non-UUID subject** on the pretend page: a plain page about the subject mode, and one line in the server log naming the fix.
7. Choose **Refuse**: back on `/` with `/api/me` answering `note: failed`.

## US3: nobody can act as me

1. In Sam's window, set the stored member id to Alex's id and reload. Sam is still Sam: the welcome and Alex's view show Sam's own id; desk claims stay Sam's.
2. `curl` `/api/character` with Sam's cookie and `X-Shyft-Member: <Alex's id>`: it answers Sam's look.

## US5: sign out (server) and the name (part 2)

1. In Alex's window run `fetch('/auth/sign-out', {method: 'POST'})`: Alex's tabs close (4401) and `/api/me` answers `signedIn:false, note:'signed-out'`. Sam stays connected.
2. **Part 2**: the join card says "Alex"; change it and Sam sees the new name. The bar's own-name menu has **Sign out**; after it the card says "You signed out." with **Sign in with Shyft**.

## US6: one day at most

1. `npm test -- tests/integration/sign-in-max-stay.test.ts` moves the clock 25 hours: a person alone is closed with 4401 within one sweep; a person in a call stays until the call ends; under 24 hours nothing happens; with sign-in off no timer exists.

## US7: the page tells me (part 2)

1. Stop and restart the server while in a call: the page reconnects without a prompt (the cookie survives). Sign out in another tab: this page stops retrying and shows the card.
2. With sign-in off the reconnect loop is unchanged.

## Stop

Press Ctrl-C in both terminals; no try port is left running.
