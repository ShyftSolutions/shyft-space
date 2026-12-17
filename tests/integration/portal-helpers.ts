// Portal sign-in test helpers: an office with SIGN_IN=portal behind the pretend portal, and ways to reach it through
// the portal (as a browser does) or straight at its own address with a token.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import type { RunningServer, ServerOptions } from '../../server/app';
import type { ClientMsg } from '../../shared/protocol';
import { startFakePortal, type FakePortal, type FakePortalOptions } from '../../tools/fake-portal';
import { connectClient, startTestServer, type TestClient } from './helpers';

export interface PortalOffice {
  portal: FakePortal;
  server: RunningServer;
  /** The office's own address. */
  direct: string;
  close(): Promise<void>;
}

export async function startPortalOffice(
  opts: { portal?: FakePortalOptions; adminRole?: string; issuerUrl?: string; server?: Partial<ServerOptions> } = {},
): Promise<PortalOffice> {
  const portal = await startFakePortal(opts.portal);
  const server = await startTestServer({
    ...opts.server,
    signIn: { mode: 'portal', issuerUrl: opts.issuerUrl ?? portal.url, jwksUrl: portal.jwksUrl, slug: portal.slug, ...(opts.adminRole ? { adminRole: opts.adminRole } : {}) },
  });
  const direct = `http://127.0.0.1:${server.port}`;
  portal.setTarget(direct);
  return {
    portal,
    server,
    direct,
    close: async () => {
      await server.close();
      await portal.close();
    },
  };
}

type Extra = Partial<Extract<ClientMsg, { t: 'join' }>>;
const portOf = (url: string) => Number(new URL(url).port);

/** Joins through the portal with a sign-in cookie, as a page on the portal's address. */
export function joinThrough(o: PortalOffice, cookie: string, name = 'typed', extra: Extra = {}): Promise<TestClient> {
  const port = portOf(o.portal.url);
  return connectClient(port, name, extra, { headers: { cookie, origin: `http://localhost:${port}` } }, `${o.portal.prefix}/ws`);
}

/** Joins straight at the office with a token. */
export const joinDirect = (o: PortalOffice, token: string, name = 'typed', extra: Extra = {}) =>
  connectClient(o.server.port, name, extra, { headers: bearer(token) });

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

export interface Upgrade {
  /** 101 when it opened, else the status it was refused with. */
  status: number;
  ws: WebSocket;
  /** Everything the office sent on it. */
  frames: string[];
  closed: Promise<{ code: number; reason: string }>;
}

/** A bare upgrade straight at the office. */
export function upgrade(o: PortalOffice, headers: Record<string, string> = {}, at = '/ws'): Promise<Upgrade> {
  const ws = new WebSocket(`ws://127.0.0.1:${o.server.port}${at}`, { headers });
  const frames: string[] = [];
  ws.on('message', (raw) => frames.push(String(raw)));
  const closed = new Promise<{ code: number; reason: string }>((resolve) => ws.on('close', (code, reason) => resolve({ code, reason: String(reason) })));
  return new Promise((resolve) => {
    ws.once('open', () => resolve({ status: 101, ws, frames, closed }));
    ws.once('unexpected-response', (_req, res) => {
      resolve({ status: res.statusCode ?? 0, ws, frames, closed });
      ws.terminate();
    });
    ws.on('error', () => resolve({ status: 0, ws, frames, closed }));
  });
}

/** A small built client, as `vite build` leaves it. */
export function distFolder(): string {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-dist-'));
  fs.mkdirSync(path.join(dist, 'assets'));
  fs.writeFileSync(
    path.join(dist, 'index.html'),
    '<!doctype html><meta name="office" data-base="" data-sign-in="" /><script type="module" crossorigin src="./assets/app-abc123.js"></script>',
  );
  fs.writeFileSync(path.join(dist, 'assets', 'app-abc123.js'), 'console.log(1)');
  return dist;
}
