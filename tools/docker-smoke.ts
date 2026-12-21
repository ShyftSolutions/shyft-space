// Image check: `npm run docker:smoke`
//
// Builds the image from the Dockerfile for this machine's own platform (or, with SMOKE_IMAGE, takes one you built), runs
// it and checks it end to end: /health and /ready, the reservation board's own page at /reservations, two people who see each other, a desk claim that survives
// `docker stop` (close code 1012, exit 0) and `docker start`, a start under a read-only root, sign-in on (both ways: with
// made-up settings, the portal's key set at an address nobody listens on), a bad setting that stops with one line, a
// sign-in setting without SIGN_IN that stops with one line, the user id and the files in /app. One PASS or FAIL line per check; the exit code is non-zero if any check fails.
//
// Where the container is reached (it is never published on every interface):
//   SMOKE_NET=<docker network>  the container joins that network with no published port and the script talks to
//                               http://<container name>:3001. The script must run inside that network (here: the
//                               dev container's, `shyft-space_devcontainer_default`).
//   (SMOKE_NET unset)           the container is published as 127.0.0.1:<SMOKE_PORT, default 3390>:3001 only.
//   SMOKE_PLATFORM=linux/amd64  build only, for that platform (task 5.4, not a gate): reports the image's architecture
//                               and size, runs nothing.
//   SMOKE_IMAGE=<local image>   checks that image (a name or name:tag already on this machine, built with
//                               `--build-arg GIT_SHA=$(git rev-parse --short HEAD)`) instead of building one: the same
//                               checks, its architecture and size reported as after a build. It is never removed, and
//                               it cannot be combined with SMOKE_PLATFORM (that one builds).
//
// Everything it creates is named shyft-office-smoke-<random> (containers, volume, image tag). At the end it removes
// those names and nothing else; it never prunes (and never removes SMOKE_IMAGE). The pinned base image and the build
// cache stay on the machine.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import type { ClientMsg, ServerMsg } from '../shared/protocol';
import { randomLook } from '../shared/wardrobe';

const root = path.resolve(import.meta.dirname, '..');

// --- settings -----------------------------------------------------------------------------------------------

const net = process.env.SMOKE_NET || undefined;
const platform = process.env.SMOKE_PLATFORM || undefined;
const givenImage = process.env.SMOKE_IMAGE || undefined;
const portText = process.env.SMOKE_PORT || '3390';
const port = /^\d{1,5}$/.test(portText) ? Number(portText) : NaN;

function usage(message: string): never {
  console.error(`docker-smoke: ${message}`);
  process.exit(2);
}
if (net !== undefined && !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(net)) usage('SMOKE_NET is not a docker network name');
if (platform !== undefined && !/^linux\/(amd64|arm64)$/.test(platform)) usage('SMOKE_PLATFORM must be linux/amd64 or linux/arm64');
if (givenImage !== undefined && !/^[a-z0-9][a-z0-9._\/-]*(:[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})?$/.test(givenImage)) {
  usage('SMOKE_IMAGE is not a local image name (name or name:tag)');
}
if (givenImage !== undefined && platform !== undefined) usage('SMOKE_IMAGE and SMOKE_PLATFORM cannot be used together (SMOKE_PLATFORM builds an image)');
if (!(port >= 1024 && port <= 65535)) usage('SMOKE_PORT must be a whole number from 1024 to 65535');

const INTERNAL_PORT = 3001;
const SIZE_FLAG_MB = 400;
// The top-left desk, as in tests/integration/ws-desk-privacy.test.ts.
const DESK = 'desk-5-13';
// What /app holds in the image: the copied paths and node_modules, nothing else.
const APP_FILES = ['dist', 'node_modules', 'package-lock.json', 'package.json', 'server', 'shared', 'sprites', 'tsconfig.json'];

// --- names: the only things this script may create or remove ------------------------------------------------------

const id = crypto.randomBytes(4).toString('hex');
const base = `shyft-office-smoke-${id}`;
const smokeTag = `${base}:smoke`;
/** The image the containers run: the given one, or the one this run builds. */
const image = givenImage ?? smokeTag;
const volume = `${base}-data`;
const containers: string[] = [];
const ownName = new RegExp(`^${base}(-[a-z]+)?(:smoke)?$`);
const shortCommit = () =>
  new Promise<string>((resolve) => {
    execFile('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }, (error, stdout) => resolve(error ? 'unknown' : stdout.trim() || 'unknown'));
  });

function ours(name: string): string {
  if (!ownName.test(name)) throw new Error(`refusing to touch ${name}: not a name this run created`);
  return name;
}

// --- docker -------------------------------------------------------------------------------------------------

interface Ran {
  code: number;
  out: string;
  err: string;
}

/** Runs `docker <args>` without a shell. Never throws; a missing docker is code 1 with the reason in `err`. */
function docker(args: string[], timeoutMs = 120_000): Promise<Ran> {
  return new Promise((resolve) => {
    execFile('docker', args, { maxBuffer: 256 * 1024 * 1024, timeout: timeoutMs, encoding: 'utf8', cwd: root }, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
      resolve({ code, out: stdout, err: error && typeof error.code !== 'number' ? `${stderr}${error.message}` : stderr });
    });
  });
}

const firstLine = (text: string) => text.trim().split('\n').find((l) => l.trim()) ?? '';
const lastLines = (text: string, n: number) => text.trim().split('\n').slice(-n).join('\n');
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const mb = (bytes: number) => Math.round(bytes / (1024 * 1024));

// --- reporting ----------------------------------------------------------------------------------------------

let failures = 0;
function report(ok: boolean, name: string, detail = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`);
}

class Stop extends Error {}

/** One check: a thrown error is a FAIL line; `fatal` ends the run (nothing after it can mean anything). */
async function step(name: string, fn: () => Promise<string | void>, fatal = false): Promise<boolean> {
  try {
    report(true, name, (await fn()) || '');
    return true;
  } catch (err) {
    report(false, name, (err as Error).message);
    if (fatal) throw new Stop(name);
    return false;
  }
}

function must(ok: boolean, why: string): asserts ok {
  if (!ok) throw new Error(why);
}

// --- running a container ------------------------------------------------------------------------------------------

/** Where the container's web server is reached from here. */
const host = (name: string) => (net ? name : '127.0.0.1');
const hostPort = () => (net ? INTERNAL_PORT : port);
const httpBase = (name: string) => `http://${host(name)}:${hostPort()}`;
const wsUrl = (name: string) => `ws://${host(name)}:${hostPort()}/ws`;

/**
 * The only two ways a container is started with a way in: on SMOKE_NET with nothing published, or published on
 * 127.0.0.1 alone. There is no other `-p` form in this file.
 */
function reach(): string[] {
  return net ? ['--network', net] : ['-p', `127.0.0.1:${port}:${INTERNAL_PORT}`];
}

async function startContainer(name: string, extra: string[] = []): Promise<void> {
  containers.push(ours(name)); // recorded before it exists: the cleanup removes it either way
  const r = await docker(['run', '-d', '--name', name, '-e', 'DATA_DIR=/data', '-v', `${volume}:/data`, ...extra, ...reach(), image]);
  must(r.code === 0, `docker run failed: ${firstLine(r.err)}`);
}

async function stopContainer(name: string): Promise<{ exit: string; seconds: number }> {
  const t0 = Date.now();
  const r = await docker(['stop', '-t', '20', ours(name)], 60_000);
  must(r.code === 0, `docker stop failed: ${firstLine(r.err)}`);
  const seconds = Math.round((Date.now() - t0) / 100) / 10;
  const e = await docker(['inspect', '-f', '{{.State.ExitCode}}', name]);
  return { exit: e.out.trim(), seconds };
}

/** `docker port` is empty on SMOKE_NET and only ever `127.0.0.1:` otherwise. */
async function checkPublished(name: string): Promise<string> {
  const r = await docker(['port', ours(name)]);
  must(r.code === 0, `docker port failed: ${firstLine(r.err)}`);
  const lines = r.out.trim().split('\n').filter(Boolean);
  if (net) {
    must(lines.length === 0, `a port is published on ${net}: ${lines.join('; ')}`);
    return `nothing published, reached on ${net}`;
  }
  must(lines.length > 0, 'no port is published');
  for (const l of lines) must(/-> 127\.0\.0\.1:\d+$/.test(l), `published beyond 127.0.0.1: ${l}`);
  return lines.join('; ');
}

interface Health {
  ok?: boolean;
  version?: string;
  commit?: string;
}

/** Waits up to 30 s for /health to answer 200; ends early, with the log, if the container has stopped. */
async function waitHealthy(name: string): Promise<Health> {
  const end = Date.now() + 30_000;
  let last = 'no answer';
  while (Date.now() < end) {
    try {
      const r = await fetch(`${httpBase(name)}/health`, { signal: AbortSignal.timeout(2000) });
      if (r.status === 200) return (await r.json()) as Health;
      last = `status ${r.status}`;
    } catch (err) {
      last = (err as Error).message;
    }
    const state = await docker(['inspect', '-f', '{{.State.Running}}', name]);
    if (state.out.trim() === 'false') {
      const logs = await docker(['logs', '--tail', '10', name]);
      throw new Error(`the container stopped: ${firstLine(`${logs.err}${logs.out}`)}`);
    }
    await sleep(300);
  }
  throw new Error(`/health did not answer 200 within 30 s (${last})`);
}

async function status(url: string): Promise<number> {
  return (await fetch(url, { signal: AbortSignal.timeout(3000) })).status;
}

// --- a client, as tools/bots.ts joins one ------------------------------------------------------------------------

type Welcome = Extract<ServerMsg, { t: 'welcome' }>;
interface Client {
  memberId: string;
  ws: WebSocket;
  welcome: Welcome;
  /** Ids of people who joined after this client did. */
  joined: Set<string>;
  closeCode: number | undefined;
  office: Welcome['office'];
}
const clients: Client[] = [];

async function until(what: string, ok: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(20);
  }
}

async function connect(url: string, name: string, memberId: string): Promise<Client> {
  const ws = new WebSocket(url);
  let welcome: Welcome | undefined;
  const c = { memberId, ws, joined: new Set<string>(), closeCode: undefined as number | undefined, office: undefined as Welcome['office'] };
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw)) as ServerMsg;
    if (m.t === 'welcome') {
      welcome = m;
      c.office = m.office;
    } else if (m.t === 'join') c.joined.add(m.player.id);
    else if (m.t === 'office') c.office = { areas: m.areas, pods: m.pods, desks: m.desks };
  });
  ws.on('close', (code) => {
    c.closeCode = code;
  });
  ws.on('error', () => {}); // a refused or cut connection shows as a timeout or a close code below
  clients.push(c as Client);
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  const look = randomLook();
  const join: ClientMsg = { t: 'join', name, look, avatar: { kind: 'built-in', look }, memberId };
  ws.send(JSON.stringify(join));
  await until('the welcome', () => welcome !== undefined);
  (c as Client).welcome = welcome!;
  return c as Client;
}

const claimedBy = (c: Client, memberId: string) => c.office?.desks.some((d) => d.id === DESK && d.owner?.memberId === memberId) ?? false;

// --- the run ------------------------------------------------------------------------------------------------

async function build(): Promise<{ arch: string; megabytes: number }> {
  const sha = await shortCommit();
  if (!givenImage) {
    const args = ['build', '--progress=plain', '--build-arg', `GIT_SHA=${sha}`, '-t', ours(smokeTag), ...(platform ? ['--platform', platform] : []), root];
    const r = await docker(args, 25 * 60_000);
    must(r.code === 0, `docker build failed:\n${lastLines(`${r.err}${r.out}`, 25)}`);
    built = true;
  }
  const i = await docker(['image', 'inspect', '-f', '{{.Architecture}} {{.Size}}', image]);
  must(i.code === 0, `docker image inspect failed: ${firstLine(i.err)}`);
  const [arch, size] = i.out.trim().split(' ');
  expectedCommit = sha;
  return { arch, megabytes: mb(Number(size)) };
}

let built = false;
let expectedCommit = 'unknown';

async function run() {
  const net0 = net ? await docker(['network', 'inspect', '-f', '{{.Name}}', net]) : undefined;
  if (net0) must(net0.code === 0, `docker network ${net} does not exist (SMOKE_NET)`);

  let arch = '';
  await step(
    givenImage ? 'use the image SMOKE_IMAGE names (no build)' : platform ? `build for ${platform}` : 'build for this machine (no --platform)',
    async () => {
      const b = await build();
      arch = b.arch;
      if (platform) must(b.arch === platform.split('/')[1], `the image is ${b.arch}, not ${platform}`);
      return `${b.arch}, ${b.megabytes} MB${b.megabytes > SIZE_FLAG_MB ? ` (over the ${SIZE_FLAG_MB} MB mark: look at what is in the image)` : ''}`;
    },
    true,
  );
  if (platform) return; // build-only mode

  const a = `${base}-a`;
  await step('the container starts and /health answers 200 with the build commit', async () => {
    await startContainer(a);
    const h = await waitHealthy(a);
    must(h.ok === true, `/health body is not ok: ${JSON.stringify(h)}`);
    must(h.commit === expectedCommit, `commit is ${JSON.stringify(h.commit)}, expected ${expectedCommit}`);
    return `version ${h.version}, commit ${h.commit}, ${arch}`;
  }, true);
  await step('/ready answers 200', async () => {
    const s = await status(`${httpBase(a)}/ready`);
    must(s === 200, `/ready answered ${s}`);
  });
  await step("/reservations answers 200 with the reservation board's page (its own title, not the office's)", async () => {
    const r = await fetch(`${httpBase(a)}/reservations`, { signal: AbortSignal.timeout(3000) });
    const body = await r.text();
    must(r.status === 200, `/reservations answered ${r.status}`);
    must(body.includes('Reservations · Shyft Office'), '/reservations does not carry the title "Reservations · Shyft Office"');
    must(!body.includes('<title>Shyft Office</title>'), "/reservations served the office's page");
  });
  await step(net ? 'no port is published (docker port is empty)' : 'the port is published on 127.0.0.1 only (docker port)', () => checkPublished(a));
  await step('the process runs as uid 1000', async () => {
    const r = await docker(['exec', a, 'id', '-u']);
    must(r.out.trim() === '1000', `id -u is ${JSON.stringify(r.out.trim())}`);
  });
  await step('/app holds only the copied paths and node_modules, and is read-only to the process', async () => {
    const r = await docker(['exec', a, 'ls', '-A', '/app']);
    must(r.code === 0, `ls failed: ${firstLine(r.err)}`);
    const have = r.out.trim().split('\n').sort();
    must(JSON.stringify(have) === JSON.stringify(APP_FILES), `/app holds ${have.join(', ')}`);
    const w = await docker(['exec', a, 'sh', '-c', 'test ! -w /app && test ! -w /app/server']);
    must(w.code === 0, '/app is writable by the process');
    return have.join(' ');
  });

  await step('the page that runs Quake is in the image (its files only with WITH_QUAKE=1)', async () => {
    const r = await docker(['exec', a, 'sh', '-c', 'test -f /app/server/quake-frame/play.html && test -f /app/server/quake-frame/play.js']);
    must(r.code === 0, 'server/quake-frame/play.html or play.js is missing');
  });

  const idA = crypto.randomUUID();
  const idB = crypto.randomUUID();
  let ca: Client | undefined;
  let cb: Client | undefined;
  await step('two people see each other (welcome.players and join)', async () => {
    ca = await connect(wsUrl(a), 'Smoke A', idA);
    cb = await connect(wsUrl(a), 'Smoke B', idB);
    must(cb.welcome.players.some((p) => p.id === ca!.welcome.id), 'B was not told about A');
    await until('A to be told B joined', () => ca!.joined.has(cb!.welcome.id));
  });
  await step('A claims a desk and the office shows it', async () => {
    must(ca !== undefined, 'A is not connected');
    ca.ws.send(JSON.stringify({ t: 'desk', op: 'claim', deskId: DESK } satisfies ClientMsg));
    await until(`${DESK} to show A as its owner`, () => claimedBy(ca!, idA));
  });

  let stopped: { exit: string; seconds: number } | undefined;
  await step('docker stop: both people get close code 1012, the process exits 0', async () => {
    must(ca !== undefined && cb !== undefined, 'the clients are not connected');
    stopped = await stopContainer(a);
    await until('both sockets to close', () => ca!.closeCode !== undefined && cb!.closeCode !== undefined, 5000);
    must(ca.closeCode === 1012 && cb.closeCode === 1012, `close codes were ${ca.closeCode} and ${cb.closeCode}`);
    must(stopped.exit === '0', `exit code was ${stopped.exit}`);
    return `1012, exit 0, ${stopped.seconds} s`;
  });
  await step('docker start: A reconnects with the same member id and still owns the desk', async () => {
    const r = await docker(['start', a]);
    must(r.code === 0, `docker start failed: ${firstLine(r.err)}`);
    const h = await waitHealthy(a);
    must(h.commit === expectedCommit, `commit is ${JSON.stringify(h.commit)} after the restart`);
    const again = await connect(wsUrl(a), 'Smoke A', idA);
    must(claimedBy(again, idA), `${DESK} is not A's after the restart`);
  });
  for (const c of clients) c.ws.terminate();
  await docker(['stop', '-t', '20', ours(a)], 60_000);

  const ro = `${base}-ro`;
  await step('a read-only root: /health answers 200, stop exits 0', async () => {
    await startContainer(ro, ['--read-only']);
    await waitHealthy(ro);
    const s = await stopContainer(ro);
    must(s.exit === '0', `exit code was ${s.exit}`);
    return `exit 0, ${s.seconds} s`;
  });

  // Since the sign-in library loads only with sign-in on, this is the step that proves the image can load it.
  // Discovery waits for the first sign-in, so the issuer (a loopback port where nothing listens) is never asked.
  const signed = `${base}-signin`;
  await step('sign-in on (SIGN_IN=oidc): the start line says sign-in on, /api/me answers 401 signed out', async () => {
    await startContainer(signed, [
      '-e', 'SIGN_IN=oidc',
      '-e', 'OIDC_ISSUER_URL=http://127.0.0.1:9/',
      '-e', 'OIDC_CLIENT_ID=office',
      '-e', 'OIDC_CLIENT_SECRET=smoke-client-secret',
      '-e', `SESSION_SECRET=${crypto.randomBytes(16).toString('hex')}`,
      '-e', `PUBLIC_URL=http://127.0.0.1:${hostPort()}/`,
    ]);
    await waitHealthy(signed);
    const logs = await docker(['logs', ours(signed)]);
    const start = `${logs.out}${logs.err}`.split('\n').find((l) => l.startsWith('Shyft Office server on')) ?? '';
    must(start.includes('sign-in on'), `the start line does not say sign-in on: ${start || 'no start line'}`);
    const r = await fetch(`${httpBase(signed)}/api/me`, { signal: AbortSignal.timeout(3000) });
    const body = await r.text();
    must(r.status === 401, `/api/me answered ${r.status}`);
    must(body === JSON.stringify({ signIn: 'on', signedIn: false }), `/api/me said ${body}`);
    const s = await stopContainer(signed);
    must(s.exit === '0', `exit code was ${s.exit}`);
    return `401 ${body}, exit 0`;
  });

  // Behind a portal the image must load the token check (jose) and answer at once: the open paths (/health, and the
  // role list the portal reads) and a refusal for everything else. Without a token nothing is fetched from the key
  // set, so the unreachable address is never asked.
  const portal = `${base}-portal`;
  await step('portal mode (SIGN_IN=portal): the start line says sign-in portal, /health answers 200, / without a token answers 401', async () => {
    await startContainer(portal, [
      '-e', 'SIGN_IN=portal',
      '-e', 'SHYFT_PORTAL_ISSUER=https://portal.example',
      '-e', 'SHYFT_PORTAL_JWKS_URL=http://127.0.0.1:9/.well-known/jwks.json',
      '-e', 'SHYFT_APP_AUD=office',
    ]);
    await waitHealthy(portal);
    const logs = await docker(['logs', ours(portal)]);
    const start = `${logs.out}${logs.err}`.split('\n').find((l) => l.startsWith('Shyft Office server on')) ?? '';
    must(start.includes('sign-in portal'), `the start line does not say sign-in portal: ${start || 'no start line'}`);
    const page = await status(`${httpBase(portal)}/`);
    must(page === 401, `/ without a token answered ${page}`);
    const roles = await fetch(`${httpBase(portal)}/.well-known/app-roles`, { signal: AbortSignal.timeout(3000) });
    must(roles.status === 200, `/.well-known/app-roles answered ${roles.status}`);
    const s = await stopContainer(portal);
    must(s.exit === '0', `exit code was ${s.exit}`);
    return '/health 200, / 401, app-roles 200, exit 0';
  });

  // A sign-in setting without SIGN_IN would leave the office open while it looks protected: it must not start.
  const half = `${base}-half`;
  await step('OIDC_CLIENT_ID without SIGN_IN: exit 1 and one line that names it', async () => {
    containers.push(ours(half));
    const r = await docker(['run', '--name', half, '-e', 'DATA_DIR=/data', '-v', `${volume}:/data`, '-e', 'OIDC_CLIENT_ID=office', image]);
    must(r.code === 1, `exit code was ${r.code}: ${firstLine(r.err)}`);
    const logs = await docker(['logs', ours(half)]);
    must(logs.code === 0, `docker logs failed: ${firstLine(logs.err)}`);
    const lines = `${logs.out}${logs.err}`.trim().split('\n').filter(Boolean);
    must(lines.length === 1 && lines[0].includes('OIDC_CLIENT_ID') && lines[0].includes('SIGN_IN'), `output was ${lines.length} lines: ${lines[0] ?? ''}`);
    return lines[0];
  });

  const bad = `${base}-bad`;
  await step('a bad setting (PORT=abc): exit 1 and one line that names it', async () => {
    containers.push(ours(bad));
    const r = await docker(['run', '--name', bad, '-e', 'DATA_DIR=/data', '-v', `${volume}:/data`, '-e', 'PORT=abc', image]);
    must(r.code === 1, `exit code was ${r.code}: ${firstLine(r.err)}`);
    // The container's own output, from its log: `docker run` adds warnings of its own (an image for another
    // architecture) and can miss the output of a container that ends at once.
    const logs = await docker(['logs', ours(bad)]);
    must(logs.code === 0, `docker logs failed: ${firstLine(logs.err)}`);
    const lines = `${logs.out}${logs.err}`.trim().split('\n').filter(Boolean);
    must(lines.length === 1 && lines[0].includes('PORT'), `output was ${lines.length} lines: ${lines[0] ?? ''}`);
    return lines[0];
  });
}

// --- cleanup: exactly what this run created -----------------------------------------------------------------------

async function cleanup() {
  for (const c of clients) c.ws.terminate();
  const gone: string[] = [];
  const trouble: string[] = [];
  for (const name of containers) {
    const r = await docker(['rm', '-f', ours(name)]);
    if (r.code === 0) gone.push(name);
    else if (!/No such container/i.test(r.err)) trouble.push(`${name}: ${firstLine(r.err)}`);
  }
  const v = await docker(['volume', 'rm', ours(volume)]);
  if (v.code === 0) gone.push(volume);
  else if (!/no such volume/i.test(v.err)) trouble.push(`${volume}: ${firstLine(v.err)}`);
  if (built) {
    const i = await docker(['rmi', ours(smokeTag)]);
    if (i.code === 0) gone.push(smokeTag);
    else if (!/No such image/i.test(i.err)) trouble.push(`${smokeTag}: ${firstLine(i.err)}`);
  }
  report(trouble.length === 0, 'cleanup removed this run\'s own containers, volume and image tag', trouble.length ? trouble.join('; ') : `${gone.length} removed`);

  // A read-only look: nothing with this run's name is left.
  const left = [
    await docker(['ps', '-a', '-q', '--filter', `name=${base}`]),
    await docker(['volume', 'ls', '-q', '--filter', `name=${base}`]),
    await docker(['images', '-q', smokeTag]),
  ].some((r) => r.out.trim() !== '');
  report(!left, `nothing named ${base} is left on the machine`);
}

/** What stays on the shared machine, from read-only commands: the pinned base image and the build cache. */
async function whatStays() {
  const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  const ref = /node:[\w.-]+@sha256:[0-9a-f]{64}/.exec(dockerfile)?.[0];
  let baseSize = 'size unknown';
  if (ref) {
    const r = await docker(['image', 'inspect', '-f', '{{.Size}}', ref]);
    if (r.code === 0 && /^\d+$/.test(r.out.trim())) baseSize = `${mb(Number(r.out.trim()))} MB`;
  }
  const df = await docker(['system', 'df', '--format', '{{.Type}}: {{.Size}}']);
  const cache = df.out.split('\n').find((l) => l.startsWith('Build Cache'))?.replace(/^Build Cache: /, '') ?? 'size unknown';
  console.log(`STAYS on this machine (nothing was pruned): the pinned base image ${ref ?? 'node'} (${baseSize}) and the build cache (${cache}).`);
}

let cleaning = false;
async function finish(exitCode: number) {
  if (cleaning) return;
  cleaning = true;
  await cleanup();
  await whatStays();
  const ok = failures === 0 && exitCode === 0;
  console.log(`${ok ? 'SMOKE PASS' : 'SMOKE FAIL'} (${base}${net ? `, network ${net}` : `, 127.0.0.1:${port}`}${platform ? `, ${platform} build only` : ''}${givenImage ? ', checked the given image' : ''})`);
  process.exit(ok ? 0 : 1);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void finish(130));

console.log(`docker-smoke: ${base}; ${net ? `network ${net}, nothing published` : `published on 127.0.0.1:${port} only`}${platform ? `; ${platform} build only` : ''}${givenImage ? `; checking the image ${givenImage}, which is left in place` : ''}`);
try {
  await run();
  await finish(0);
} catch (err) {
  if (!(err instanceof Stop)) report(false, 'the smoke run', (err as Error).message);
  await finish(1);
}
