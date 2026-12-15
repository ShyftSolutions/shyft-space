import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BackupError, isFinishedCopy, isInBetween, keepNewest, main, makeCopy, plainLine, readManifest, stampOf, verifyCopy } from '../../server/backup';

// A copy of everything the office saved: the stores' in-between files and the files they set aside are left out, a
// manifest written last marks the copy finished, and --keep only ever removes finished copies.

let root: string;
let from: string;

/** Every file under `dir`, as `relative/path` → contents. */
function tree(dir: string, skip: (rel: string) => boolean = () => false): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      const rel = path.relative(dir, full).split(path.sep).join('/');
      if (skip(rel)) continue;
      if (e.isDirectory()) walk(full);
      else out[rel] = fs.readFileSync(full, 'utf8');
    }
  };
  walk(dir);
  return out;
}

function put(rel: string, text: string) {
  const file = path.join(from, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const KEPT = [
  'office-state.json',
  'layout.json',
  'pointing/abc123.json',
  'objects/lamp-1a2b.json',
  'objects/lamp-1a2b.png',
  'items/chair-01.json',
  'items/chair-01@1.json',
  'studio/0f0f.json',
];
const LEFT_OUT = [
  'office-state.json.tmp',
  'office-state.json.unreadable-1765000000000',
  'layout.json.tmp',
  'layout.json.broken-1765000000000',
  'pointing/abc123.json.tmp',
  'pointing/abc123.unreadable-1765000000000.json',
  'objects/lamp-1a2b.png.tmp',
  'items/chair-01.json.tmp',
  '.write-check-4242',
];

const at = (iso: string) => new Date(iso);

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-backup-'));
  from = path.join(root, 'data');
  for (const rel of KEPT) put(rel, `saved ${rel}`);
  for (const rel of LEFT_OUT) put(rel, `in between ${rel}`);
  fs.mkdirSync(path.join(from, 'empty'), { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('isInBetween', () => {
  it('names exactly the temp files the stores write beside the real one, the files they set aside, and the start-up write check', () => {
    for (const rel of LEFT_OUT) expect(isInBetween(path.posix.basename(rel)), rel).toBe(true);
    for (const rel of KEPT) expect(isInBetween(path.posix.basename(rel)), rel).toBe(false);
    expect(isInBetween('broken-layout.json')).toBe(false);
    expect(isInBetween('notes.tmp.json')).toBe(false);
  });
});

describe('makeCopy', () => {
  it('copies the data folder into office-<stamp>, minus in-between and set-aside files, and writes a manifest with sums', () => {
    const to = path.join(root, 'backups');
    const result = makeCopy({ from, to, now: at('2026-12-15T01:55:07.123Z'), version: '0.1.0', commit: 'abc1234' });
    expect(path.basename(result.dir)).toBe('office-20261215T015507Z');

    const copied = tree(result.dir, (rel) => rel === 'MANIFEST.json');
    const expected = Object.fromEntries(KEPT.map((rel) => [rel, `saved ${rel}`]));
    expect(copied).toEqual(expected);
    expect(fs.statSync(path.join(result.dir, 'empty')).isDirectory()).toBe(true);
    expect(result.skipped).toBe(LEFT_OUT.length);

    const manifest = readManifest(result.dir);
    expect(manifest.format).toBe(1);
    expect(manifest.createdAt).toBe('2026-12-15T01:55:07.123Z');
    expect(manifest.version).toBe('0.1.0');
    expect(manifest.commit).toBe('abc1234');
    expect(manifest.files.map((f) => f.path).sort()).toEqual([...KEPT].sort());
    for (const f of manifest.files) {
      const bytes = fs.readFileSync(path.join(result.dir, f.path));
      expect(f.bytes).toBe(bytes.length);
      expect(f.sha256).toBe(crypto.createHash('sha256').update(bytes).digest('hex'));
    }
    expect(verifyCopy(result.dir)).toEqual({ ok: true, files: KEPT.length, problems: [] });
  });

  it('leaves the commit out of the manifest when none is known', () => {
    const result = makeCopy({ from, to: path.join(root, 'b'), now: at('2026-12-15T01:55:07Z'), version: '0.1.0' });
    expect(readManifest(result.dir).commit).toBeUndefined();
  });

  it('refuses a --to inside the data folder, and the data folder itself', () => {
    expect(() => makeCopy({ from, to: path.join(from, 'pointing', 'b'), version: '0.1.0' })).toThrow(BackupError);
    expect(() => makeCopy({ from, to: from, version: '0.1.0' })).toThrow(/inside the data folder/);
    expect(() => makeCopy({ from, to: path.join(from, 'copies'), version: '0.1.0' })).toThrow(/inside the data folder/);
    expect(fs.existsSync(path.join(from, 'pointing', 'b'))).toBe(false);
    expect(fs.existsSync(path.join(from, 'copies'))).toBe(false);
  });

  it('allows <data>/backups and leaves that folder out of the copy', () => {
    const to = path.join(from, 'backups');
    const first = makeCopy({ from, to, now: at('2026-12-15T01:00:00Z'), version: '0.1.0' });
    const second = makeCopy({ from, to, now: at('2026-12-15T02:00:00Z'), version: '0.1.0' });
    expect(fs.existsSync(path.join(second.dir, 'backups'))).toBe(false);
    expect(readManifest(second.dir).files.map((f) => f.path).sort()).toEqual([...KEPT].sort());
    expect(isFinishedCopy(first.dir)).toBe(true);
  });

  it('refuses a --to inside the data folder when --from goes through a symlink, and creates nothing', () => {
    const link = path.join(root, 'link-to-data');
    fs.symlinkSync(from, link);
    expect(() => makeCopy({ from: link, to: path.join(from, 'sub'), version: '0.1.0' })).toThrow(/inside the data folder/);
    expect(() => makeCopy({ from: link, to: path.join(from, 'pointing', 'b'), version: '0.1.0' })).toThrow(/inside the data folder/);
    expect(fs.existsSync(path.join(from, 'sub'))).toBe(false);
    expect(fs.existsSync(path.join(from, 'pointing', 'b'))).toBe(false);
  });

  it('refuses a --to that is a symlink pointing into the data folder, and creates nothing', () => {
    fs.mkdirSync(path.join(from, 'inner'));
    const link = path.join(root, 'into-data');
    fs.symlinkSync(path.join(from, 'inner'), link);
    expect(() => makeCopy({ from, to: link, version: '0.1.0' })).toThrow(/inside the data folder/);
    expect(() => makeCopy({ from, to: path.join(link, 'deeper'), version: '0.1.0' })).toThrow(/inside the data folder/);
    const toData = path.join(root, 'to-data');
    fs.symlinkSync(from, toData);
    expect(() => makeCopy({ from, to: path.join(toData, 'copies'), version: '0.1.0' })).toThrow(/inside the data folder/);
    expect(fs.readdirSync(path.join(from, 'inner'))).toEqual([]);
    expect(fs.existsSync(path.join(from, 'copies'))).toBe(false);
  });

  it('allows <data>/backups reached through a symlinked --from, and still leaves it out of the copy', () => {
    const link = path.join(root, 'link-to-data');
    fs.symlinkSync(from, link);
    makeCopy({ from: link, to: path.join(from, 'backups'), now: at('2026-12-15T01:00:00Z'), version: '0.1.0' });
    const second = makeCopy({ from: link, to: path.join(link, 'backups'), now: at('2026-12-15T02:00:00Z'), version: '0.1.0' });
    expect(fs.existsSync(path.join(second.dir, 'backups'))).toBe(false);
    expect(readManifest(second.dir).files.map((f) => f.path).sort()).toEqual([...KEPT].sort());
  });

  it('leaves out a top-level lost+found, even one it cannot read, and counts it as left out', () => {
    const lf = path.join(from, 'lost+found');
    fs.mkdirSync(lf);
    fs.writeFileSync(path.join(lf, '#1234'), 'orphan');
    fs.chmodSync(lf, 0o000);
    try {
      const result = makeCopy({ from, to: path.join(root, 'b'), now: at('2026-12-15T01:00:00Z'), version: '0.1.0' });
      expect(fs.existsSync(path.join(result.dir, 'lost+found'))).toBe(false);
      expect(result.skipped).toBe(LEFT_OUT.length + 1);
      expect(readManifest(result.dir).files.map((f) => f.path).sort()).toEqual([...KEPT].sort());
    } finally {
      fs.chmodSync(lf, 0o700);
    }
  });

  it('refuses a missing data folder and a copy that already exists', () => {
    expect(() => makeCopy({ from: path.join(root, 'nope'), to: path.join(root, 'b'), version: '0.1.0' })).toThrow(/does not exist/);
    const to = path.join(root, 'b');
    makeCopy({ from, to, now: at('2026-12-15T01:00:00Z'), version: '0.1.0' });
    expect(() => makeCopy({ from, to, now: at('2026-12-15T01:00:00Z'), version: '0.1.0' })).toThrow(/already exists/);
  });
});

describe('keepNewest', () => {
  it('keeps the n newest finished copies, never counts or removes an unfinished one, and touches nothing else', () => {
    const to = path.join(root, 'backups');
    // An unfinished copy (no manifest), older and newer than the finished ones, and things that are not copies.
    fs.mkdirSync(path.join(to, 'office-20000101T000000Z'), { recursive: true });
    fs.mkdirSync(path.join(to, 'office-29991231T235959Z'), { recursive: true });
    fs.mkdirSync(path.join(to, 'notes'), { recursive: true });
    fs.writeFileSync(path.join(to, 'office-20010101T000000Z'), 'a file, not a copy');
    fs.mkdirSync(path.join(to, 'office-old'), { recursive: true });
    fs.writeFileSync(path.join(to, 'office-old', 'MANIFEST.json'), '{}');

    const one = makeCopy({ from, to, now: at('2026-12-13T01:00:00Z'), version: '0.1.0' });
    const two = makeCopy({ from, to, now: at('2026-12-14T01:00:00Z'), version: '0.1.0' });
    const three = makeCopy({ from, to, now: at('2026-12-15T01:00:00Z'), version: '0.1.0' });

    const removed = keepNewest(to, 2);
    expect(removed).toEqual([path.basename(one.dir)]);
    expect(fs.existsSync(one.dir)).toBe(false);
    expect(fs.existsSync(two.dir)).toBe(true);
    expect(fs.existsSync(three.dir)).toBe(true);
    for (const other of ['office-20000101T000000Z', 'office-29991231T235959Z', 'notes', 'office-20010101T000000Z', 'office-old']) {
      expect(fs.existsSync(path.join(to, other)), other).toBe(true);
    }
    expect(keepNewest(to, 2)).toEqual([]);
  });

  it('never counts or removes a symlink named like a copy, or a folder whose manifest is not a manifest', () => {
    const to = path.join(root, 'backups');
    const precious = makeCopy({ from, to: path.join(root, 'elsewhere'), now: at('2000-01-01T00:00:00Z'), version: '0.1.0' }).dir;
    fs.writeFileSync(path.join(precious, 'important.txt'), 'keep me');
    fs.mkdirSync(to, { recursive: true });
    fs.symlinkSync(precious, path.join(to, 'office-20000101T000000Z'));
    fs.mkdirSync(path.join(to, 'office-20000102T000000Z'));
    fs.writeFileSync(path.join(to, 'office-20000102T000000Z', 'MANIFEST.json'), '{}');
    fs.writeFileSync(path.join(to, 'office-20000102T000000Z', 'hand-made.txt'), 'mine');
    expect(isFinishedCopy(path.join(to, 'office-20000101T000000Z'))).toBe(false);
    expect(isFinishedCopy(path.join(to, 'office-20000102T000000Z'))).toBe(false);

    const one = makeCopy({ from, to, now: at('2026-12-14T01:00:00Z'), version: '0.1.0' });
    const two = makeCopy({ from, to, now: at('2026-12-15T01:00:00Z'), version: '0.1.0' });
    expect(keepNewest(to, 1)).toEqual([path.basename(one.dir)]);
    expect(fs.existsSync(two.dir)).toBe(true);
    expect(fs.lstatSync(path.join(to, 'office-20000101T000000Z')).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(path.join(precious, 'important.txt'), 'utf8')).toBe('keep me');
    expect(fs.readFileSync(path.join(to, 'office-20000102T000000Z', 'hand-made.txt'), 'utf8')).toBe('mine');
  });

  it('refuses a count below 1', () => {
    expect(() => keepNewest(path.join(root, 'b'), 0)).toThrow(BackupError);
  });
});

describe('stampOf', () => {
  it('is the UTC time to the second', () => {
    expect(stampOf(at('2026-01-02T03:04:05.999Z'))).toBe('20260102T030405Z');
  });
});

describe('plainLine', () => {
  it('cuts a log line before any quoted text, single or double, and hides the throwaway path', () => {
    expect(plainLine(["Could not read pointing session abc.json (/t/x/data/pointing): Unexpected token 'S', \"Secret\" is not valid JSON"], '/t/x/data')).toBe(
      'Could not read pointing session abc.json (<copy>/pointing): Unexpected token',
    );
    expect(plainLine(['layout.json is "broken"'], '/t')).toBe('layout.json is');
  });
});

describe('main (the command)', () => {
  function run(args: string[], env: Record<string, string | undefined> = {}) {
    const lines: string[] = [];
    return main(args, { env, log: (l) => lines.push(l), now: () => at('2026-12-15T01:55:00Z') }).then((code) => ({ code, lines }));
  }

  it('makes a copy from DATA_DIR, says what it did in one line per step, and ends 0', async () => {
    const to = path.join(root, 'backups');
    const { code, lines } = await run(['--to', to], { DATA_DIR: from, APP_REVISION: 'abc1234' });
    expect(code).toBe(0);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines.join('\n')).not.toMatch(/saved office-state/); // never file contents
    const dir = path.join(to, 'office-20261215T015500Z');
    expect(readManifest(dir).commit).toBe('abc1234');
    expect(readManifest(dir).version).toBe(JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../package.json'), 'utf8')).version);
  });

  it('--from wins over DATA_DIR, and --keep removes older finished copies', async () => {
    const to = path.join(root, 'backups');
    makeCopy({ from, to, now: at('2026-12-13T01:00:00Z'), version: '0.1.0' });
    makeCopy({ from, to, now: at('2026-12-14T01:00:00Z'), version: '0.1.0' });
    const { code, lines } = await run(['--to', to, '--from', from, '--keep', '2'], { DATA_DIR: path.join(root, 'elsewhere') });
    expect(code).toBe(0);
    expect(fs.readdirSync(to).sort()).toEqual(['office-20261214T010000Z', 'office-20261215T015500Z']);
    expect(lines.some((l) => l.includes('office-20261213T010000Z'))).toBe(true);
  });

  it('ends 1 with one plain line on a --to inside the data folder, a bad --keep or no --to', async () => {
    for (const args of [['--to', path.join(from, 'x')], ['--to', path.join(root, 'b'), '--keep', 'two'], [], ['--to']]) {
      const { code, lines } = await run(args, { DATA_DIR: from });
      expect(code, args.join(' ')).toBe(1);
      expect(lines, args.join(' ')).toHaveLength(1);
    }
    expect(fs.existsSync(path.join(from, 'x'))).toBe(false);
  });

  it('says --keep goes from 1 to 9999 when it is out of range', async () => {
    for (const keep of ['0', '99999']) {
      const { code, lines } = await run(['--to', path.join(root, 'b'), '--keep', keep], { DATA_DIR: from });
      expect(code).toBe(1);
      expect(lines).toEqual(['Backup failed: --keep must be a whole number from 1 to 9999']);
    }
    expect(fs.existsSync(path.join(root, 'b'))).toBe(false);
  });
});
