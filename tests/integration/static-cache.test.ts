import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningServer } from '../../server/app';
import { startTestServer } from './helpers';

/** The board page as the build leaves it: one empty office tag, files named relatively. */
const BOARD_PAGE =
  '<!doctype html><title>Reservations · Shyft Office</title><meta name="office" content="" /><script type="module" crossorigin src="./assets/rv-abc123.js"></script>';

describe('built files: cache headers', () => {
  let s: RunningServer;
  let base: string;
  beforeAll(async () => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-dist-'));
    fs.mkdirSync(path.join(dist, 'assets'));
    fs.writeFileSync(path.join(dist, 'index.html'), '<p>office</p>');
    fs.writeFileSync(path.join(dist, 'assets', 'app-abc123.js'), 'console.log(1)');
    fs.writeFileSync(path.join(dist, 'favicon.svg'), '<svg/>');
    fs.writeFileSync(path.join(dist, 'reservations.html'), BOARD_PAGE);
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

  it('the board page answers at /reservations, /reservations/ and /reservations.html, filled in and always checked', async () => {
    for (const p of ['/reservations', '/reservations/', '/reservations.html', '/reservations?x=1']) {
      const r = await fetch(base + p);
      expect(r.status, p).toBe(200);
      expect(r.headers.get('content-type'), p).toBe('text/html; charset=utf-8');
      expect(r.headers.get('cache-control'), p).toBe('no-cache');
      const html = await r.text();
      expect(html, p).toContain('<title>Reservations · Shyft Office</title>');
      expect(html, p).toContain('<meta name="office" data-base="" data-sign-in="" />');
      expect(html, p).toContain('src="/assets/rv-abc123.js"');
    }
    // The office's own addresses are still the office.
    for (const p of ['/', '/some/route', '/reservations/more']) expect(await (await fetch(base + p)).text(), p).toBe('<p>office</p>');
  });
});

describe('a build without the board page', () => {
  it('answers 404 at its addresses, never the office in its place', async () => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-dist-'));
    fs.writeFileSync(path.join(dist, 'index.html'), '<p>office</p>');
    const s = await startTestServer({ distDir: dist });
    try {
      for (const p of ['/reservations', '/reservations/', '/reservations.html']) {
        const r = await fetch(`http://localhost:${s.port}${p}`);
        expect(r.status, p).toBe(404);
        expect(await r.text(), p).not.toContain('office');
      }
      expect(await (await fetch(`http://localhost:${s.port}/`)).text()).toBe('<p>office</p>');
    } finally {
      await s.close();
    }
  });
});
