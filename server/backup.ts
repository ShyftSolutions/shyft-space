/**
 * `npm run backup`: a copy of everything the office has saved, made while it runs.
 *
 *   npm run backup -- --to <folder> [--from <data folder>] [--keep <n>]
 *
 * Makes `<folder>/office-<YYYYMMDDTHHMMSSZ>/` holding the data folder's tree (`DATA_DIR` by default, as the server reads
 * it). Every store writes beside the real file and renames it into place, so a file read at any moment is whole; the
 * in-between files themselves, and files a store set aside as unreadable, are left out. `MANIFEST.json` is written
 * last: a folder without one is an unfinished copy, never counted or removed by `--keep`.
 *
 *   npm run backup -- --check <folder>/office-<stamp>
 *
 * Checks a copy: every file against its manifest, then starts the office from a throwaway copy of it (the server's own
 * start function, a free port), asks `/health`, looks at what it logged while starting for a file it could not read or
 * set aside, stops it and removes the throwaway copy. The copy itself is only read.
 *
 * Prints one plain line per step and ends 0, or one line saying what went wrong and ends 1. Never prints file contents.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readConfig } from './config';

/** A problem worth one plain line to the person running the command. */
export class BackupError extends Error {}

export const MANIFEST = 'MANIFEST.json';
const KEEP_RANGE = '--keep must be a whole number from 1 to 9999';
const COPY_RE = /^office-\d{8}T\d{6}Z$/;

/**
 * The files a copy leaves out, by name: what a store writes beside the real file before renaming it (`<file>.tmp`:
 * office-state.json, layout.json, pointing sessions, objects, items and studio drafts), what it sets aside when it
 * cannot read a file (`office-state.json.unreadable-<ms>`, `layout.json.broken-<ms>`, `<session>.unreadable-<ms>.json`),
 * and the server's start-up write check (`.write-check-<pid>`).
 */
export function isInBetween(name: string): boolean {
  return (
    name.endsWith('.tmp') ||
    /\.(?:unreadable|broken)-\d+$/.test(name) ||
    /\.unreadable-\d+\.json$/.test(name) ||
    /^\.write-check-\d+$/.test(name)
  );
}

export interface ManifestFile {
  /** Relative to the copy, `/`-separated. */
  path: string;
  bytes: number;
  sha256: string;
}

export interface Manifest {
  format: 1;
  /** When the copy was started (ISO, UTC). */
  createdAt: string;
  /** The office's version (package.json). */
  version: string;
  /** The build's commit (APP_REVISION), when it is known. */
  commit?: string;
  files: ManifestFile[];
}

/** `20261215T015507Z`: the UTC time to the second. */
export function stampOf(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[-:]/g, '');
}

const sha256 = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const isInside = (parent: string, child: string) => {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/** The real path of `p` (symlinks resolved), also when it does not exist yet: its nearest existing parent's, plus the rest. */
function realPathOf(p: string): string {
  const rest: string[] = [];
  let cur = path.resolve(p);
  for (;;) {
    try {
      return path.join(fs.realpathSync(cur), ...rest.reverse());
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return path.resolve(p);
      rest.push(path.basename(cur));
      cur = parent;
    }
  }
}

/** A top-level folder of the data folder that is never copied: a fresh disk's `lost+found`, which only root can read. */
const LEFT_OUT_DIRS = new Set(['lost+found']);

export interface CopyOptions {
  from: string;
  to: string;
  version: string;
  commit?: string;
  now?: Date;
}

export interface CopyResult {
  dir: string;
  files: ManifestFile[];
  /** In-between and set-aside files left out. */
  skipped: number;
}

/** Copies `from` into `<to>/office-<stamp>/` and writes its manifest last. A copy that fails part-way is removed. */
export function makeCopy(opts: CopyOptions): CopyResult {
  const from = path.resolve(opts.from);
  const to = path.resolve(opts.to);
  let isDir = false;
  try {
    isDir = fs.statSync(from).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) throw new BackupError(`the data folder ${from} does not exist or is not a folder`);
  const ownBackups = path.join(from, 'backups');
  // Compared as real folders: a --from or --to through a symlink must not put the copy inside the folder being copied.
  const fromReal = fs.realpathSync(from);
  const ownBackupsReal = path.join(fromReal, 'backups');
  const toReal = realPathOf(to);
  if (isInside(fromReal, toReal) && toReal !== ownBackupsReal) {
    throw new BackupError(`${to} is inside the data folder ${from}; use ${ownBackups} or a folder outside it`);
  }

  const now = opts.now ?? new Date();
  const dir = path.join(to, `office-${stampOf(now)}`);
  fs.mkdirSync(to, { recursive: true });
  try {
    fs.mkdirSync(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw new BackupError(`${dir} already exists; wait a second and run it again`);
    throw new BackupError(`cannot make ${dir} (${(err as Error).message})`);
  }

  const dirReal = fs.realpathSync(dir);
  const files: ManifestFile[] = [];
  let skipped = 0;
  const walk = (src: string, dest: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(src, { withFileTypes: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return; // removed while copying (an ended session's folder)
      throw err;
    }
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const s = path.join(src, e.name);
      if (e.isDirectory()) {
        if (src === from && LEFT_OUT_DIRS.has(e.name)) {
          skipped++;
          continue;
        }
        // Never into the copies kept in the data folder, nor (a second guard) into the copy being written.
        let real: string;
        try {
          real = fs.realpathSync(s);
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue; // removed while copying
          throw err;
        }
        if (real === ownBackupsReal || real === dirReal) continue;
        fs.mkdirSync(path.join(dest, e.name));
        walk(s, path.join(dest, e.name));
        continue;
      }
      if (!e.isFile()) continue; // links and the like: nothing a store writes
      if (isInBetween(e.name)) {
        skipped++;
        continue;
      }
      let bytes: Buffer;
      try {
        bytes = fs.readFileSync(s);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue; // removed while copying
        throw err;
      }
      // Read once: what is written and what is summed are the same bytes, even if the store replaces the file meanwhile.
      fs.writeFileSync(path.join(dest, e.name), bytes);
      files.push({ path: path.relative(from, s).split(path.sep).join('/'), bytes: bytes.length, sha256: sha256(bytes) });
    }
  };
  try {
    walk(from, dir);
    const manifest: Manifest = { format: 1, createdAt: now.toISOString(), version: opts.version, ...(opts.commit ? { commit: opts.commit } : {}), files };
    // Written last, beside itself and renamed, so a folder with a manifest is always a finished copy.
    const file = path.join(dir, MANIFEST);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(manifest, null, 2));
    fs.renameSync(`${file}.tmp`, file);
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw err instanceof BackupError ? err : new BackupError(`copying into ${dir} failed (${(err as Error).message})`);
  }
  return { dir, files, skipped };
}

/** A folder (not a symlink) named `office-<stamp>` holding a manifest this version reads: a copy that finished. */
export function isFinishedCopy(dir: string): boolean {
  if (!COPY_RE.test(path.basename(dir))) return false;
  try {
    if (!fs.lstatSync(dir).isDirectory()) return false;
    readManifest(dir);
    return true;
  } catch {
    return false;
  }
}

/** Removes the oldest finished copies in `to` beyond the `n` newest, and returns their names. Nothing else is touched. */
export function keepNewest(to: string, n: number): string[] {
  if (!Number.isInteger(n) || n < 1 || n > 9999) throw new BackupError(KEEP_RANGE);
  let names: string[];
  try {
    names = fs.readdirSync(to);
  } catch {
    return [];
  }
  const finished = names.filter((name) => isFinishedCopy(path.join(to, name))).sort(); // the stamp sorts by time
  const old = finished.slice(0, Math.max(0, finished.length - n));
  for (const name of old) fs.rmSync(path.join(to, name), { recursive: true, force: true });
  return old;
}

/** Reads a copy's manifest, checking its shape; a path that would leave the copy is refused. */
export function readManifest(dir: string): Manifest {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new BackupError(`${dir} has no ${MANIFEST}: it is not a finished copy`);
    throw new BackupError(`${MANIFEST} in ${dir} cannot be read`);
  }
  const m = raw as Partial<Manifest> | null;
  const okFile = (f: unknown): f is ManifestFile => {
    const x = f as Partial<ManifestFile> | null;
    return (
      typeof x?.path === 'string' && x.path !== '' && x.path !== MANIFEST && !path.isAbsolute(x.path) &&
      !x.path.split('/').some((part) => part === '..' || part === '' || part === '.') &&
      Number.isInteger(x.bytes) && typeof x.sha256 === 'string' && /^[0-9a-f]{64}$/.test(x.sha256)
    );
  };
  if (!m || m.format !== 1 || typeof m.createdAt !== 'string' || typeof m.version !== 'string' || !Array.isArray(m.files) || !m.files.every(okFile)) {
    throw new BackupError(`${MANIFEST} in ${dir} is not a manifest this version understands`);
  }
  return m as Manifest;
}

export interface Verified {
  ok: boolean;
  files: number;
  /** One plain line per problem, each naming the file. */
  problems: string[];
}

/** Checks every file of a copy against its manifest, and that the copy holds nothing the manifest does not list. */
export function verifyCopy(dir: string): Verified {
  const manifest = readManifest(dir);
  const problems: string[] = [];
  const listed = new Set<string>();
  for (const f of manifest.files) {
    listed.add(f.path);
    let bytes: Buffer;
    try {
      bytes = fs.readFileSync(path.join(dir, ...f.path.split('/')));
    } catch {
      problems.push(`${f.path} is missing`);
      continue;
    }
    if (bytes.length !== f.bytes) problems.push(`${f.path} has ${bytes.length} bytes, the manifest says ${f.bytes}`);
    else if (sha256(bytes) !== f.sha256) problems.push(`${f.path} does not match its sha256 in the manifest`);
  }
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      const rel = path.relative(dir, full).split(path.sep).join('/');
      if (e.isDirectory()) walk(full);
      else if (rel !== MANIFEST && !listed.has(rel)) problems.push(`${rel} is not in the manifest`);
    }
  };
  walk(dir);
  return { ok: problems.length === 0, files: manifest.files.length, problems };
}

/** What the stores log when they cannot read a file, skip one, or set one aside while the office starts. */
const SET_ASIDE_RE = /unreadable|could not be read|could not read|moved to|a copy is kept|skipped|newer version/i;

export interface CheckOptions {
  log: (line: string) => void;
  version?: string;
  revision?: string;
}

export interface CheckResult {
  ok: boolean;
  /** One plain line per failed step. */
  failures: string[];
}

/** A log line fit to repeat: the first argument only, cut before any quoted text (a parse error quotes the file). */
export function plainLine(args: unknown[], throwaway: string): string {
  const first = typeof args[0] === 'string' ? args[0] : String(args[0]);
  return first.split(/["']/)[0].split(throwaway).join('<copy>').trim().slice(0, 200);
}

/**
 * Proves a copy can be started from. The office runs on a throwaway copy in the system's temp folder, on a free port,
 * and is always stopped and the throwaway copy removed, also when a step fails or the command is stopped by a signal
 * (it then ends 1). Without a writable temp folder it fails with one line.
 */
export async function checkCopy(dir: string, opts: CheckOptions): Promise<CheckResult> {
  const { log } = opts;
  const failures: string[] = [];
  const fail = (step: string, why: string) => {
    failures.push(`${step}: ${why}`);
    log(`FAIL ${step}: ${why}`);
  };

  // Ctrl+C or a stop signal (a `docker exec` timeout) still removes the throwaway copy, and the command ends 1. Listened
  // for from the start, so a signal at any moment is handled, never the default kill.
  let throwaway: string | undefined;
  const onSignal = () => {
    if (throwaway) fs.rmSync(throwaway, { recursive: true, force: true });
    process.exit(1);
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  try {
    await runCheck(dir, log, fail, opts, (t) => (throwaway = t));
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }
  return { ok: failures.length === 0, failures };
}

async function runCheck(
  dir: string,
  log: (line: string) => void,
  fail: (step: string, why: string) => void,
  opts: CheckOptions,
  made: (throwaway: string) => void,
): Promise<void> {
  const copy = path.resolve(dir);
  let verified: Verified;
  try {
    verified = verifyCopy(copy);
  } catch (err) {
    fail('files', (err as Error).message);
    return;
  }
  if (!verified.ok) {
    for (const p of verified.problems) fail('files', p);
    log('SKIP start: the files do not match the manifest');
    return;
  }
  log(`PASS files: ${verified.files} files match ${MANIFEST}`);

  let throwaway: string;
  try {
    throwaway = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-check-'));
  } catch {
    fail('start', 'no writable temp folder (set TMPDIR)');
    return;
  }
  made(throwaway);
  const data = path.join(throwaway, 'data');
  const heard: unknown[][] = [];
  const { warn, error } = console;
  let server: { port: number; close(): Promise<void> } | undefined;
  try {
    fs.cpSync(copy, data, { recursive: true, filter: (src) => src !== path.join(copy, MANIFEST) });
    const { startServer } = await import('./app');
    console.warn = (...args: unknown[]) => void heard.push(args);
    console.error = (...args: unknown[]) => void heard.push(args);
    try {
      server = await startServer({ port: 0, dataDir: data, version: opts.version, revision: opts.revision });
    } finally {
      console.warn = warn;
      console.error = error;
    }
    log(`PASS start: the office started from a throwaway copy on port ${server.port}`);
  } catch (err) {
    fail('start', plainLine([(err as Error).message], data));
  }
  try {
    if (server) {
      try {
        const res = await fetch(`http://127.0.0.1:${server.port}/health`);
        const body = (await res.json().catch(() => null)) as { ok?: unknown } | null;
        if (res.status === 200 && body?.ok === true) log('PASS health: /health answered ok');
        else fail('health', `/health answered ${res.status}`);
      } catch (err) {
        fail('health', plainLine([(err as Error).message], data));
      }

      const asides = heard.map((args) => plainLine(args, data)).filter((line) => SET_ASIDE_RE.test(line));
      if (asides.length === 0) log('PASS start-up log: no file was unreadable or set aside');
      else for (const line of asides) fail('start-up log', line);
    }
  } finally {
    console.warn = warn;
    console.error = error;
    try {
      await server?.close();
    } catch (err) {
      fail('stop', plainLine([(err as Error).message], data));
    }
    fs.rmSync(throwaway, { recursive: true, force: true });
  }
}

/** The repository (or image) folder: package.json is here. */
const ROOT = path.resolve(import.meta.dirname, '..');

function appVersion(): string {
  try {
    return (JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { version?: string }).version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export interface MainOptions {
  env: Record<string, string | undefined>;
  log: (line: string) => void;
  now?: () => Date;
}

const USAGE = 'usage: npm run backup -- --to <folder> [--from <data folder>] [--keep <n>], or --check <copy folder>';

/** Reads `--name value` pairs; anything else is an error line. */
function parseArgs(argv: string[], known: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i];
    if (!name.startsWith('--') || !known.includes(name.slice(2))) throw new BackupError(`unknown option ${JSON.stringify(name)}; ${USAGE}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new BackupError(`${name} needs a value; ${USAGE}`);
    if (name.slice(2) in out) throw new BackupError(`${name} is given twice`);
    out[name.slice(2)] = value;
  }
  return out;
}

/** The command. Returns the exit code. */
export async function main(argv: string[], opts: MainOptions): Promise<number> {
  const { log } = opts;
  try {
    const args = parseArgs(argv, ['to', 'from', 'keep', 'check']);
    if (args.check !== undefined) {
      if (Object.keys(args).length > 1) throw new BackupError(`--check takes no other option; ${USAGE}`);
      const read = readConfig({ APP_REVISION: opts.env.APP_REVISION }, ROOT);
      const revision = read.ok ? read.config.revision : undefined;
      const result = await checkCopy(args.check, { log, version: appVersion(), revision });
      log(result.ok ? `Check passed: ${path.resolve(args.check)} can be started from` : `Check failed: ${path.resolve(args.check)}`);
      return result.ok ? 0 : 1;
    }
    if (args.to === undefined) throw new BackupError(`--to is required; ${USAGE}`);
    let keep: number | undefined;
    if (args.keep !== undefined) {
      if (!/^\d{1,4}$/.test(args.keep) || Number(args.keep) < 1) throw new BackupError(KEEP_RANGE);
      keep = Number(args.keep);
    }
    const read = readConfig(opts.env, ROOT);
    if (!read.ok) throw new BackupError(`a setting is wrong: ${read.errors.join('; ')}`);
    const from = path.resolve(args.from ?? read.config.dataDir);
    const commit = read.config.revision === 'unknown' ? undefined : read.config.revision;

    const now = opts.now?.() ?? new Date();
    const result = makeCopy({ from, to: args.to, version: appVersion(), commit, now });
    const bytes = result.files.reduce((n, f) => n + f.bytes, 0);
    log(`Copied ${from} into ${result.dir}: ${result.files.length} files (${bytes} bytes); left out ${result.skipped} in-between or set-aside files`);
    log(`Wrote ${MANIFEST}: ${path.basename(result.dir)} is a finished copy`);
    if (keep !== undefined) {
      const removed = keepNewest(args.to, keep);
      log(removed.length ? `Kept the ${keep} newest copies; removed ${removed.join(', ')}` : `Kept the ${keep} newest copies; nothing to remove`);
    }
    return 0;
  } catch (err) {
    log(`Backup failed: ${err instanceof BackupError ? err.message : (err as Error).message}`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const code = await main(process.argv.slice(2), { env: process.env, log: (line) => console.log(line) });
  process.exit(code);
}
