// Gets the files the office's Quake needs: `npm run quake:setup` (the folder is `quake/`, or QUAKE_DIR).
//
// Downloads two pinned releases (the game engine, FTEQW, and LibreQuake's free levels, models and sounds), checks every
// download and every file taken out of it against the sha256 pinned below, and writes the files plus their licence texts,
// a `.gz` copy for each file that shrinks, and manifest.json last. It all happens in a temporary folder next to the
// target and is renamed into place at the end, so a failure or Ctrl+C leaves the old install (or nothing), never half.
// Run it again and it says "already set up" without downloading. It never touches a folder it did not make, and it
// never fetches or mentions data of id Software: LibreQuake is a free replacement made from scratch.
// Plain Node, no dependency: the zip reader is tools/quake-zip.ts.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { QUAKE_MANIFEST_FILE, readManifest, type QuakeCredit, type QuakeFile, type QuakeFileType, type QuakeManifest } from '../shared/quake';
import { extractEntry, readZip, ZipError } from './quake-zip';

// --- the pins ------------------------------------------------------------------------------------------------------

/** One file we keep: where it comes from, and what it must be. */
export interface FilePin {
  /** Its flat name in the Quake folder. */
  name: string;
  /** The name inside the zip; left out when the download is the file itself. */
  entry?: string;
  size: number;
  sha256: string;
  type: QuakeFileType;
}

/** One download: a zip (several files taken out of it) or a single file. */
export interface SourcePin {
  label: string;
  url: string;
  size: number;
  sha256: string;
  files: FilePin[];
}

export interface Pins {
  sources: SourcePin[];
  credits: QuakeCredit[];
}

const TEXT = 'text/plain; charset=utf-8';
const FTE = 'c781d13255ce72fcd24e47567244f970e1ba7c50';
const LQ_ZIP = 'lite/id1/';

export const PINS: Pins = {
  sources: [
    {
      label: 'the game engine (FTEQW, 2 MB)',
      url: 'https://github.com/fte-team/fteqw/releases/download/2025-09-27/fteqw-web-c781d13.zip',
      size: 2082413,
      sha256: '41d7d9cbe0ecef1aa7e1babb05f91e40509e6ba895f15213192ac4c69d352bf1',
      files: [
        { name: 'ftewebgl.js', entry: 'ftewebgl.js', size: 168220, sha256: '695d33f0cb2213a8248afbcb90cb40e4227bc2bb2ffab5422df126d40c612c0d', type: 'text/javascript' },
        { name: 'ftewebgl.wasm', entry: 'ftewebgl.wasm', size: 6323928, sha256: '6dc39be10cdad88bdb7861ee3ab23cbe8d62dd7e79bc38b18da15eb04b2610d8', type: 'application/wasm' },
      ],
    },
    {
      label: "the engine's licence",
      url: `https://raw.githubusercontent.com/fte-team/fteqw/${FTE}/LICENSE`,
      size: 17523,
      sha256: 'b1119350db1dc0964bf5a786784632fd7769d958c1166fd1bfc3e873f24ceccb',
      files: [{ name: 'licence-fteqw-gpl2.txt', size: 17523, sha256: 'b1119350db1dc0964bf5a786784632fd7769d958c1166fd1bfc3e873f24ceccb', type: TEXT }],
    },
    {
      label: 'the free game data (LibreQuake, 53 MB)',
      url: 'https://github.com/lavenderdotpet/LibreQuake/releases/download/v0.09-beta/lite.zip',
      size: 55987573,
      sha256: '428e736b2f01d953e09a08c60bee975bdc4a0ac2219e97fa095c8af41754da83',
      files: [
        { name: 'pak0.pak', entry: `${LQ_ZIP}pak0.pak`, size: 43948916, sha256: '0dd895a425e75d9908025dcfe340f75f5b8166ada68b2d7ee54d8d91d29378ff', type: 'application/octet-stream' },
        { name: 'pak1.pak', entry: `${LQ_ZIP}pak1.pak`, size: 5856792, sha256: '28423c01836341d9e3c6465b407a44ae94e4e29e954544a67739686850e39365', type: 'application/octet-stream' },
        { name: 'licence-libreq-bsd3.txt', entry: `${LQ_ZIP}docs/COPYING`, size: 1697, sha256: 'c3426ae10fd52ab1a3c3d4de4f2fae60543403e3cfd09ae5dc2ec16ae4717d28', type: TEXT },
        { name: 'licence-libreq-credits.txt', entry: `${LQ_ZIP}docs/CREDITS`, size: 3254, sha256: '60b632851de3e5d02cb96ed158ff06700ced1c9fb6425f2d5d10509392021bd0', type: TEXT },
        { name: 'licence-libreq-readme.txt', entry: `${LQ_ZIP}docs/README-IMPORTANT-LICENCE-INFO`, size: 706, sha256: '121e4f2bbae888f442be76795c7e1b431bbfce9c7dd968407b4da969ccb50eae', type: TEXT },
        { name: 'licence-libreq-gpl2.txt', entry: `${LQ_ZIP}docs/misc-docs/COPYING`, size: 17992, sha256: '32b1062f7da84967e7019d01ab805935caa7ab7321a7ced0e30ebe75e5df1670', type: TEXT },
        // Part of LibreQuake's textures and sounds come from Freedoom, whose BSD licence asks for its notice to travel along.
        { name: 'licence-freedoom-bsd3.txt', entry: `${LQ_ZIP}docs/freedoom-docs/COPYING.adoc`, size: 1611, sha256: '07b1d04bb498dfcce23bc186bf72ae0356f67c1f90361e9d2394e54b296facc8', type: TEXT },
      ],
    },
  ],
  credits: [
    {
      name: 'FTE QuakeWorld (FTEQW)',
      what: 'the game engine that runs Quake in your browser',
      source: `https://github.com/fte-team/fteqw/tree/${FTE}`,
      licences: [{ label: 'GNU General Public License, version 2', file: 'licence-fteqw-gpl2.txt' }],
    },
    {
      name: 'LibreQuake',
      what: 'the free levels, models, textures and sounds',
      source: 'https://github.com/lavenderdotpet/LibreQuake/tree/v0.09-beta',
      licences: [
        { label: 'LibreQuake licence (BSD 3-clause)', file: 'licence-libreq-bsd3.txt' },
        { label: 'Freedoom licence (BSD 3-clause)', file: 'licence-freedoom-bsd3.txt' },
        { label: 'Which licence covers what', file: 'licence-libreq-readme.txt' },
        { label: 'Game logic (GNU General Public License, version 2)', file: 'licence-libreq-gpl2.txt' },
        { label: 'The people who made it', file: 'licence-libreq-credits.txt' },
      ],
    },
  ],
};

// --- small helpers -------------------------------------------------------------------------------------------------

/** What goes wrong in a way the person running it can read: shown as one line. */
export class SetupError extends Error {}

const sha256 = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const mb = (n: number) => `${Math.max(1, Math.round(n / 1048576))} MB`;

/** First 12 hex of the sha256 over the sorted "name sha256" lines of every file, so it changes whenever any file does. */
export function pinsVersion(pins: Pins): string {
  const lines = pins.sources.flatMap((s) => s.files.map((f) => `${f.name} ${f.sha256}\n`)).sort();
  return crypto.createHash('sha256').update(lines.join('')).digest('hex').slice(0, 12);
}

/** Fetches one https address into memory, never more than `max` bytes. */
export type Download = (url: string, opts: { max: number; signal?: AbortSignal; onProgress: (got: number) => void }) => Promise<Buffer>;

/** The real download: Node's own fetch, with redirects (GitHub serves releases from another host). */
export const httpDownload: Download = async (url, { max, signal, onProgress }) => {
  if (!url.startsWith('https://')) throw new SetupError('only https addresses are fetched');
  const limit = AbortSignal.timeout(10 * 60 * 1000);
  const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, limit]) : limit, headers: { 'user-agent': 'shyft-office-quake-setup' } });
  if (!res.ok || !res.body) throw new SetupError(`the server answered ${res.status}`);
  if (new URL(res.url).protocol !== 'https:') throw new SetupError('the download was sent to a plain http address');
  const parts: Buffer[] = [];
  let got = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    got += chunk.length;
    if (got > max) throw new SetupError('the download is bigger than expected');
    parts.push(Buffer.from(chunk));
    onProgress(got);
  }
  return Buffer.concat(parts);
};

// --- looking at what is there ---------------------------------------------------------------------------------------

type Target = 'missing' | 'empty' | 'ours';

/** What the target folder is: nothing, an empty folder, or one this tool made. Anything else is refused and left alone. */
function inspectTarget(dir: string): Target {
  let st: fs.Stats;
  try {
    st = fs.lstatSync(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
    throw e;
  }
  if (st.isDirectory()) {
    if (fs.readdirSync(dir).length === 0) return 'empty';
    try {
      const m = readManifest(JSON.parse(fs.readFileSync(path.join(dir, QUAKE_MANIFEST_FILE), 'utf8')));
      if (m.ok) return 'ours';
    } catch {
      // No readable manifest: not ours.
    }
  }
  throw new SetupError(
    `${dir} already exists and was not made by this tool, so it was left alone. Pick another folder with QUAKE_DIR, or empty this one yourself.`,
  );
}

/** Why the folder is not a whole install of exactly these pins, or null when every file is there and matches. */
export function checkInstall(dir: string, pins: Pins): string | null {
  let manifest: QuakeManifest;
  try {
    const m = readManifest(JSON.parse(fs.readFileSync(path.join(dir, QUAKE_MANIFEST_FILE), 'utf8')));
    if (!m.ok) return 'its list of files is not valid';
    manifest = m.manifest;
  } catch {
    return 'its list of files is missing';
  }
  if (manifest.version !== pinsVersion(pins)) return 'it is another version';
  const wanted = pins.sources.flatMap((s) => s.files);
  if (manifest.files.length !== wanted.length) return 'its list of files is different';
  for (const pin of wanted) {
    const f = manifest.files.find((x) => x.name === pin.name);
    if (!f || f.size !== pin.size || f.type !== pin.type) return `${pin.name} is not as expected`;
    let bytes: Buffer;
    try {
      bytes = fs.readFileSync(path.join(dir, pin.name));
    } catch {
      return `${pin.name} is missing`;
    }
    if (bytes.length !== pin.size || sha256(bytes) !== pin.sha256) return `${pin.name} is damaged`;
    if (f.gz) {
      try {
        if (sha256(zlib.gunzipSync(fs.readFileSync(path.join(dir, `${pin.name}.gz`)))) !== pin.sha256) return `${pin.name}.gz is damaged`;
      } catch {
        return `${pin.name}.gz is missing or damaged`;
      }
    }
  }
  return null;
}

// --- the setup ------------------------------------------------------------------------------------------------------

export interface SetupOptions {
  /** The Quake folder. */
  dir: string;
  pins: Pins;
  download: Download;
  /** One plain line. */
  log: (line: string) => void;
  /** Called while a download runs; only for showing progress. */
  progress?: (label: string, got: number, total: number) => void;
  /** Ctrl+C: stops at the next step; the temporary folder is removed. */
  signal?: AbortSignal;
}

/** Sets Quake up in `dir`. Resolves 'installed' or 'already'; throws SetupError (one plain line) when it cannot, with nothing changed. */
export async function runSetup(opts: SetupOptions): Promise<'installed' | 'already'> {
  const { pins, download, log, progress, signal } = opts;
  const dir = path.resolve(opts.dir);
  const parent = path.dirname(dir);
  const base = path.basename(dir);

  const target = inspectTarget(dir);
  if (target === 'ours') {
    const why = checkInstall(dir, pins);
    if (why === null) {
      log(`Quake is already set up in ${dir} (version ${pinsVersion(pins)}). Nothing to download.`);
      return 'already';
    }
    log(`The Quake files in ${dir} need to be replaced: ${why}.`);
  }

  fs.mkdirSync(parent, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(parent, `.${base}.setup-`));
  let old: string | undefined;
  try {
    // mkdtemp makes it private to this user; the folder keeps this mode once it is renamed into place.
    fs.chmodSync(tmp, 0o755);
    const files: QuakeFile[] = [];

    for (const src of pins.sources) {
      signal?.throwIfAborted();
      log(`Getting ${src.label}…`);
      let bytes: Buffer;
      try {
        bytes = await download(src.url, { max: src.size, signal, onProgress: (got) => progress?.(src.label, got, src.size) });
      } catch (e) {
        if (signal?.aborted) throw e;
        const why = (e as Error).cause instanceof Error ? (e as Error).cause : e;
        throw new SetupError(`could not get ${src.label}: ${(why as Error).message}`);
      }
      if (bytes.length !== src.size || sha256(bytes) !== src.sha256) {
        throw new SetupError(`${src.label} is not the file this version expects (its checksum does not match), so nothing was installed.`);
      }

      const zipped = src.files.some((f) => f.entry);
      const entries = zipped ? readZip(bytes) : undefined;
      for (const pin of src.files) {
        signal?.throwIfAborted();
        let data: Buffer;
        if (pin.entry) {
          const e = entries?.get(pin.entry);
          if (!e) throw new SetupError(`${pin.entry} is not in the download of ${src.label}`);
          data = extractEntry(bytes, e);
        } else data = bytes;
        if (data.length !== pin.size || sha256(data) !== pin.sha256) throw new SetupError(`${pin.name} is not the file this version expects (its checksum does not match), so nothing was installed.`);
        fs.writeFileSync(path.join(tmp, pin.name), data);
        // A twin for the browsers that take gzip, only when it is really smaller.
        const gz = zlib.gzipSync(data, { level: 9 });
        const shrinks = gz.length < data.length;
        if (shrinks) fs.writeFileSync(path.join(tmp, `${pin.name}.gz`), gz);
        files.push({ name: pin.name, size: pin.size, type: pin.type, gz: shrinks });
      }
    }

    // Written last: a folder with a manifest is a whole one.
    const manifest: QuakeManifest = { version: pinsVersion(pins), files, credits: pins.credits };
    if (!readManifest(manifest).ok) throw new SetupError('the list of files it would write is not valid (this is a bug in the setup)');
    fs.writeFileSync(path.join(tmp, QUAKE_MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
    const why = checkInstall(tmp, pins);
    if (why) throw new SetupError(`what was written does not check out (${why}), so nothing was installed.`);

    signal?.throwIfAborted();
    log('Putting the files in place…');
    if (target === 'ours') {
      // The old install steps aside first and comes back if the new one cannot take its place.
      old = path.join(parent, `.${base}.old-${crypto.randomBytes(4).toString('hex')}`);
      fs.renameSync(dir, old);
      try {
        fs.renameSync(tmp, dir);
      } catch (e) {
        fs.renameSync(old, dir);
        old = undefined;
        throw e;
      }
    } else {
      try {
        fs.renameSync(tmp, dir);
      } catch (e) {
        throw new SetupError(`could not put the files in ${dir}: ${(e as Error).message}`);
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    if (old) {
      try {
        fs.rmSync(old, { recursive: true, force: true });
      } catch {
        log(`Could not remove the old files in ${old}; you can delete that folder.`);
      }
    }
  }
  const total = pins.sources.flatMap((s) => s.files).reduce((n, f) => n + f.size, 0);
  log(`Done. Quake is set up in ${dir} (version ${pinsVersion(pins)}, ${mb(total)}).`);
  return 'installed';
}

// --- command line ---------------------------------------------------------------------------------------------------

/** The folder: QUAKE_DIR when set, else `quake/` in the repository. */
export function quakeDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.QUAKE_DIR ? path.resolve(env.QUAKE_DIR) : path.resolve(import.meta.dirname, '..', 'quake');
}

async function main(): Promise<number> {
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  let last = 0;
  const tty = process.stdout.isTTY;
  try {
    await runSetup({
      dir: quakeDir(),
      pins: PINS,
      download: httpDownload,
      signal: ctl.signal,
      log: (line) => {
        if (tty) process.stdout.write('\r\x1b[K');
        console.log(line);
      },
      // A live percentage on a terminal; a log file only gets the lines.
      progress: (label, got, total) => {
        const now = Date.now();
        if (!tty || (now - last < 250 && got < total)) return;
        last = now;
        process.stdout.write(`\r  ${mb(got)} of ${mb(total)}`);
      },
    });
    return 0;
  } catch (e) {
    if (ctl.signal.aborted) {
      console.error('Stopped. Nothing was changed.');
      return 130;
    }
    const known = e instanceof SetupError || e instanceof ZipError;
    console.error(`Quake setup failed: ${known ? (e as Error).message : `${(e as Error).message} (${(e as NodeJS.ErrnoException).code ?? 'unexpected'})`}`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) process.exitCode = await main();
