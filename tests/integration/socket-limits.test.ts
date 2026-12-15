import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { RunningServer, ServerOptions } from '../../server/app';
import { parseTrustProxy } from '../../server/client-address';
import { connectClient, startTestServer, type TestClient } from './helpers';

// MAX_SOCKETS bounds all open sockets (503 over it), MAX_SOCKETS_PER_ADDRESS those from one client address (429 over
// it), with the address read as the per-address limit on character lookups reads it (TRUST_PROXY counts).

let server: RunningServer | undefined;
const open: WebSocket[] = [];
const clients: TestClient[] = [];
afterEach(async () => {
  for (const ws of open.splice(0)) ws.terminate();
  for (const c of clients.splice(0)) c.close();
  await server?.close();
  server = undefined;
  vi.restoreAllMocks();
});

function trustAll() {
  const r = parseTrustProxy('private'); // the test peer is 127.0.0.1
  if (!r.ok) throw new Error(r.error);
  return r.trust;
}

async function start(opts: Partial<ServerOptions> = {}) {
  server = await startTestServer({ trustProxy: trustAll(), maxSockets: 3, maxSocketsPerAddress: 2, ...opts });
  return server;
}

/** Opens a socket as if from `address`; resolves with the socket once open, or the status it was refused with. */
function connect(port: number, address: string): Promise<WebSocket | number> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { 'x-forwarded-for': address } });
  return new Promise((resolve) => {
    ws.once('open', () => {
      open.push(ws);
      resolve(ws);
    });
    ws.once('unexpected-response', (_req, res) => {
      resolve(res.statusCode ?? 0);
      ws.terminate();
    });
    ws.once('error', () => resolve(0));
  });
}

async function accepted(port: number, address: string): Promise<WebSocket> {
  const r = await connect(port, address);
  if (typeof r === 'number') throw new Error(`refused with ${r}`);
  return r;
}

/** Joins on an open socket and resolves once the welcome arrives: the socket works. */
function joins(ws: WebSocket, name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${name}: no welcome`)), 2000);
    ws.on('message', (raw) => {
      if ((JSON.parse(String(raw)) as { t: string }).t !== 'welcome') return;
      clearTimeout(timer);
      resolve();
    });
    ws.send(JSON.stringify({ t: 'join', name, look: { shirt: '#e04f5f', hair: '#2b1d14', skin: '#f1c27d' } }));
  });
}

/** Closes a socket and waits until the server has let it go: the next try is accepted (at most 2 s). */
async function closeAndRetry(ws: WebSocket, port: number, address: string): Promise<WebSocket | number> {
  await new Promise<void>((resolve) => {
    ws.once('close', () => resolve());
    ws.close();
  });
  let last: WebSocket | number = 0;
  for (let i = 0; i < 40; i++) {
    last = await connect(port, address);
    if (typeof last !== 'number') return last;
    await new Promise((r) => setTimeout(r, 50));
  }
  return last;
}

const warnings = () => vi.spyOn(console, 'warn').mockImplementation(() => {});
const lines = (spy: ReturnType<typeof warnings>, word: string) => spy.mock.calls.map((c) => c.join(' ')).filter((l) => l.includes(word));

describe('limits on open sockets', () => {
  it('refuses the next socket from one address with 429; the open ones keep working; closing one lets a new one in', async () => {
    const s = await start();
    warnings();
    const a1 = await accepted(s.port, '203.0.113.1');
    const a2 = await accepted(s.port, '203.0.113.1');
    expect(await connect(s.port, '203.0.113.1')).toBe(429);
    await joins(a1, 'Ann');
    await joins(a2, 'Bo');
    // Another address still gets in while the total allows it.
    await accepted(s.port, '203.0.113.2');
    expect(typeof (await closeAndRetry(a1, s.port, '203.0.113.1'))).toBe('object');
  });

  it('refuses the next socket over the total with 503, from any address; closing one lets a new one in', async () => {
    const s = await start();
    warnings();
    const a = await accepted(s.port, '203.0.113.1');
    await accepted(s.port, '203.0.113.2');
    const c = await accepted(s.port, '203.0.113.3');
    expect(await connect(s.port, '203.0.113.4')).toBe(503);
    expect(await connect(s.port, '203.0.113.1')).toBe(503); // the total is checked before the address
    await joins(c, 'Cy');
    expect(typeof (await closeAndRetry(a, s.port, '203.0.113.4'))).toBe('object');
  });

  it('without TRUST_PROXY, the forwarded address is ignored and the peer is counted', async () => {
    const s = await start({ trustProxy: null });
    warnings();
    await accepted(s.port, '203.0.113.1');
    await accepted(s.port, '203.0.113.2');
    expect(await connect(s.port, '203.0.113.3')).toBe(429);
  });

  it('while stopping, today\'s refusal (503) comes first', async () => {
    const s = await start({ maxSocketsPerAddress: 1 });
    warnings();
    await accepted(s.port, '203.0.113.1');
    const closing = s.close();
    expect(await connect(s.port, '203.0.113.1')).not.toBe(429);
    await closing;
    server = undefined;
  });

  it('logs each reason at most once a minute, naming the setting, with the address only when names are logged', async () => {
    const s = await start({ logNames: false });
    const warn = warnings();
    await accepted(s.port, '203.0.113.1');
    await accepted(s.port, '203.0.113.1');
    expect(await connect(s.port, '203.0.113.1')).toBe(429);
    expect(await connect(s.port, '203.0.113.1')).toBe(429);
    await accepted(s.port, '203.0.113.2');
    expect(await connect(s.port, '203.0.113.3')).toBe(503);
    expect(await connect(s.port, '203.0.113.3')).toBe(503);
    const perAddress = lines(warn, 'MAX_SOCKETS_PER_ADDRESS');
    const total = lines(warn, 'MAX_SOCKETS').filter((l) => !l.includes('MAX_SOCKETS_PER_ADDRESS'));
    expect(perAddress).toHaveLength(1);
    expect(total).toHaveLength(1);
    expect(warn.mock.calls.map((c) => c.join(' ')).join('\n')).not.toContain('203.0.113');
  });

  it('names the address when names are logged', async () => {
    const s = await start({ logNames: true });
    const warn = warnings();
    await accepted(s.port, '203.0.113.1');
    await accepted(s.port, '203.0.113.1');
    expect(await connect(s.port, '203.0.113.1')).toBe(429);
    const perAddress = lines(warn, 'MAX_SOCKETS_PER_ADDRESS');
    expect(perAddress).toHaveLength(1);
    expect(perAddress[0]).toContain('203.0.113.1');
  });

  it('the defaults let 25 people from one address join', async () => {
    server = await startTestServer();
    for (let i = 0; i < 25; i++) clients.push(await connectClient(server.port, `P${i}`));
    expect(clients).toHaveLength(25);
  });
});
