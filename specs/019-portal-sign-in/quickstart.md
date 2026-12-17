# Quickstart: Signing in through a company portal (019)

Every scenario uses the pretend portal, so no company portal is needed. A try port is any free port from 3320 up; the pretend portal uses 3400 here. Camera and microphone work on `localhost` and `127.0.0.1`.

## Setup

```bash
npm install
npm test            # includes the portal unit and integration tests
npm run build       # the office's page comes from dist/
```

Start the pretend portal in one terminal and the office in another:

```bash
npm run fake-portal -- --port 3400 --target http://127.0.0.1:3321
# prints the sign-in links, the controls and a personal token

SIGN_IN=portal SHYFT_PORTAL_ISSUER=http://127.0.0.1:3400 SHYFT_PORTAL_JWKS_URL=http://127.0.0.1:3400/.well-known/jwks.json \
  SHYFT_APP_AUD=office PORT=3321 DATA_DIR=/tmp/office-try npm start
```

The start line ends `sign-in portal` and shows no setting's value. The people are Alex and Sam; the controls are links on the pretend portal (`/pretend/...`, printed at start).

## US1: land in the office as myself

1. In one browser profile open `http://127.0.0.1:3400/login?as=alex`, then `http://127.0.0.1:3400/apps/office/`. The join card says "Signed in as Alex Rivera" and its name is text, not a field.
2. In a second profile do the same as `sam`. Both join, walk together (press the view key for first person) and the call connects.
3. `curl -s http://127.0.0.1:3321/health` answers 200 without a token; `curl -s -i http://127.0.0.1:3321/` answers 401 and one plain line (this is the office's own address, no portal).

## US5: the prefix, kept and taken off

1. With the portal's default, the page loads at `/apps/office/`, with and without the trailing slash.
2. Open `http://127.0.0.1:3400/pretend/keep-prefix?value=0` (the portal now takes the prefix off) and reload: the page, its pictures and the socket still work.
3. Open `http://127.0.0.1:3400/pretend/outside` after loading one character sprite and one uploaded object: it lists nothing outside `/apps/office/`.

## US2 and US3: no token, no way in; nobody can act as me

1. `npm test -- tests/integration/portal-sign-in.test.ts tests/integration/portal-privacy.test.ts` runs every broken token (wrong audience, expired, missing, other issuer, `alg: none`, `HS256` with the public key, no `exp`, unknown key, token in the address), key rotation, the key set down and back, a refused socket that sends a join, a big frame and broken bytes, a session token of another person (403), and a search of every frame, answer and log line for the account's address.
2. By hand: open `http://127.0.0.1:3400/pretend/fault?value=audience`, reload: 401, one plain line. Clear it with `?value=` (empty). Open `/pretend/keys-down?value=1`, reload: 503, not 401.
3. In Sam's window set the stored member id to Alex's and reload: Sam is still Sam.

## US4: off is today; half-set settings refuse to start

1. `PORT=3322 npm start` with no sign-in setting: the start line ends `sign-in off`, the page is what `npm run build` made.
2. `SHYFT_APP_AUD=office PORT=3322 npm start`: it refuses, with one line naming `SHYFT_APP_AUD` and both ways out. The same with `OIDC_CLIENT_ID=x`.
3. `SIGN_IN=off SHYFT_APP_AUD=office PORT=3322 npm start`: it starts without sign-in.
4. `SIGN_IN=portal OIDC_CLIENT_ID=x ...`: it refuses.

## US6: my sign-in ends

1. In Alex's window open `http://127.0.0.1:3400/pretend/end-session?as=alex`: Alex's page shows "You're signed out of the office. Sign in again to come back." in both views, the camera and microphone lights go out, and no request or socket follows for 30 seconds. Sam stays connected.
2. Press the button: the page loads again; sign in at `/login?as=alex` and the office opens.
3. `/pretend/role?as=alex&value=admin` (or `/pretend/disable?as=alex`): the page shows "Your access to the office has changed. Open it again to carry on."
4. `/pretend/restart?value=3000` and `/pretend/drop-app`: the page reconnects by itself, no card.
5. `/pretend/session-seconds?value=700` and sign in again: ten minutes before the end a notice reads "Your sign-in ends in N minutes. You'll be asked to sign in again, and a call you're in will end."

## US7: limits per person and admin

1. `npm test -- tests/integration/portal-sign-in.test.ts` covers 101 people from one address (all let in), one person's sockets over the limit (the test sets it to 2; the default is 100) refused with 429, and the admin role with `PORTAL_ADMIN_ROLE` set and unset.
2. `curl -s http://127.0.0.1:3321/.well-known/app-roles` lists the roles with no token.

## US8: the load check

```bash
npm run bots -- --count 25 --groups 5x5                                   # directly: the tool starts its own office
OFFICE_BOTS_TOKEN=<the personal token the pretend portal printed> \
  npm run bots -- --url ws://127.0.0.1:3400/apps/office/ws --count 25 --groups 5x5
```

Both end with every player linked to exactly the people in its group. `--pets` and `--door` with `--url` refuse in one line. The image: `npm run docker:smoke` includes a portal-mode start (`/health` 200, `/` 401) and a sign-in setting without `SIGN_IN` (refuses).

## Stop

Press Ctrl-C in both terminals and remove `/tmp/office-try`; no try port is left running.
