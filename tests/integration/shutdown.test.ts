import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { RunningServer } from '../../server/app';
import type { Drafter } from '../../server/helper';
import type { ServerMsg } from '../../shared/protocol';
import { DESKS } from '../../shared/map';
import { api, connectClient, newMemberId, sessionOf, startTestServer, type TestClient } from './helpers';

// A restart (SIGTERM from the container platform) saves first, then says goodbye with close code 1012 so pages
// reconnect, and takes no new work from the moment it begins: nothing is confirmed that the save did not keep.

const LOOK = { shirt: '#e04f5f', hair: '#2b1d14', skin: '#f1c27d' };

interface Peer {
  ws: WebSocket;
  id: string;
  messages: ServerMsg[];
  closed: Promise<{ code: number; reason: string }>;
}

/** A page in the office that records how its socket was closed. */
async function peer(port: number, name: string, memberId = newMemberId()): Promise<Peer> {
  const ws = new WebSocket(`ws://localhost:${port}/ws`);
  const messages: ServerMsg[] = [];
  const closed = new Promise<{ code: number; reason: string }>((resolve) => ws.on('close', (code, reason) => resolve({ code, reason: String(reason) })));
  const welcome = new Promise<string>((resolve, reject) => {
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw)) as ServerMsg;
      messages.push(m);
      if (m.t === 'welcome') resolve(m.id);
    });
    ws.once('error', reject);
  });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  ws.send(JSON.stringify({ t: 'join', name, look: LOOK, memberId }));
  return { ws, id: await welcome, messages, closed };
}

/** A socket that completes the upgrade and then never answers anything, the close frame included. */
function silentSocket(port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1', () => {
      sock.write(
        'GET /ws HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
          'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n',
      );
    });
    sock.once('data', (d) => (String(d).startsWith('HTTP/1.1 101') ? resolve(sock) : reject(new Error(String(d)))));
    sock.once('error', reject);
  });
}

/** The HTTP status a new socket gets, or `open` if it was let in. */
function upgradeStatus(port: number): Promise<number | 'open' | 'refused'> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws`);
    ws.on('unexpected-response', (_req, res) => {
      resolve(res.statusCode ?? 0);
      ws.terminate();
    });
    ws.on('open', () => {
      resolve('open');
      ws.terminate();
    });
    ws.on('error', () => resolve('refused'));
  });
}

let dataDir: string;
let servers: RunningServer[] = [];
let sockets: (WebSocket | net.Socket)[] = [];
let clients: TestClient[] = [];

const start = async (opts: Parameters<typeof startTestServer>[0] = {}) => {
  const s = await startTestServer({ dataDir, ...opts });
  servers.push(s);
  return s;
};

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-shutdown-'));
});
afterEach(async () => {
  clients.forEach((c) => c.close());
  clients = [];
  sockets.forEach((s) => (s instanceof WebSocket ? s.terminate() : s.destroy()));
  sockets = [];
  await Promise.all(servers.map((s) => s.close()));
  servers = [];
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('closing the office', () => {
  it('says goodbye to every page with close code 1012', async () => {
    const s = await start();
    const a = await peer(s.port, 'Ada');
    const b = await peer(s.port, 'Bo');
    sockets.push(a.ws, b.ws);
    await s.close();
    expect(await a.closed).toEqual({ code: 1012, reason: 'office restarting' });
    expect(await b.closed).toEqual({ code: 1012, reason: 'office restarting' });
  });

  it('returns the same promise when called twice', async () => {
    const s = await start();
    const first = s.close();
    expect(s.close()).toBe(first);
    await first;
  });

  it('while closing: new sockets get 503, API writes get 503, /ready is 503; a page that ignores the goodbye is dropped within 3 s', async () => {
    const s = await start({ adminToken: 'letmein' });
    const admin = await connectClient(s.port, 'Ada', { memberId: newMemberId(), admin: 'letmein' });
    clients.push(admin);
    const silent = await silentSocket(s.port); // keeps the close waiting for the full grace
    sockets.push(silent);
    const silentGone = new Promise<void>((resolve) => silent.on('close', () => resolve()));

    const began = Date.now();
    const closing = s.close();
    expect(await upgradeStatus(s.port)).toBe(503);
    const publish = await api(s.port, admin, 'POST', '/api/publish', { layout: {} });
    expect(publish.status).toBe(503);
    expect((await fetch(`http://localhost:${s.port}/ready`)).status).toBe(503);

    await closing;
    expect(Date.now() - began).toBeLessThan(3000);
    await silentGone;
  });

  it('keeps a desk claimed before the close, and drops one sent after it began', async () => {
    const s = await start();
    const ada = newMemberId();
    const bo = newMemberId();
    const a = await peer(s.port, 'Ada', ada);
    const b = await peer(s.port, 'Bo', bo);
    sockets.push(a.ws, b.ws);
    a.ws.send(JSON.stringify({ t: 'desk', op: 'claim', deskId: DESKS[0].id }));
    await expect.poll(() => a.messages.some((m) => m.t === 'office' && m.desks.some((d) => d.id === DESKS[0].id && d.owner?.memberId === ada))).toBe(true);
    const before = b.messages.length;

    const closing = s.close();
    // Sent after close() began, before Bo's page has read the goodbye: the server must not take it.
    b.ws.send(JSON.stringify({ t: 'desk', op: 'claim', deskId: DESKS[1].id }));
    await closing;
    await b.closed;
    // A change the old process took would reach the disk with the store's next write, a second later.
    await new Promise((r) => setTimeout(r, 1300));
    expect(b.messages.slice(before).some((m) => m.t === 'office' && m.desks.some((d) => d.owner?.memberId === bo))).toBe(false);

    const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'office-state.json'), 'utf8'));
    expect(Object.values(saved.deskClaims).map((c) => (c as { memberId: string }).memberId)).toEqual([ada]);

    const again = await start();
    const back = await connectClient(again.port, 'Ada', { memberId: ada });
    clients.push(back);
    const desks = back.all('welcome')[0].office!.desks;
    expect(desks.find((d) => d.id === DESKS[0].id)?.owner?.memberId).toBe(ada);
    expect(desks.some((d) => d.owner?.memberId === bo)).toBe(false);
  });

  it('refuses an API write whose body was still arriving when the close began, and applies nothing', async () => {
    // A draft save stands in for every write route (the Pointing Room import included): the check runs once the body is read.
    const s = await start({ adminToken: 'letmein' });
    const memberId = newMemberId();
    const admin = await connectClient(s.port, 'Ada', { memberId, admin: 'letmein' });
    clients.push(admin);
    const cur = await api(s.port, admin, 'GET', '/api/layout');
    const body = Buffer.from(JSON.stringify({ baseRev: cur.body.rev, layout: cur.body.layout }));
    let closing: Promise<void> | undefined;
    const answer = new Promise<{ status: number; body: unknown }>((resolve, reject) => {
      const req = http.request(
        { port: s.port, method: 'PUT', path: '/api/draft', headers: { 'x-shyft-session': sessionOf(admin), 'content-type': 'application/json', 'content-length': body.length } },
        (res) => {
          let text = '';
          res.on('data', (c) => (text += c));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(text || 'null') }));
        },
      );
      req.on('error', reject);
      req.write(body.subarray(0, 10));
      // The headers and the first part are in before the close begins; the rest arrives after.
      setTimeout(() => {
        closing = s.close();
        req.end(body.subarray(10));
      }, 100);
    });
    expect(await answer).toEqual({ status: 503, body: { error: 'restarting' } });
    await closing;

    const again = await start({ adminToken: 'letmein' });
    const back = await connectClient(again.port, 'Ada', { memberId, admin: 'letmein' });
    clients.push(back);
    expect((await api(again.port, back, 'GET', '/api/draft')).status).toBe(204);
  });

  it('ends within 3 s even with an HTTP request held open', async () => {
    let asked!: () => void;
    const drafting = new Promise<void>((resolve) => (asked = resolve));
    const never: Drafter = { draft: () => { asked(); return new Promise(() => {}); } };
    const s = await start({ adminToken: 'letmein', drafter: never, helperTimeoutMs: 60_000 });
    const admin = await connectClient(s.port, 'Ada', { memberId: newMemberId(), admin: 'letmein' });
    clients.push(admin);
    admin.send({ t: 'admin', op: 'helper', enabled: true });
    await admin.next('helper', (m) => m.status === 'on');
    const held = api(s.port, admin, 'POST', '/api/studio/helper', { text: 'a small cactus' }).catch(() => 'cut');
    await drafting;

    const began = Date.now();
    await s.close();
    expect(Date.now() - began).toBeLessThan(3000);
    await held;
  });
});
