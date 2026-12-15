import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningServer, ServerOptions } from '../../server/app';
import { startTestServer } from './helpers';

// Every HTTP answer carries the safety headers: the page, its files, the probes, the API and errors alike.

const POLICY = "frame-ancestors 'self'; base-uri 'self'; object-src 'none'";

function builtClient(): string {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-dist-'));
  fs.mkdirSync(path.join(dist, 'assets'));
  fs.writeFileSync(path.join(dist, 'index.html'), '<p>office</p>');
  fs.writeFileSync(path.join(dist, 'assets', 'app-abc123.js'), 'console.log(1)');
  return dist;
}

/** Each answer, with the content type and cache header it had before the safety headers came in. */
const ANSWERS: { path: string; status: number; type: string | null; cache: string | null }[] = [
  { path: '/', status: 200, type: 'text/html; charset=utf-8', cache: 'no-cache' },
  { path: '/assets/app-abc123.js', status: 200, type: 'text/javascript', cache: 'public, max-age=31536000, immutable' },
  { path: '/health', status: 200, type: 'application/json', cache: 'no-store' },
  { path: '/api/layout', status: 401, type: 'application/json', cache: 'no-store' },
  { path: '/sprites/no-such-sheet.png', status: 404, type: null, cache: null },
];

async function startWith(opts: Partial<ServerOptions>): Promise<{ s: RunningServer; base: string }> {
  const s = await startTestServer({ distDir: builtClient(), ...opts });
  return { s, base: `http://localhost:${s.port}` };
}

describe('safety headers on every answer', () => {
  let s: RunningServer;
  let base: string;
  beforeAll(async () => {
    ({ s, base } = await startWith({}));
  });
  afterAll(async () => {
    await s.close();
  });

  for (const a of ANSWERS) {
    it(`${a.path} has them, and keeps its status, content type and cache header`, async () => {
      const r = await fetch(base + a.path);
      await r.arrayBuffer();
      expect(r.status).toBe(a.status);
      expect(r.headers.get('x-content-type-options')).toBe('nosniff');
      expect(r.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
      expect(r.headers.get('permissions-policy')).toBe('camera=(self), microphone=(self), display-capture=(self)');
      expect(r.headers.get('content-security-policy')).toBe(POLICY);
      expect(r.headers.get('strict-transport-security')).toBeNull();
      expect(r.headers.get('content-type')).toBe(a.type);
      expect(r.headers.get('cache-control')).toBe(a.cache);
    });
  }

  it('a bad request (malformed address) has them too', async () => {
    const r = await fetch(`${base}/%E0%A4%A`);
    expect(r.status).toBe(400);
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
  });
});

describe('safety headers from the settings', () => {
  it('no HSTS with an http PUBLIC_URL', async () => {
    const { s, base } = await startWith({ publicUrl: 'http://office.example/' });
    try {
      const r = await fetch(`${base}/health`);
      expect(r.headers.get('strict-transport-security')).toBeNull();
    } finally {
      await s.close();
    }
  });

  it('HSTS with an https PUBLIC_URL, on every answer', async () => {
    const { s, base } = await startWith({ publicUrl: 'https://office.example/' });
    try {
      for (const a of ANSWERS) {
        const r = await fetch(base + a.path);
        await r.arrayBuffer();
        expect(r.headers.get('strict-transport-security'), a.path).toBe('max-age=15552000');
      }
    } finally {
      await s.close();
    }
  });

  it('FRAME_ANCESTORS appears in the policy', async () => {
    const { s, base } = await startWith({ frameAncestors: ['https://portal.example'] });
    try {
      const r = await fetch(`${base}/`);
      expect(r.headers.get('content-security-policy')).toBe("frame-ancestors 'self' https://portal.example; base-uri 'self'; object-src 'none'");
    } finally {
      await s.close();
    }
  });
});
