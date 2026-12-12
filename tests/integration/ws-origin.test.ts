import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { RunningServer } from '../../server/app';
import { startTestServer } from './helpers';

// A page on another site must not be able to use a visitor's browser to join the office.

let server: RunningServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
  vi.restoreAllMocks();
});

/** Opens a socket with the given Origin (and Host) headers; resolves with the HTTP status it was refused with, or 101. */
function open(port: number, origin?: string, host?: string): Promise<number> {
  const headers: Record<string, string> = {};
  if (host) headers.host = host;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers, ...(origin ? { origin } : {}) });
  return new Promise((resolve) => {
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

describe('connections from other sites', () => {
  it('refuses a foreign Origin and logs it once with the host it was compared to', async () => {
    server = await startTestServer();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await open(server.port, 'https://evil.example', 'office.example')).toBe(403);
    expect(await open(server.port, 'https://evil.example', 'office.example')).toBe(403);
    const lines = warn.mock.calls.map((c) => c.join(' ')).filter((l) => l.includes('evil.example'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('office.example');
  });

  it('accepts its own host and port, and no Origin at all', async () => {
    server = await startTestServer();
    expect(await open(server.port, `http://office.example:${server.port}`, `office.example:${server.port}`)).toBe(101);
    expect(await open(server.port)).toBe(101);
  });

  it('refuses a loopback page when the server was reached on a real name, and accepts it on localhost', async () => {
    server = await startTestServer();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await open(server.port, 'http://localhost:5173', 'office.example')).toBe(403);
    expect(await open(server.port, 'http://localhost:5173', `localhost:${server.port}`)).toBe(101);
  });

  it('accepts an origin listed in ALLOWED_ORIGINS when a proxy rewrote Host', async () => {
    server = await startTestServer({ allowedOrigins: ['https://office.example'] });
    expect(await open(server.port, 'https://office.example', 'upstream:3001')).toBe(101);
  });
});
