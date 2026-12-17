// Sign-in test helpers: a server with sign-in on against the pretend provider, and a browser-like walk through
// /auth/start → the provider → /auth/callback that carries cookies by hand.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { WebSocket } from 'ws';
import type { RunningServer, ServerOptions } from '../../server/app';
import { expectedSize, viewRect, type ObjectMeta } from '../../shared/objects';
import { startFakeIssuer, type FakeIssuer, type FakeIssuerOptions } from '../../tools/fake-oidc';
import { connectClient, startTestServer, type TestClient } from './helpers';

export const SESSION_SECRET = 'test-session-secret-0123456789abcdef';
export const ALEX = '0d1f5c3e-6a2b-4c8d-9e7f-1a2b3c4d5e6f';
export const SAM = '7a9b2c4d-1e3f-4a5b-8c6d-0e1f2a3b4c5d';

/** A port that was free a moment ago (the server's PUBLIC_URL must name its port before it starts). */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(port));
    });
  });
}

export interface SignedInOffice {
  server: RunningServer;
  issuer: FakeIssuer;
  port: number;
  publicUrl: string;
  close(): Promise<void>;
}

/** Starts the pretend provider and a server with sign-in on at http://localhost:<port>. */
export async function startSignedInOffice(
  opts: {
    issuer?: Partial<FakeIssuerOptions>;
    clientSecret?: string;
    now?: () => number;
    /** How long Sign in waits for a provider that says nothing; short in tests (the office's default is 5 s). */
    answerWaitMs?: number;
    sweepMs?: number;
    server?: Partial<ServerOptions>;
  } = {},
): Promise<SignedInOffice> {
  const port = await freePort();
  const publicUrl = `http://localhost:${port}/`;
  const issuer = await startFakeIssuer({ redirectUris: [`http://localhost:${port}/auth/callback`], ...opts.issuer });
  const server = await startTestServer({
    port,
    ...opts.server,
    signIn: {
      mode: 'oidc',
      issuerUrl: issuer.url,
      clientId: 'office',
      clientSecret: opts.clientSecret ?? 'pretend-secret',
      sessionSecret: SESSION_SECRET,
      publicUrl,
      now: opts.now,
      answerWaitMs: opts.answerWaitMs,
      sweepMs: opts.sweepMs,
    },
  });
  return {
    server,
    issuer,
    port,
    publicUrl,
    close: async () => {
      await server.close();
      await issuer.close();
    },
  };
}

/** `name=value` pairs from a response's Set-Cookie headers (cleared cookies included, with an empty value). */
export function setCookies(res: Response): Map<string, { value: string; header: string }> {
  const out = new Map<string, { value: string; header: string }>();
  for (const header of res.headers.getSetCookie()) {
    const pair = header.split(';')[0];
    const at = pair.indexOf('=');
    out.set(pair.slice(0, at), { value: pair.slice(at + 1), header });
  }
  return out;
}

export interface Walk {
  start: Response;
  authorize: Response;
  callback: Response;
  /** The callback URL the provider sent the browser to. */
  callbackUrl: string;
  /** The flow cookie `/auth/start` set (`name=value`). */
  flowCookie: string;
  /** The session cookie as a Cookie header (`name=value`), or '' when the callback set none. */
  cookie: string;
}

/** Walks one sign-in as `userKey` and returns every step. `tweak` may change the callback URL before it is followed. */
export async function walkSignIn(
  port: number,
  userKey: string,
  tweak: { callbackUrl?: (url: URL) => void; flowCookie?: (c: string) => string } = {},
): Promise<Walk> {
  const base = `http://localhost:${port}`;
  const start = await fetch(`${base}/auth/start`, { redirect: 'manual' });
  const flow = [...setCookies(start)].find(([name]) => name.endsWith('-flow'));
  const flowCookie = flow ? `${flow[0]}=${flow[1].value}` : '';
  const to = new URL(start.headers.get('location') ?? `${base}/`);
  if (userKey === 'deny') to.searchParams.set('deny', '1');
  else to.searchParams.set('as', userKey);
  const authorize = await fetch(to, { redirect: 'manual' });
  const back = new URL(authorize.headers.get('location') ?? `${base}/`);
  tweak.callbackUrl?.(back);
  const sentFlow = tweak.flowCookie ? tweak.flowCookie(flowCookie) : flowCookie;
  const callback = await fetch(back, { redirect: 'manual', headers: sentFlow ? { cookie: sentFlow } : {} });
  const session = [...setCookies(callback)].find(([name, c]) => (name.endsWith('-session') || name.startsWith('__Host-')) && c.value !== '');
  return { start, authorize, callback, callbackUrl: back.href, flowCookie, cookie: session ? `${session[0]}=${session[1].value}` : '' };
}

/** Signs in as `userKey` and returns the session cookie as a Cookie header. */
export async function signInAs(port: number, userKey: string): Promise<string> {
  const walk = await walkSignIn(port, userKey);
  if (!walk.cookie) throw new Error(`sign-in as ${userKey} failed (callback ${walk.callback.status})`);
  return walk.cookie;
}

/** GET /api/me with a cookie. */
export async function meOf(port: number, cookie?: string): Promise<{ status: number; body: any }> {
  const res = await fetch(`http://localhost:${port}/api/me`, { headers: cookie ? { cookie } : {} });
  return { status: res.status, body: await res.json() };
}

/** Connects a test client with the given cookie. */
export function connectSignedIn(port: number, cookie: string, name: string, extra: Parameters<typeof connectClient>[2] = {}): Promise<TestClient> {
  return connectClient(port, name, extra, { headers: { cookie } });
}

/** Tries a bare upgrade and resolves with the HTTP status it was refused with, or 101 when it opened (then closes it). */
export function upgradeStatus(port: number, headers: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws`, { headers });
    ws.once('open', () => {
      ws.close();
      resolve(101);
    });
    ws.once('unexpected-response', (_req, res) => {
      resolve(res.statusCode ?? 0);
      ws.terminate();
    });
    ws.once('error', () => resolve(0));
  });
}

/** A data folder holding one valid custom object, `crate`, as a saved office would; returns the folder. */
export function dataDirWithObject(): string {
  const meta: ObjectMeta = { name: 'Crate', footprint: [1, 1], height: 32, blocks: true, frames: 1, fps: 1, back: false };
  const size = expectedSize(meta);
  const png = new PNG({ width: size.width, height: size.height });
  for (const view of ['top', 'front', 'side'] as const) {
    const r = viewRect(meta, view, 0);
    png.data.set([200, 60, 60, 255], ((r.y + 2) * size.width + r.x + 2) * 4);
  }
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-objects-'));
  fs.mkdirSync(path.join(dataDir, 'objects'));
  fs.writeFileSync(path.join(dataDir, 'objects', 'crate.json'), JSON.stringify(meta));
  fs.writeFileSync(path.join(dataDir, 'objects', 'crate.png'), PNG.sync.write(png));
  return dataDir;
}
