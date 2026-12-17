import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { freePort } from './sign-in-helpers';

// The real entry point, as the container runs it: `node --import tsx server/index.ts`, settings from the environment.

const ROOT = path.resolve(import.meta.dirname, '../..');
const PREFIX = 'Shyft Office server could not start';

interface Run {
  child: ChildProcess;
  out: () => string;
  err: () => string;
  exited: Promise<number | null>;
}

let tmp: string;
let runs: Run[] = [];

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-entry-'));
});
afterEach(() => {
  for (const r of runs) if (r.child.exitCode === null && r.child.signalCode === null) r.child.kill('SIGKILL');
  runs = [];
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** Starts the server with only these settings (plus PATH and HOME): nothing leaks in from the test's own environment. */
function run(env: Record<string, string>): Run {
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: ROOT,
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? tmp, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  child.stdout!.on('data', (d) => (out += d));
  child.stderr!.on('data', (d) => (err += d));
  const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
  const r = { child, out: () => out, err: () => err, exited };
  runs.push(r);
  return r;
}

const startLines = (text: string) => text.split('\n').filter((l) => l.startsWith('Shyft Office server on '));

describe('the server entry point', () => {
  it('starts with PORT=0 and DATA_DIR, prints the start line once, answers /health, and stops cleanly on SIGTERM', async () => {
    const r = run({ PORT: '0', DATA_DIR: path.join(tmp, 'data'), APP_REVISION: 'entry123' });
    await expect.poll(() => startLines(r.out()).length, { timeout: 15_000, interval: 50 }).toBe(1);
    const port = Number(/http:\/\/localhost:(\d+)/.exec(startLines(r.out())[0])![1]);
    expect(port).toBeGreaterThan(0);
    expect(port).not.toBe(3001);
    expect(startLines(r.out())[0]).toContain(`data ${path.join(tmp, 'data')}`);

    const health = await fetch(`http://127.0.0.1:${port}/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ ok: true, commit: 'entry123' });
    expect(fs.statSync(path.join(tmp, 'data')).isDirectory()).toBe(true);

    const began = Date.now();
    r.child.kill('SIGTERM');
    expect(await r.exited).toBe(0);
    expect(Date.now() - began).toBeLessThan(5000);
    expect(r.err()).toBe('');
    expect(startLines(r.out())).toHaveLength(1);
  }, 25_000);

  it('a bad setting stops it with exit 1 and one line', async () => {
    const r = run({ PORT: 'abc', DATA_DIR: path.join(tmp, 'data') });
    expect(await r.exited).toBe(1);
    const lines = r.err().trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(lines[0].startsWith(PREFIX)).toBe(true);
    expect(lines[0]).toContain('PORT');
  }, 25_000);

  it('a data folder that cannot be written stops it with exit 1 and one line naming the folder', async () => {
    fs.writeFileSync(path.join(tmp, 'file'), 'not a folder');
    const dataDir = path.join(tmp, 'file', 'data');
    const r = run({ PORT: '0', DATA_DIR: dataDir });
    expect(await r.exited).toBe(1);
    const lines = r.err().trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(lines[0].startsWith(PREFIX)).toBe(true);
    expect(lines[0]).toContain(dataDir);
    expect(r.out()).toBe('');
  }, 25_000);

  it('a sign-in setting without SIGN_IN stops it with exit 1 and one line, before any port opens', async () => {
    const port = await freePort();
    const r = run({ PORT: String(port), DATA_DIR: path.join(tmp, 'data'), OIDC_CLIENT_ID: 'sentinel-client-id' });
    let answered = false;
    const knock = setInterval(() => void fetch(`http://127.0.0.1:${port}/health`).then(() => (answered = true), () => {}), 20);
    expect(await r.exited).toBe(1);
    clearInterval(knock);
    expect(answered).toBe(false);
    await expect(fetch(`http://127.0.0.1:${port}/health`)).rejects.toThrow();
    const lines = r.err().trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(lines[0].startsWith(PREFIX)).toBe(true);
    expect(lines[0]).toContain('OIDC_CLIENT_ID');
    expect(lines[0]).toContain('SIGN_IN=off');
    expect(lines[0]).not.toContain('sentinel');
    expect(r.out()).toBe('');
  }, 25_000);

  it('SIGN_IN=off with a sign-in setting present starts, and the start line says what it ignores', async () => {
    const r = run({ PORT: String(await freePort()), DATA_DIR: path.join(tmp, 'data'), SIGN_IN: 'off', OIDC_CLIENT_ID: 'sentinel-client-id' });
    await vi.waitFor(() => expect(r.out()).toContain('sign-in off (SIGN_IN=off, ignoring OIDC_CLIENT_ID)'), { timeout: 20_000, interval: 50 });
    expect(r.out()).not.toContain('sentinel');
  }, 25_000);
});
