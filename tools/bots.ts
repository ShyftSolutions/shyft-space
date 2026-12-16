// Load check: `npm run bots -- --count 25 --groups 5x5 [--pets] [--door <roomId>] [--url ws://host:3001/ws --admin <token>]`
//
// With --pets each bot also adopts a pet (cycling the kinds and colors), so the server and any browser watching have
// a pet following every bot (feature 014's scale check: 50 pets, `--groups 7x7 --pets`).
// Joins headless players, walks each to its group's spot, and checks that every player is linked to exactly
// the others in their group. Without --url it starts its own server so it can also check how long the
// server takes to recompute everyone's links (the budget is 20 ms at 25 players, SC-006).
//
// With --door <roomId> it also checks a Pointing Room under load: a host bot publishes the office with that room ticked as
// a Pointing Room (admin token), stands in it, starts a session and imports 500 generated tickets over HTTP in parts;
// then extra "door" bots (a fifth of --count, at least 5) step in and out of the room through its door for the run. It
// prints its own counts (entries, exits, snapshots and their bytes, refusals) and, against its own server, how long the
// Pointing Room clock took (budget 20 ms). It publishes a layout: use it only against its own server (no --url) or a
// throwaway one, never an office people use. Its own server keeps its data in a throwaway folder.
//
// Behind a company portal: `--url wss://host/apps/<slug>/ws` with OFFICE_BOTS_TOKEN (sent as Authorization: Bearer) or
// OFFICE_BOTS_COOKIE (sent as the Cookie header) in the environment, never on the command line. All bots are then the
// same person (one name, one member id) but still separate players; the office counts them as one person for
// MAX_SOCKETS_PER_ADDRESS (100 by default). --pets and --door are refused. `npm run bots -- --help` says it all.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import type { ClientMsg, ServerMsg } from '../shared/protocol';
import { MAX_OPEN } from '../shared/proximity';
import { byKind, randomLook } from '../shared/wardrobe';
import { startServer, type RunningServer } from '../server/app';
import { compileWorld } from '../shared/world';
import type { Layout } from '../shared/layout';
import { HELP, closedLine, portalAccess, portalRefusal, refusalLine, refusalStatus } from './bots-options';

const TICK_BUDGET_MS = 20;
/** Pointing Room tickets the host bot imports, and the length of each description. */
const DOOR_TICKETS = 500;
const DOOR_DESCRIPTION = 1000;

// Open floor spots at least five tiles apart, so groups never merge into one conversation. Each one keeps the whole
// 1.1-tile ring (and the body's width) clear of furniture, walls, desk pods and private meeting rooms, so the server
// accepts every move and the whole ring stays in one open conversation.
const SPOTS = [
  { x: 20.5, y: 2.5 }, { x: 3.0, y: 13.0 }, { x: 16.5, y: 8.5 }, { x: 23.5, y: 8.5 },
  { x: 20.5, y: 19.5 }, { x: 6.5, y: 23.5 }, { x: 26.0, y: 14.0 },
];

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

if (args.includes('--help') || args.includes('-h')) {
  console.log(HELP);
  process.exit(0);
}

const [g, s] = (flag('groups') ?? '').split('x').map(Number);
let groups = g || 0;
let size = s || 5;
const count = flag('count') ? Number(flag('count')) : groups * size || 25;
if (!groups) groups = Math.ceil(count / size);
if (groups > SPOTS.length) fail(`At most ${SPOTS.length} groups fit on the map.`);
if (size > MAX_OPEN) fail(`A group is at most ${MAX_OPEN} people (the open-area cap).`);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

// Behind a portal the bots carry the account's credential from the environment (never the command line).
const access = portalAccess(process.env, flag('url'));
if (access && 'error' in access) fail(access.error);
const portal = access && !('error' in access) ? access : undefined;
if (portal) {
  const refusal = portalRefusal({ pets: args.includes('--pets'), door: flag('door') !== undefined });
  if (refusal) fail(refusal);
}

interface Bot {
  id: string;
  group: number;
  ws: WebSocket;
  peers: Set<string>;
  at: { x: number; y: number };
  session: string;
  /** Pointing Room traffic this bot received. */
  pointing: { snapshots: number; bytes: number; exits: number; refusals: number; me: string | null; live: boolean };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function connect(url: string, n: number, group: number, opts: { name?: string; admin?: string } = {}): Promise<Bot> {
  const ws = portal ? new WebSocket(url, { headers: portal.headers }) : new WebSocket(url);
  let closedWith: number | null = null;
  const bot: Bot = {
    id: '', group, ws, peers: new Set(), at: { x: 0, y: 0 }, session: '',
    pointing: { snapshots: 0, bytes: 0, exits: 0, refusals: 0, me: null, live: false },
  };
  ws.on('message', (raw) => {
    const text = String(raw);
    const m = JSON.parse(text) as ServerMsg;
    if (m.t === 'welcome') {
      bot.id = m.id;
      bot.session = m.session ?? '';
    } else if (m.t === 'pointing') {
      if (m.room === null) bot.pointing.exits++;
      else {
        bot.pointing.snapshots++;
        bot.pointing.bytes += Buffer.byteLength(text);
        bot.pointing.me = m.me;
        bot.pointing.live = m.session !== null;
      }
    } else if (m.t === 'pointingRefused') bot.pointing.refusals++;
    else if (m.t === 'links') bot.peers = new Set(m.links.filter((l) => l.kind === 'conversation').map((l) => l.peer));
  });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', (err) => {
      // Without a portal credential the error is passed on as it always was.
      const status = portal ? refusalStatus(String(err.message)) : undefined;
      reject(status === undefined ? err : new Error(refusalLine(status, n)));
    });
  });
  // Behind a portal a refused sign-in opens the socket and closes it with a code: do not wait for a welcome for ever.
  if (portal) ws.once('close', (code) => (closedWith = code));
  // Every bot has its own look, and every fifth wears an outfit, so the clients have a crowd of different characters to draw.
  const look = randomLook();
  if (n % 5 === 0) {
    const outfits = byKind('outfit');
    const o = outfits[Math.floor(Math.random() * outfits.length)];
    look.outfit = o.id;
    if (o.colors) look.outfitColor = o.colors[Math.floor(Math.random() * o.colors.length)];
  }
  const join: ClientMsg = {
    t: 'join', name: opts.name ?? `Bot ${n}`, look, avatar: { kind: 'built-in', look }, memberId: crypto.randomUUID(),
    ...(opts.admin ? { admin: opts.admin } : {}),
  };
  ws.send(JSON.stringify(join));
  while (!bot.id) {
    if (closedWith !== null) fail(closedLine(closedWith, n));
    await sleep(10);
  }
  if (args.includes('--pets')) {
    const kinds = ['cat', 'dog', 'rabbit', 'bird'] as const;
    ws.send(JSON.stringify({ t: 'pet', op: 'adopt', kind: kinds[n % 4], color: (n % 3) as 0 | 1 | 2, name: `Pet ${n}` } satisfies ClientMsg));
  }
  return bot;
}

const send = (b: Bot, msg: ClientMsg) => b.ws.send(JSON.stringify(msg));
const stand = (b: Bot, at: { x: number; y: number }) => send(b, { t: 'state', x: at.x, y: at.y, a: 0, mode: '2d', moving: true });

async function waitFor(what: string, ok: () => boolean, ms = 10_000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) fail(`Timed out waiting for ${what}.`);
    await sleep(20);
  }
}

/** A free tile inside `roomId` next to a free tile outside it: where the door bots step in and out. */
function findDoor(layout: Layout, roomId: string): { inside: { x: number; y: number }; outside: { x: number; y: number } } {
  const world = compileWorld(layout);
  const areaAt = (x: number, y: number) => world.areas.find((a) => a.rects.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1));
  const free = (x: number, y: number) => x >= 0 && y >= 0 && x < layout.w && y < layout.h && world.block[y * layout.w + x] !== 1;
  for (let y = 0; y < layout.h; y++) {
    for (let x = 0; x < layout.w; x++) {
      if (!free(x, y) || areaAt(x, y)?.id !== roomId) continue;
      for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
        const nx = x + dx, ny = y + dy;
        if (free(nx, ny) && areaAt(nx, ny)?.id !== roomId) return { inside: { x: x + 0.5, y: y + 0.5 }, outside: { x: nx + 0.5, y: ny + 0.5 } };
      }
    }
  }
  fail(`Room ${roomId} has no door to walk through.`);
}

/** The host bot ticks `roomId` as a Pointing Room, stands in it, starts a session and imports the tickets in parts. */
async function setUpDoor(url: string, http: string, roomId: string, admin: string) {
  const host = await connect(url, 0, -1, { name: 'Door host', admin });
  const headers = { 'x-shyft-session': host.session, 'content-type': 'application/json' };
  const cur = (await (await fetch(`${http}/api/layout`, { headers })).json()) as { rev: number; layout: Layout };
  const room = cur.layout.rooms.find((r) => r.id === roomId);
  if (!room) fail(`No room "${roomId}" in the published office.`);
  delete room.jam;
  room.pointing = true;
  const pub = await fetch(`${http}/api/publish`, { method: 'POST', headers, body: JSON.stringify({ baseRev: cur.rev, layout: cur.layout }) });
  if (!pub.ok) fail(`Publishing the Pointing Room failed: ${pub.status} ${await pub.text()}`);
  const door = findDoor(cur.layout, roomId);
  stand(host, door.inside);
  await waitFor('the host bot to be in the room', () => host.pointing.snapshots > 0);
  send(host, { t: 'pointing', op: 'new' });
  await waitFor('the session to start', () => host.pointing.live && host.pointing.me !== null);
  const rows = Array.from({ length: DOOR_TICKETS }, (_, i) => ({
    key: `LOAD-${i + 1}`, title: `Load ticket ${i + 1}`, description: 'x'.repeat(DOOR_DESCRIPTION), issueType: 'Story', status: 'To Do', priority: 'Medium',
  }));
  let added = 0;
  for (let i = 0; i < rows.length; i += 100) {
    const r = await fetch(`${http}/api/pointing/import`, { method: 'POST', headers, body: JSON.stringify({ rows: rows.slice(i, i + 100) }) });
    if (!r.ok) fail(`Import part ${i / 100 + 1} failed: ${r.status} ${await r.text()}`);
    added += ((await r.json()) as { added: number }).added;
  }
  console.log(`Pointing Room ${roomId}: session started, ${added} tickets imported; door at ${door.inside.x},${door.inside.y}.`);
  return { host, door };
}

async function main() {
  let server: RunningServer | null = null;
  let url = flag('url');
  const doorRoom = flag('door');
  let admin = flag('admin');
  if (!url) {
    admin ??= crypto.randomUUID();
    server = await startServer({ port: 0, adminToken: admin, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-bots-')) });
    url = `ws://localhost:${server.port}/ws`;
  } else if (doorRoom && !admin) {
    fail('--door against --url needs --admin <token> (it publishes a layout: use a throwaway server).');
  }
  const http = url.replace(/^ws/, 'http').replace(/\/ws$/, '');
  const door = doorRoom ? await setUpDoor(url, http, doorRoom, admin!) : null;

  console.log(`${count} bots in ${groups} groups, against ${url}`);
  if (portal) console.log(`Through a portal (the ${portal.via} from the environment): all ${count} bots are one person with one name and one member id, but separate players.`);
  const bots: Bot[] = [];
  for (let i = 0; i < count; i++) bots.push(await connect(url, i + 1, i % groups));

  // Spread each group in a small ring around its spot, close enough that everyone is within talking range.
  const seen = new Map<number, number>();
  for (const b of bots) {
    const k = seen.get(b.group) ?? 0;
    seen.set(b.group, k + 1);
    const angle = (k / size) * Math.PI * 2;
    b.at = { x: SPOTS[b.group].x + Math.cos(angle) * 1.1, y: SPOTS[b.group].y + Math.sin(angle) * 1.1 };
  }

  // Door bots: extra players (not in any group) that step in and out of the Pointing Room, each at its own pace.
  const doorBots: Bot[] = [];
  const doorCounts = { entries: 0, exits: 0 };
  if (door) {
    const n = Math.max(5, Math.round(count / 5));
    for (let i = 0; i < n; i++) doorBots.push(await connect(url, count + i + 1, -1, { name: `Door ${i + 1}` }));
    doorBots.forEach((b) => stand(b, door.door.outside));
  }
  const inside = new Set<Bot>();

  // Like real clients, keep sending positions (about 15 times a second) so the server is under realistic load.
  const frames = door ? 300 : 45;
  for (let frame = 0; frame < frames; frame++) {
    for (const b of bots) {
      const wobble = Math.sin(frame / 3 + b.group) * 0.05;
      b.ws.send(JSON.stringify({ t: 'state', x: b.at.x + wobble, y: b.at.y, a: 0, mode: '2d', moving: true } satisfies ClientMsg));
    }
    // Each door bot crosses every 1 to 5 seconds, so some stay long enough to be listed and some only pass through.
    for (const [i, b] of doorBots.entries()) {
      if (frame === 0 || frame % (15 + 15 * (i % 5)) !== 0) continue;
      const goIn = !inside.has(b);
      if (goIn) inside.add(b);
      else inside.delete(b);
      doorCounts[goIn ? 'entries' : 'exits']++;
      stand(b, goIn ? door!.door.inside : door!.door.outside);
    }
    await sleep(66);
  }
  await sleep(600);

  let wrong = 0;
  for (const b of bots) {
    const want = new Set(bots.filter((o) => o.group === b.group && o !== b).map((o) => o.id));
    const missing = [...want].filter((id) => !b.peers.has(id));
    const extra = [...b.peers].filter((id) => !want.has(id));
    if (missing.length || extra.length) {
      wrong++;
      console.log(`  bot ${b.id} (group ${b.group}): missing [${missing}] unexpected [${extra}]`);
    }
  }
  console.log(wrong ? `${wrong} of ${bots.length} bots have the wrong links.` : `All ${bots.length} bots are linked to exactly their own group.`);

  let slow = false;
  if (server) {
    const { peakMs, lastMs } = server.linkStats();
    slow = peakMs > TICK_BUDGET_MS;
    console.log(`Link recompute: last ${lastMs.toFixed(2)} ms, slowest ${peakMs.toFixed(2)} ms (budget ${TICK_BUDGET_MS} ms) ${slow ? 'TOO SLOW' : 'OK'}`);
  } else {
    console.log('Tick time is not measured against an external server: see its "link tick" log lines.');
  }

  let doorBad = false;
  if (door) {
    const sum = (k: 'snapshots' | 'bytes' | 'exits' | 'refusals') => [door.host, ...doorBots].reduce((n, b) => n + b.pointing[k], 0);
    const listed = doorBots.filter((b) => b.pointing.me !== null).length;
    console.log(
      `Pointing Room: ${doorBots.length} door bots, ${doorCounts.entries} entries and ${doorCounts.exits} exits sent; ` +
        `${sum('snapshots')} snapshots received (${(sum('bytes') / 1e6).toFixed(1)} MB), ${sum('exits')} room-left messages, ` +
        `${sum('refusals')} refusals; ${listed} door bots were listed.`,
    );
    doorBad = sum('snapshots') <= 1 || doorCounts.entries === 0 || doorCounts.exits === 0;
    if (server) {
      const p = server.pointingStats();
      const pSlow = p.peakTickMs > TICK_BUDGET_MS;
      doorBad ||= pSlow;
      console.log(
        `Pointing tick: last ${p.lastTickMs.toFixed(2)} ms, slowest ${p.peakTickMs.toFixed(2)} ms (budget ${TICK_BUDGET_MS} ms) ` +
          `${pSlow ? 'TOO SLOW' : 'OK'}; board texts built ${p.boardBuilds}, live sessions ${p.sessions}.`,
      );
    }
    [door.host, ...doorBots].forEach((b) => b.ws.close());
  }

  bots.forEach((b) => b.ws.close());
  await server?.close();
  process.exit(wrong || slow || doorBad ? 1 : 0);
}

main().catch((err) => fail(String(err)));
