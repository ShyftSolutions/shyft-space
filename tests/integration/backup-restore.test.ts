import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunningServer } from '../../server/app';
import { MANIFEST, checkCopy, main, makeCopy, verifyCopy } from '../../server/backup';
import { DESKS } from '../../shared/map';
import { connectClient, newMemberId, startTestServer, type TestClient } from './helpers';

// Starting several servers and a child process can take more than vitest's default 5 s on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

// A copy made while the office runs can be started from: `--check` proves it on a throwaway copy, a second office
// started from it still knows who holds which desk, and one changed byte is caught and named.

const servers: RunningServer[] = [];
const clients: TestClient[] = [];
const dirs: string[] = [];

/** The throwaway folders `--check` makes in the temp folder; none may be left behind. */
const throwaways = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('shyft-check-')).sort();

const tempDir = (name: string) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `shyft-${name}-`));
  dirs.push(d);
  return d;
};

/** Every file under `dir` with its size and modification time, to show nothing was written. */
function snapshot(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      const st = fs.statSync(full);
      out.push(`${path.relative(dir, full)} ${e.isDirectory() ? 'dir' : st.size} ${st.mtimeMs}`);
    }
  };
  walk(dir);
  return out.sort();
}

/** The copy's contents without its manifest, in a fresh folder: how the README says to go back. */
function restoreInto(copy: string): string {
  const data = tempDir('restored');
  fs.cpSync(copy, data, { recursive: true, filter: (src) => src !== path.join(copy, MANIFEST) });
  return data;
}

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await Promise.all(servers.splice(0).map((s) => s.close()));
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('backup and the tried restore', () => {
  it('a copy made while the office runs passes --check, and an office started from it keeps the desk claim', async () => {
    const data = tempDir('data');
    const office = await startTestServer({ dataDir: data });
    servers.push(office);
    const memberId = newMemberId();
    const ada = await connectClient(office.port, 'Ada', { memberId });
    clients.push(ada);
    const deskId = DESKS[0].id;
    ada.send({ t: 'desk', op: 'claim', deskId });
    await ada.next('office', (o) => o.desks.some((d) => d.id === deskId && d.owner?.memberId === memberId));
    // Saves are held back a moment: wait until the claim is on disk, with the office still running.
    await expect
      .poll(() => (fs.existsSync(path.join(data, 'office-state.json')) ? fs.readFileSync(path.join(data, 'office-state.json'), 'utf8') : ''), { timeout: 5000 })
      .toContain(memberId);

    const copy = makeCopy({ from: data, to: tempDir('backups'), version: '0.1.0' }).dir;
    const before = snapshot(copy);
    const left = throwaways();

    const lines: string[] = [];
    const result = await checkCopy(copy, { log: (l) => lines.push(l) });
    expect(result.failures).toEqual([]);
    expect(throwaways()).toEqual(left);
    expect(result.ok).toBe(true);
    expect(lines.filter((l) => l.startsWith('PASS')).length).toBeGreaterThanOrEqual(3);
    expect(lines.some((l) => l.startsWith('FAIL'))).toBe(false);
    // The check never writes into the copy it checks.
    expect(snapshot(copy)).toEqual(before);
    expect(verifyCopy(copy).ok).toBe(true);

    const second = await startTestServer({ dataDir: restoreInto(copy) });
    servers.push(second);
    const back = await connectClient(second.port, 'Ada', { memberId });
    clients.push(back);
    const desks = back.all('welcome')[0].office!.desks;
    expect(desks.find((d) => d.id === deskId)?.owner?.memberId).toBe(memberId);
  });

  it('--check fails and names the file when one byte of the copy is changed, and leaves no throwaway folder', async () => {
    const data = tempDir('data');
    const office = await startTestServer({ dataDir: data });
    servers.push(office);
    await expect.poll(() => fs.existsSync(path.join(data, 'layout.json'))).toBe(true);
    const copy = makeCopy({ from: data, to: tempDir('backups'), version: '0.1.0' }).dir;

    const file = path.join(copy, 'layout.json');
    const bytes = fs.readFileSync(file);
    bytes[10] ^= 0x01;
    fs.writeFileSync(file, bytes);

    const left = throwaways();
    const lines: string[] = [];
    const code = await main(['--check', copy], { env: {}, log: (l) => lines.push(l) });
    expect(code).toBe(1);
    expect(lines.some((l) => l.startsWith('FAIL') && l.includes('layout.json'))).toBe(true);
    expect(lines.at(-1)).toMatch(/failed/);
    expect(throwaways()).toEqual(left);
  });

  it('--check fails when the office sets a file aside while starting from the copy', async () => {
    const data = tempDir('data');
    fs.writeFileSync(path.join(data, 'layout.json'), '{ not an office');
    const copy = makeCopy({ from: data, to: tempDir('backups'), version: '0.1.0' }).dir;
    const before = snapshot(copy);
    const left = throwaways();

    const lines: string[] = [];
    const result = await checkCopy(copy, { log: (l) => lines.push(l) });
    expect(result.ok).toBe(false);
    expect(throwaways()).toEqual(left);
    expect(lines.some((l) => l.startsWith('PASS files'))).toBe(true);
    expect(result.failures.join('\n')).toMatch(/layout\.json/);
    expect(lines.join('\n')).not.toMatch(/not an office/); // never file contents
    expect(snapshot(copy)).toEqual(before);
  });

  it('--check without a writable temp folder ends 1 with one plain line', async () => {
    const data = tempDir('data');
    fs.writeFileSync(path.join(data, 'office-state.json'), '{}');
    const copy = makeCopy({ from: data, to: tempDir('backups'), version: '0.1.0' }).dir;
    const readOnly = tempDir('ro');
    fs.chmodSync(readOnly, 0o500);
    const saved = process.env.TMPDIR;
    process.env.TMPDIR = readOnly;
    const lines: string[] = [];
    let code: number;
    try {
      code = await main(['--check', copy], { env: {}, log: (l) => lines.push(l) });
    } finally {
      if (saved === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = saved;
      fs.chmodSync(readOnly, 0o700);
    }
    expect(code).toBe(1);
    expect(lines.filter((l) => l.startsWith('FAIL'))).toEqual(['FAIL start: no writable temp folder (set TMPDIR)']);
    expect(fs.readdirSync(readOnly)).toEqual([]);
  });

  it('--check stopped by a signal removes its throwaway copy and ends 1', async () => {
    const data = tempDir('data');
    fs.writeFileSync(path.join(data, 'office-state.json'), '{}');
    const copy = makeCopy({ from: data, to: tempDir('backups'), version: '0.1.0' }).dir;
    const tmp = tempDir('tmp'); // its own temp folder: another check on the machine cannot disturb the count
    const repo = path.resolve(import.meta.dirname, '../..');
    const child = spawn(process.execPath, ['--import', 'tsx', 'server/backup.ts', '--check', copy], {
      cwd: repo,
      env: { ...process.env, TMPDIR: tmp, TSX_DISABLE_CACHE: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
      child.on('exit', (code, signal) => resolve({ code, signal })),
    );
    child.stdout.on('data', (b: Buffer) => {
      out += b.toString();
      if (out.includes('PASS files')) child.kill('SIGINT');
    });
    const { code, signal } = await exited;
    expect(out).toContain('PASS files');
    expect(out).not.toContain('Check passed');
    expect({ code, signal }).toEqual({ code: 1, signal: null });
    expect(fs.readdirSync(tmp).filter((n) => n.startsWith('shyft-check-'))).toEqual([]);
  }, 30_000);

  it('--check refuses a folder without a manifest', async () => {
    const lines: string[] = [];
    const code = await main(['--check', tempDir('unfinished')], { env: {}, log: (l) => lines.push(l) });
    expect(code).toBe(1);
    expect(lines.join('\n')).toMatch(/MANIFEST\.json/);
  });
});
