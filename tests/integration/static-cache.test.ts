import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningServer } from '../../server/app';
import { startTestServer } from './helpers';

describe('built files: cache headers', () => {
  let s: RunningServer;
  let base: string;
  beforeAll(async () => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-dist-'));
    fs.mkdirSync(path.join(dist, 'assets'));
    fs.writeFileSync(path.join(dist, 'index.html'), '<p>office</p>');
    fs.writeFileSync(path.join(dist, 'assets', 'app-abc123.js'), 'console.log(1)');
    fs.writeFileSync(path.join(dist, 'favicon.svg'), '<svg/>');
    s = await startTestServer({ distDir: dist });
    base = `http://localhost:${s.port}`;
  });
  afterAll(async () => {
    await s.close();
  });

  it('the page is always checked for a new version: /, /index.html and the app routes', async () => {
    for (const p of ['/', '/index.html', '/some/route']) {
      const r = await fetch(base + p);
      expect(r.status, p).toBe(200);
      expect(await r.text(), p).toBe('<p>office</p>');
      expect(r.headers.get('cache-control'), p).toBe('no-cache');
    }
  });

  it('hashed build assets are cached for good', async () => {
    const r = await fetch(`${base}/assets/app-abc123.js`);
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  });

  it('other files keep no cache header', async () => {
    const r = await fetch(`${base}/favicon.svg`);
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBeNull();
  });

  it('a missing asset falls back to the page, which is not cached for good', async () => {
    const r = await fetch(`${base}/assets/gone-999.js`);
    expect(r.headers.get('cache-control')).toBe('no-cache');
  });
});
