import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningServer } from '../../server/app';
import { startTestServer } from './helpers';

/** A GET that resolves with the status (or `refused` when the connection is refused or cut). */
function probe(port: number, p: string): Promise<number | 'refused'> {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: p, agent: false }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', () => resolve('refused'));
  });
}

describe('health and readiness', () => {
  let s: RunningServer;
  let base: string;
  beforeAll(async () => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-dist-'));
    fs.writeFileSync(path.join(dist, 'index.html'), '<p>office</p>');
    s = await startTestServer({ distDir: dist, version: '9.8.7', revision: 'abc1234' });
    base = `http://localhost:${s.port}`;
  });
  afterAll(async () => {
    await s.close();
  });

  it('/health answers JSON with the version, the commit and the uptime, not the page', async () => {
    for (const p of ['/health', '/health?x=1']) {
      const r = await fetch(base + p);
      expect(r.status, p).toBe(200);
      expect(r.headers.get('content-type'), p).toBe('application/json');
      expect(r.headers.get('cache-control'), p).toBe('no-store');
      const body = await r.json();
      expect(body, p).toEqual({ ok: true, version: '9.8.7', commit: 'abc1234', uptime_s: expect.any(Number) });
      expect(Number.isInteger(body.uptime_s) && body.uptime_s >= 0, p).toBe(true);
    }
  });

  it('HEAD works too', async () => {
    const r = await fetch(`${base}/health`, { method: 'HEAD' });
    expect(r.status).toBe(200);
    const ready = await fetch(`${base}/ready`, { method: 'HEAD' });
    expect(ready.status).toBe(200);
  });

  it('a path that only starts with health still gets the page', async () => {
    const r = await fetch(`${base}/healthz`);
    expect(r.status).toBe(200);
    expect(await r.text()).toBe('<p>office</p>');
  });

  it('other methods are refused with 405', async () => {
    expect((await fetch(`${base}/health`, { method: 'POST' })).status).toBe(405);
    expect((await fetch(`${base}/ready`, { method: 'PUT' })).status).toBe(405);
  });

  it('/ready answers 200 while the office runs', async () => {
    const r = await fetch(`${base}/ready`);
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(await r.json()).toEqual({ ok: true });
  });
});

describe('readiness while closing', () => {
  it('/ready is 503 (or refused) once close() has begun, never 200', async () => {
    const s = await startTestServer({ version: '1.0.0' });
    const closing = s.close();
    const status = await probe(s.port, '/ready');
    expect(status).not.toBe(200);
    expect([503, 'refused']).toContain(status);
    await closing;
  });

  it('the draining answer says so', async () => {
    const s = await startTestServer();
    // A kept-alive connection the server still answers on while it closes.
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    const ask = () =>
      new Promise<{ status: number; text: string } | 'refused'>((resolve) => {
        const req = http.get({ host: '127.0.0.1', port: s.port, path: '/ready', agent }, (res) => {
          let text = '';
          res.on('data', (d) => (text += d));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
        });
        req.on('error', () => resolve('refused'));
      });
    expect(await ask()).toMatchObject({ status: 200 });
    const closing = s.close();
    const answer = await ask();
    agent.destroy();
    await closing;
    if (answer !== 'refused') {
      expect(answer.status).toBe(503);
      expect(JSON.parse(answer.text)).toEqual({ ok: false, draining: true });
    }
  });
});
