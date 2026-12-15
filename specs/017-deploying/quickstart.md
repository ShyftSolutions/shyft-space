# Quickstart: Deploying the office (017)

## Setup

```bash
npm install
npm test
export DATA=$(mktemp -d)/data      # a throwaway data folder for the steps below
```

The steps use port 3352. The page steps (a desk, a call, the admin link) need a built client: `npm run build` first.

## US1: run the office from an image and settings

1. Build and start the image (README, Deploying):

   ```sh
   docker build --build-arg GIT_SHA=$(git rev-parse --short HEAD) -t shyft-office .
   docker run -d --name office -e DATA_DIR=/data -v office-data:/data -p 127.0.0.1:3390:3001 shyft-office
   ```

   Open `http://localhost:3390`. `docker logs office` shows one start line (address, version, commit, `data /data`, `names in logs off`, yes or no for the admin token, relay and item helper) and no secret.
2. The same office from the source folder, with the command the image runs, is `PORT=3352 DATA_DIR=$DATA node --import tsx server/index.ts` (Ctrl-C stops it).
3. A bad setting stops it with exit code 1 and one line:

   ```bash
   PORT=abc DATA_DIR=$DATA node --import tsx server/index.ts; echo "exit $?"
   ```

   Expected: `Shyft Office server could not start: PORT must be a whole number from 0 to 65535, not "abc"` and `exit 1`. `MAX_SOCKETS=0`, `TURN_SECRET=short` with a `TURN_URL`, and `FRAME_ANCESTORS='https://portal.example;x'` each name their setting and repeat no secret; a `DATA_DIR` under a plain file names that folder.
4. `npm run docker:smoke` builds and checks the image on 127.0.0.1 only (or on `SMOKE_NET`) and removes only what it made.

## US2: stop and restart without losing work

1. Start, probe and stop by signal:

   ```bash
   PORT=3352 DATA_DIR=$DATA node --import tsx server/index.ts &
   OFFICE=$!; sleep 4
   curl -si localhost:3352/health     # 200, {"ok":true,"version":…,"commit":…,"uptime_s":…}
   curl -si localhost:3352/ready      # 200, {"ok":true}
   curl -si -X POST localhost:3352/health | head -1     # 405
   kill -TERM $OFFICE; wait $OFFICE; echo "exit $?"     # exit 0 within a few seconds
   ```

2. With the client built, open two windows, claim a desk, send `SIGTERM`, start again with the same `DATA_DIR`: both pages reconnect and the desk is still claimed. For the image: `docker stop office`, `docker start office` (stop grace of at least 15 seconds).
3. Automated: `npm test -- tests/integration/shutdown.test.ts tests/integration/health.test.ts tests/integration/entry.test.ts`.

## US3: calls across strict networks

1. Make one secret with `openssl rand -hex 32` and give it to the office and to coturn. coturn gets the lines in the README (Deploying, Calls): `use-auth-secret`, `static-auth-secret=<the same value as TURN_SECRET>`, `realm`, `no-multicast-peers` and the `denied-peer-ip` ranges that keep the relay out of private networks; open 3478 (UDP and TCP), 5349 (TLS) and its relay port range.
2. Start the office with the relay (`relay.example.com` stands for your relay):

   ```bash
   PORT=3352 DATA_DIR=$DATA TURN_URL='turn:relay.example.com:3478,turns:relay.example.com:5349' TURN_SECRET=$(openssl rand -hex 32) node --import tsx server/index.ts
   ```

   The start line says `TURN relay yes (time-limited, 24 h)` and never shows the value. `TURN_TTL_S` (600 to 172800) changes the lifetime.
3. Two people join: each welcome lists STUN, then the relay with its own login (`<expiry>:<8 hex>`). Half a lifetime later each page gets an `ice` message with a new one; a running call is not interrupted. Automated: `npm test -- tests/integration/relay.test.ts tests/unit/media-relay-refresh.test.ts`.
4. Refused at start: `TURN_SECRET` under 32 characters, without `TURN_URL`, or with `TURN_USER`; a `turn:` address with no login.
5. Needs a real relay (not run here): two people on networks that block direct calls start a call and the browser's WebRTC internals page shows a relay candidate in use.

## US4: back up, check and go back

1. Make a copy while the office runs (README, Backups and going back):

   ```sh
   npm run backup -- --to /path/to/backups
   npm run backup -- --to /path/to/backups --keep 7
   ```

   Each prints one line per step and `Wrote MANIFEST.json: office-<stamp> is a finished copy`. `DATA_DIR` or `--from <folder>` says which data folder.
2. Check it:

   ```sh
   npm run backup -- --check /path/to/backups/office-20261215T015500Z
   ```

   Expect four `PASS` lines (files, start, health, start-up log), `Check passed` and exit 0. Change one byte of a copied file and run it again: `FAIL files: <file> …`, exit 1, no `shyft-check-` folder left in the temp folder.
3. Go back to a copy, from the source folder (README): stop the office (`docker stop office`, or Ctrl+C on `npm start`); move the data folder aside, for example `mv data data.before-restore`, and keep it until the office runs well again; copy the chosen copy's contents in, without its manifest:

   ```sh
   mkdir data
   cp -a /path/to/backups/office-20261215T015500Z/. data/
   rm data/MANIFEST.json
   ```

   Start the office again; a desk claimed before the copy is claimed again.
4. In a container, copies live on the volume: `docker exec office npm run backup -- --to /data/backups --keep 7`. To go back to one, stop the office and run a one-off container on the same named volume (`-v office-data:/data`):

   ```sh
   docker stop office
   docker run --rm -v office-data:/data -e COPY=office-20261215T015500Z --entrypoint sh shyft-office -c '
     set -e; cd /data
     test -f "backups/$COPY/MANIFEST.json" || { echo "no finished copy backups/$COPY"; exit 1; }
     aside=before-restore-$(date -u +%Y%m%dT%H%M%SZ); mkdir "$aside"
     for f in *; do case "$f" in backups|before-restore-*|lost+found) ;; *) mv "$f" "$aside/" ;; esac; done
     cp -a "backups/$COPY/." .
     rm MANIFEST.json'
   docker start office
   ```

   Once the office runs well remove the `before-restore-<time>` folder.
5. Refusals end 1 with one line (`--to` inside the data folder, `--keep 0`, no `--to`). Automated: `npm test -- tests/unit/backup.test.ts tests/integration/backup-restore.test.ts`.

## US5: safe on day one

1. Headers, with an https `PUBLIC_URL` so HSTS shows:

   ```bash
   PORT=3352 DATA_DIR=$DATA PUBLIC_URL=https://office.example.com FRAME_ANCESTORS='https://portal.example.com' node --import tsx server/index.ts &
   OFFICE=$!; sleep 4
   curl -si localhost:3352/health | grep -iE 'x-content|referrer|permissions|content-security|strict-transport'
   kill -TERM $OFFICE
   ```

   Expect `nosniff`, `strict-origin-when-cross-origin`, `camera=(self), microphone=(self), display-capture=(self)`, `frame-ancestors 'self' https://portal.example.com; base-uri 'self'; object-src 'none'` and `max-age=15552000`; the same on `/`, a file, an `/api` answer and a missing file. With no `PUBLIC_URL`, or an `http://` one, there is no `Strict-Transport-Security`.
2. Connection limits, with the proxy trusted so each forwarded address counts on its own:

   ```bash
   PORT=3352 DATA_DIR=$DATA MAX_SOCKETS_PER_ADDRESS=2 TRUST_PROXY=1 node --import tsx server/index.ts &
   OFFICE=$!; sleep 4
   ws() { curl -s -o /dev/null -w '%{http_code}\n' --max-time 3 -N -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' -H "X-Forwarded-For: $1" http://localhost:3352/ws; }
   ws 203.0.113.7 & A=$!; ws 203.0.113.7 & B=$!; sleep 1; ws 203.0.113.7; wait $A $B
   kill -TERM $OFFICE
   ```

   The first two print `101` and the third `429`; the same call from `203.0.113.8` prints `101`. With `MAX_SOCKETS=2` the third socket from any address gets `503`. The log names the setting to raise, once a minute at most.
3. The admin key (needs the built client): start with `ADMIN_TOKEN=letmein` and open `http://localhost:3352/#admin=letmein`. The Admin button is there, the address bar shows no `admin=`, a reload keeps you an admin for this tab, and `#admin=` with nothing after it forgets the key; `?admin=letmein` still works.
4. Automated: `npm test -- tests/integration/headers.test.ts tests/integration/socket-limits.test.ts tests/unit/safety-headers.test.ts tests/unit/admin-key.test.ts`.

## Edge checks

- `PORT` empty means 3001; `PORT=0` picks a free port. A second stop signal ends the process at once with 1.
- With `TRUST_PROXY` off and a proxy in front, every visitor counts as the proxy's address: the 101st open connection gets 429. Set `TRUST_PROXY`, or raise the limit.
- A `FRAME_ANCESTORS` entry with a path, `*`, a user name, a semicolon or a quote stops the office at start.
- `--check` in a read-only container with no temp folder: `FAIL start: no writable temp folder (set TMPDIR)`, exit 1; with `--tmpfs /tmp` on `docker run` it passes.
- A copy written by a newer office is refused by an older one; keep the previous image when upgrading.
