import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startServer, type RunningServer } from '../../server/app';

describe('static files', () => {
  let server: RunningServer | undefined;
  const dirs: string[] = [];

  afterEach(async () => {
    await server?.close();
    server = undefined;
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });

  it('serves a .woff2 font under assets/ as font/woff2', async () => {
    const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-dist-'));
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-data-'));
    dirs.push(distDir, dataDir);
    fs.mkdirSync(path.join(distDir, 'assets'));
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!DOCTYPE html>');
    fs.writeFileSync(path.join(distDir, 'assets', 'inter-abc123.woff2'), Buffer.from([0x77, 0x4f, 0x46, 0x32]));
    server = await startServer({ port: 0, distDir, dataDir, tickMs: 50 });

    const res = await fetch(`http://127.0.0.1:${server.port}/assets/inter-abc123.woff2`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('font/woff2');
    expect(res.headers.get('cache-control')).toContain('immutable');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(Buffer.from([0x77, 0x4f, 0x46, 0x32]));
  });
});
