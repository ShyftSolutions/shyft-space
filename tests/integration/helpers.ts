import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { WebSocket } from 'ws';
import { startServer, type RunningServer, type ServerOptions } from '../../server/app';
import { SPAWN } from '../../shared/map';
import type { ClientMsg, Link, PlayerState, ServerMsg } from '../../shared/protocol';

export async function startTestServer(opts: Partial<ServerOptions> = {}): Promise<RunningServer> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-test-'));
  // The speed check is off here: most tests stand people where they need them with `at()`, a jump. The wall check stays on.
  // tests/integration/ws-move-checks.test.ts runs with it on, as production does.
  // New open-floor pairs link at once here, as most tests expect; tests/integration/ws-link-dwell.test.ts runs with the
  // production wait.
  return startServer({ port: 0, dataDir, tickMs: 50, moveSpeedCheck: false, linkDwellMs: 0, ...opts });
}

export interface TestClient {
  id: string;
  players: PlayerState[];
  send(msg: ClientMsg): void;
  /** Teleports by sending a state message. */
  at(x: number, y: number): void;
  /** Resolves with the next not-yet-consumed message of type `t` matching `pred`. */
  next<T extends ServerMsg['t']>(t: T, pred?: (m: Extract<ServerMsg, { t: T }>) => boolean, timeoutMs?: number): Promise<Extract<ServerMsg, { t: T }>>;
  /** Every message received so far, in order. */
  log(): readonly ServerMsg[];
  /** Every message of type `t` received so far. */
  all<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }>[];
  /** The latest link set the server sent this client. */
  links(): Link[];
  /** Resolves once `pred` holds for the latest link set. */
  untilLinks(pred: (links: Link[]) => boolean, timeoutMs?: number): Promise<void>;
  /** Resolves after `ms`, then returns messages of type `t` that arrived during the wait. */
  quiet<T extends ServerMsg['t']>(t: T, ms: number): Promise<Extract<ServerMsg, { t: T }>[]>;
  /** Says goodbye, with a close code when given. */
  close(code?: number): void;
  /** Cuts the connection without a goodbye, as a network loss does. */
  cut(): void;
  /** Resolves with the close code once the connection is gone, whichever side ended it. */
  closed: Promise<number>;
}

export async function connectClient(
  port: number,
  name: string,
  extra: Partial<Extract<ClientMsg, { t: 'join' }>> = {},
  /** Pass `{ autoPong: false }` for a client that goes silent: it stops answering the server's pings. */
  wsOptions: {
    autoPong?: boolean;
    headers?: Record<string, string>;
    /**
     * A page reports where it stands right after its welcome, and so does this client, at the spawn point. Pass
     * `arrive: false` for a page that has not reported a place yet. One that sends a page key never does it by itself:
     * the place of a page that comes back is what its tests are about.
     */
    arrive?: boolean;
  } = {},
  path = '/ws',
): Promise<TestClient> {
  const { arrive = extra.page === undefined, ...socketOptions } = wsOptions;
  const ws = new WebSocket(`ws://localhost:${port}${path}`, socketOptions);
  const closed = new Promise<number>((resolve) => ws.once('close', resolve));
  const log: ServerMsg[] = [];
  let cursor = 0;
  let latest: Link[] = [];
  const waiters: (() => void)[] = [];

  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw)) as ServerMsg;
    log.push(m);
    if (m.t === 'links') latest = m.links;
    waiters.splice(0).forEach((w) => w());
  });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });

  const waitFor = <R>(find: () => R | undefined, timeoutMs: number, what: string): Promise<R> =>
    new Promise((resolve, reject) => {
      // The wait is counted in slices of at most 100 ms. A process that stood still for seconds (an overloaded machine)
      // loses one slice, not the whole wait, so messages that were already on their way are still read.
      let left = timeoutMs;
      let last = Date.now();
      let over = false;
      const clock = setInterval(() => {
        const now = Date.now();
        left -= Math.min(100, now - last);
        last = now;
        if (left > 0) return;
        clearInterval(clock);
        over = true;
        reject(new Error(`timed out waiting for ${what}`));
      }, 25);
      const check = () => {
        if (over) return; // a wait that has timed out takes no later message
        const r = find();
        if (r !== undefined) {
          clearInterval(clock);
          resolve(r);
        } else {
          waiters.push(check);
        }
      };
      check();
    });

  const client: TestClient = {
    id: '',
    players: [],
    send: (msg) => ws.send(JSON.stringify(msg)),
    at: (x, y) => client.send({ t: 'state', x, y, a: 0, mode: '2d', moving: false }),
    next: (t, pred, timeoutMs = 2000) =>
      waitFor<Extract<ServerMsg, { t: typeof t }>>(() => {
        for (let i = cursor; i < log.length; i++) {
          const m = log[i];
          if (m.t === t && (!pred || pred(m as never))) {
            cursor = i + 1;
            return m as never;
          }
        }
        return undefined;
      }, timeoutMs, `message ${t}`),
    log: () => log,
    all: (t) => log.filter((m) => m.t === t) as never,
    links: () => latest,
    untilLinks: (pred, timeoutMs = 2000) => waitFor(() => (pred(latest) ? true : undefined), timeoutMs, 'links to match').then(() => {}),
    quiet: async (t, ms) => {
      const before = log.length;
      await new Promise((r) => setTimeout(r, ms));
      return log.slice(before).filter((m) => m.t === t) as never;
    },
    close: (code) => ws.close(code),
    cut: () => ws.terminate(),
    closed,
  };

  client.send({ t: 'join', name, look: { shirt: '#e04f5f', hair: '#2b1d14', skin: '#f1c27d' }, ...extra });
  const welcome = await client.next('welcome');
  client.id = welcome.id;
  client.players = welcome.players;
  if (arrive) client.at(SPAWN.x, SPAWN.y);
  return client;
}

/** The answer to a knock that makes no sense; `handled` uses it as a receipt. */
const NO_KNOCK = 'You cannot knock there.';

/**
 * Resolves once the server has handled everything `c` sent before, and everything the server had sent `c` until then has
 * arrived: for tests that nothing came, without waiting for a time. Each connection's messages are handled and delivered in
 * order, so after `await handled(a); await handled(b)`, b has whatever a's earlier messages made the server send b.
 */
export async function handled(c: TestClient): Promise<void> {
  c.send({ t: 'knock', areaId: '' });
  await c.next('notify', (m) => m.text === NO_KNOCK);
}

/** The error sentences this client was sent, without the receipts of `handled`. */
export const errorsOf = (c: TestClient): string[] =>
  c.all('notify').filter((m) => m.kind === 'error' && m.text !== NO_KNOCK).map((m) => m.text ?? '');

/** Writes a valid 64x64 avatar sheet (and an optional sidecar) into `dir`. */
export function writeTestSheet(dir: string, id: string, layer = 'full') {
  const png = new PNG({ width: 64, height: 64 });
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      for (let y = 4; y < 12; y++) for (let x = 4; x < 12; x++) png.data.set([10, 200, 90, 255], ((row * 16 + y) * 64 + col * 16 + x) * 4);
    }
  }
  fs.writeFileSync(path.join(dir, `${id}.png`), PNG.sync.write(png));
  fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ name: id.toUpperCase(), layer }));
}

export const newMemberId = () => crypto.randomUUID();

/** The HTTP session token the server gave this client in its welcome message. */
export const sessionOf = (c: TestClient) => c.all('welcome')[0].session!;

export interface ApiResult<T = any> {
  status: number;
  body: T;
}

/** Calls the builder HTTP API as `client` (or with no session when `client` is null). */
export async function api<T = any>(
  port: number,
  client: TestClient | null,
  method: string,
  path: string,
  body?: unknown,
  rawBody?: string,
): Promise<ApiResult<T>> {
  const res = await fetch(`http://localhost:${port}${path}`, {
    method,
    headers: { ...(client ? { 'x-shyft-session': sessionOf(client) } : {}), 'content-type': 'application/json' },
    body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed as T };
}

/** A board-only page's connection (protocol.ts `board`): it never joins, so it has no player id and no place. */
export interface BoardClient {
  /** Its `boardWelcome`, once one has come (connectBoard waits for it). */
  welcome: Extract<ServerMsg, { t: 'boardWelcome' }> | undefined;
  send(msg: ClientMsg | Record<string, unknown>): void;
  next<T extends ServerMsg['t']>(t: T, pred?: (m: Extract<ServerMsg, { t: T }>) => boolean, timeoutMs?: number): Promise<Extract<ServerMsg, { t: T }>>;
  /** Every frame received so far, in order. */
  log(): readonly ServerMsg[];
  all<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }>[];
  quiet<T extends ServerMsg['t']>(t: T, ms: number): Promise<Extract<ServerMsg, { t: T }>[]>;
  close(code?: number): void;
  /** Resolves with the close code once the connection is gone, whichever side ended it. */
  closed: Promise<number>;
}

/**
 * Opens `/ws` and sends `{ t: 'board', ...hello }` (nothing when `hello` is null), without waiting for an answer: for
 * tests of a refused or ignored hello. `connectBoard` waits for the `boardWelcome`.
 */
export async function openBoard(
  port: number,
  hello: Record<string, unknown> | null = {},
  wsOptions: { headers?: Record<string, string> } = {},
  path = '/ws',
): Promise<BoardClient> {
  const ws = new WebSocket(`ws://localhost:${port}${path}`, wsOptions);
  ws.on('error', () => {}); // a refused socket is closed by the server; the test reads `closed`
  const closed = new Promise<number>((resolve) => ws.once('close', resolve));
  const log: ServerMsg[] = [];
  let cursor = 0;
  const waiters: (() => void)[] = [];
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw)) as ServerMsg;
    log.push(m);
    if (m.t === 'boardWelcome') client.welcome = m;
    waiters.splice(0).forEach((w) => w());
  });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
    ws.once('close', () => resolve()); // closed at once (4401): the test reads `closed`
  });
  const client: BoardClient = {
    welcome: undefined,
    send: (msg) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    },
    next: (t, pred, timeoutMs = 2000) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          over = true;
          reject(new Error(`timed out waiting for ${t}`));
        }, timeoutMs);
        let over = false;
        const check = () => {
          if (over) return;
          for (let i = cursor; i < log.length; i++) {
            const m = log[i];
            if (m.t === t && (!pred || pred(m as never))) {
              cursor = i + 1;
              clearTimeout(timer);
              return resolve(m as never);
            }
          }
          waiters.push(check);
        };
        check();
      }),
    log: () => log,
    all: (t) => log.filter((m) => m.t === t) as never,
    quiet: async (t, ms) => {
      const before = log.length;
      await new Promise((r) => setTimeout(r, ms));
      return log.slice(before).filter((m) => m.t === t) as never;
    },
    close: (code) => ws.close(code),
    closed,
  };
  if (hello && ws.readyState === WebSocket.OPEN) client.send({ t: 'board', ...hello });
  return client;
}

/** A board page that has said hello and been answered with its `boardWelcome`. */
export async function connectBoard(
  port: number,
  hello: Record<string, unknown> = {},
  wsOptions: { headers?: Record<string, string> } = {},
  path = '/ws',
): Promise<BoardClient> {
  const b = await openBoard(port, hello, wsOptions, path);
  await b.next('boardWelcome');
  return b;
}
