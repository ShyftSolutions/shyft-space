import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readManifest, type QuakeManifest } from '../../shared/quake';
import { checkInstall, pinsVersion, runSetup, SetupError, type Download, type Pins } from '../../tools/quake-setup';
import { extractEntry, readZip, ZipError } from '../../tools/quake-zip';

// The Quake setup, with no network: tiny made-up zips stand in for the two releases. The reader unpacks only what it
// is asked for and refuses what it cannot judge; a wrong checksum stops everything with the old install untouched.

// --- a tiny zip writer -----------------------------------------------------------------------------------------

interface MakeEntry {
  name: string;
  data: Buffer;
  method?: 0 | 8;
  flags?: number;
  /** Writes this in the size field of the central directory (0xffffffff = zip64 marker). */
  sizeField?: number;
}

function makeZip(entries: MakeEntry[], opts: { cdOffsetShift?: number; zip64Locator?: boolean } = {}): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const method = e.method ?? 0;
    const body = method === 8 ? zlib.deflateRawSync(e.data) : e.data;
    const name = Buffer.from(e.name);
    const crc = zlib.crc32(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(e.flags ?? 0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(e.flags ?? 0, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(e.sizeField ?? e.data.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    central.push(cd, name);
    offset += 30 + name.length + body.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(offset + (opts.cdOffsetShift ?? 0), 16);
  const locator = Buffer.alloc(20);
  if (opts.zip64Locator) locator.writeUInt32LE(0x07064b50, 0);
  return Buffer.concat([...locals, cdBuf, ...(opts.zip64Locator ? [locator] : []), end]);
}

const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const buf = (s: string) => Buffer.from(s);

// --- made-up pins -----------------------------------------------------------------------------------------------

const ENGINE_JS = buf('console.log("engine");\n'.repeat(200));
const ENGINE_WASM = Buffer.concat([buf('\0asm'), crypto.randomBytes(300)]);
const PAK0 = Buffer.concat([buf('PACK'), crypto.randomBytes(500)]);
const LICENCE = buf('Licence text\n'.repeat(100));
const GPL = buf('GPL text\n'.repeat(100));
const TINY = buf('x');

const zipEngine = () =>
  makeZip([
    { name: 'ftewebgl.js', data: ENGINE_JS, method: 8 },
    { name: 'other.html', data: buf('not wanted') },
    { name: 'ftewebgl.wasm', data: ENGINE_WASM },
  ]);
const zipData = () =>
  makeZip([
    { name: 'lite/id1/pak0.pak', data: PAK0, method: 8 },
    { name: 'lite/id1/docs/COPYING', data: LICENCE, method: 8 },
    { name: 'lite/id1/music/track02.ogg', data: crypto.randomBytes(100) },
    { name: 'lite/id1/docs/tiny', data: TINY },
  ]);

const URL_ENGINE = 'https://example.test/engine.zip';
const URL_GPL = 'https://example.test/LICENSE';
const URL_DATA = 'https://example.test/data.zip';

function makePins(): { pins: Pins; files: Map<string, Buffer> } {
  const engine = zipEngine();
  const data = zipData();
  const pins: Pins = {
    sources: [
      {
        label: 'the engine',
        url: URL_ENGINE,
        size: engine.length,
        sha256: sha(engine),
        files: [
          { name: 'ftewebgl.js', entry: 'ftewebgl.js', size: ENGINE_JS.length, sha256: sha(ENGINE_JS), type: 'text/javascript' },
          { name: 'ftewebgl.wasm', entry: 'ftewebgl.wasm', size: ENGINE_WASM.length, sha256: sha(ENGINE_WASM), type: 'application/wasm' },
        ],
      },
      {
        label: 'the engine licence',
        url: URL_GPL,
        size: GPL.length,
        sha256: sha(GPL),
        files: [{ name: 'licence-gpl.txt', size: GPL.length, sha256: sha(GPL), type: 'text/plain; charset=utf-8' }],
      },
      {
        label: 'the data',
        url: URL_DATA,
        size: data.length,
        sha256: sha(data),
        files: [
          { name: 'pak0.pak', entry: 'lite/id1/pak0.pak', size: PAK0.length, sha256: sha(PAK0), type: 'application/octet-stream' },
          { name: 'licence-data.txt', entry: 'lite/id1/docs/COPYING', size: LICENCE.length, sha256: sha(LICENCE), type: 'text/plain; charset=utf-8' },
          { name: 'tiny.txt', entry: 'lite/id1/docs/tiny', size: 1, sha256: sha(TINY), type: 'text/plain; charset=utf-8' },
        ],
      },
    ],
    credits: [
      { name: 'Engine', what: 'the engine', source: 'https://example.test/engine', licences: [{ label: 'GPL', file: 'licence-gpl.txt' }] },
      { name: 'Data', what: 'the data', source: 'https://example.test/data', licences: [{ label: 'BSD', file: 'licence-data.txt' }] },
    ],
  };
  const files = new Map([
    [URL_ENGINE, engine],
    [URL_GPL, GPL],
    [URL_DATA, data],
  ]);
  return { pins, files };
}

/** A download that serves from a map and counts what was asked for. */
function fakeDownload(files: Map<string, Buffer>): { download: Download; asked: string[] } {
  const asked: string[] = [];
  const download: Download = async (url, { onProgress }) => {
    asked.push(url);
    const b = files.get(url);
    if (!b) throw new Error('no such address');
    onProgress(b.length);
    return b;
  };
  return { download, asked };
}

// --- the tests ------------------------------------------------------------------------------------------------------

let root: string;
let dir: string;
let lines: string[];

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'quake-setup-'));
  dir = path.join(root, 'quake');
  lines = [];
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const run = (pins: Pins, download: Download, to = dir) => runSetup({ dir: to, pins, download, log: (l) => lines.push(l) });
/** The folder's file names, plus the siblings of it in `root` (a leftover temporary folder shows up there). */
const ls = (d: string) => fs.readdirSync(d).sort();

describe('the zip reader', () => {
  it('unpacks a stored and a deflated entry and ignores the others', () => {
    const z = zipEngine();
    const entries = readZip(z);
    expect([...entries.keys()]).toEqual(['ftewebgl.js', 'other.html', 'ftewebgl.wasm']);
    expect(extractEntry(z, entries.get('ftewebgl.js')!).equals(ENGINE_JS)).toBe(true);
    expect(extractEntry(z, entries.get('ftewebgl.wasm')!).equals(ENGINE_WASM)).toBe(true);
  });

  it('does not list an entry that is not there', () => {
    expect(readZip(zipEngine()).get('nope')).toBeUndefined();
  });

  it('refuses damaged bytes: a flipped byte in a stored entry and in a deflated one', () => {
    for (const method of [0, 8] as const) {
      const z = makeZip([{ name: 'a', data: buf('hello hello hello hello'), method }]);
      z[30 + 1 + 3] ^= 0xff; // inside the entry's data
      const e = readZip(z).get('a')!;
      expect(() => extractEntry(z, e)).toThrow(ZipError);
    }
  });

  it('refuses a file that is not a zip, and one that is cut short', () => {
    expect(() => readZip(buf('this is not a zip file at all, really'))).toThrow(ZipError);
    const z = zipEngine();
    expect(() => readZip(z.subarray(0, z.length - 10))).toThrow(ZipError);
  });

  it('refuses encrypted entries, zip64 and other compression methods', () => {
    expect(() => readZip(makeZip([{ name: 'a', data: buf('x'), flags: 1 }]))).toThrow(/encrypted/);
    expect(() => readZip(makeZip([{ name: 'a', data: buf('x'), sizeField: 0xffffffff }]))).toThrow(/zip64/);
    expect(() => readZip(makeZip([{ name: 'a', data: buf('x') }], { zip64Locator: true }))).toThrow(/zip64/);
    const odd = makeZip([{ name: 'a', data: buf('x') }]);
    odd.writeUInt16LE(12, odd.indexOf(buf('PK\x01\x02')) + 10); // bzip2
    expect(() => readZip(odd)).toThrow(/compression method/);
  });

  it('refuses a directory that points outside the file, and an entry whose data runs past the directory', () => {
    expect(() => readZip(makeZip([{ name: 'a', data: buf('x') }], { cdOffsetShift: 500 }))).toThrow(ZipError);
    const z = makeZip([{ name: 'a', data: buf('hello') }]);
    const cd = z.indexOf(buf('PK\x01\x02'));
    z.writeUInt32LE(9999, cd + 20); // compressed size beyond the file
    expect(() => extractEntry(z, readZip(z).get('a')!)).toThrow(ZipError);
    const z2 = makeZip([{ name: 'a', data: buf('hello') }]);
    z2.writeUInt32LE(0x7fffff00, z2.indexOf(buf('PK\x01\x02')) + 42); // header offset beyond the file
    expect(() => extractEntry(z2, readZip(z2).get('a')!)).toThrow(ZipError);
  });

  it('stops a deflate stream that unpacks to more than the entry says', () => {
    const z = makeZip([{ name: 'a', data: Buffer.alloc(100_000, 1), method: 8 }]);
    z.writeUInt32LE(10, z.indexOf(buf('PK\x01\x02')) + 24); // says 10 bytes
    expect(() => extractEntry(z, readZip(z).get('a')!)).toThrow(ZipError);
  });
});

describe('npm run quake:setup', () => {
  it('writes the wanted files, a gz twin only where it shrinks, and the manifest last', async () => {
    const { pins, files } = makePins();
    const { download, asked } = fakeDownload(files);
    expect(await run(pins, download)).toBe('installed');

    expect(asked).toEqual([URL_ENGINE, URL_GPL, URL_DATA]);
    // The music in the data zip is never taken; the single byte does not shrink, so it has no twin.
    expect(ls(dir)).toEqual([
      'ftewebgl.js', 'ftewebgl.js.gz', 'ftewebgl.wasm', 'licence-data.txt', 'licence-data.txt.gz', 'licence-gpl.txt', 'licence-gpl.txt.gz', 'manifest.json', 'pak0.pak', 'tiny.txt',
    ].sort());
    expect(ls(root)).toEqual(['quake']); // no temporary folder left behind
    expect(fs.readFileSync(path.join(dir, 'ftewebgl.js')).equals(ENGINE_JS)).toBe(true);
    expect(zlib.gunzipSync(fs.readFileSync(path.join(dir, 'ftewebgl.js.gz'))).equals(ENGINE_JS)).toBe(true);
    expect(fs.statSync(dir).mode & 0o755).toBe(0o755);

    const m = readManifest(JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')));
    expect(m.ok).toBe(true);
    const manifest = (m as { manifest: QuakeManifest }).manifest;
    expect(manifest.version).toBe(pinsVersion(pins));
    expect(manifest.files.find((f) => f.name === 'ftewebgl.js')).toEqual({ name: 'ftewebgl.js', size: ENGINE_JS.length, type: 'text/javascript', gz: true });
    expect(manifest.files.find((f) => f.name === 'tiny.txt')?.gz).toBe(false);
    expect(manifest.files.find((f) => f.name === 'pak0.pak')?.gz).toBe(false); // random bytes
    expect(checkInstall(dir, pins)).toBeNull();
  });

  it('the version changes when any file does', () => {
    const { pins } = makePins();
    const other = structuredClone(pins);
    other.sources[0].files[0].sha256 = '0'.repeat(64);
    expect(pinsVersion(pins)).toMatch(/^[0-9a-f]{12}$/);
    expect(pinsVersion(other)).not.toBe(pinsVersion(pins));
  });

  it('a second run says it is already set up and downloads nothing', async () => {
    const { pins, files } = makePins();
    await run(pins, fakeDownload(files).download);
    const again = fakeDownload(files);
    lines = [];
    expect(await run(pins, again.download)).toBe('already');
    expect(again.asked).toEqual([]);
    expect(lines.join('\n')).toMatch(/already set up/);
  });

  it('a damaged or missing file in our own folder is put right again', async () => {
    const { pins, files } = makePins();
    await run(pins, fakeDownload(files).download);
    fs.writeFileSync(path.join(dir, 'pak0.pak'), 'cut');
    const again = fakeDownload(files);
    expect(await run(pins, again.download)).toBe('installed');
    expect(again.asked.length).toBe(3);
    expect(checkInstall(dir, pins)).toBeNull();
    expect(ls(root)).toEqual(['quake']);

    fs.rmSync(path.join(dir, 'ftewebgl.js.gz'));
    expect(checkInstall(dir, pins)).toMatch(/ftewebgl\.js\.gz/);
  });

  it('a download that does not match its checksum stops everything and leaves the old install as it was', async () => {
    const { pins, files } = makePins();
    await run(pins, fakeDownload(files).download);
    const before = fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8');

    // A new version of the pins (the engine changed), but the server hands out something else.
    const next = structuredClone(pins);
    next.sources[1].sha256 = '1'.repeat(64);
    next.sources[1].files[0].sha256 = '1'.repeat(64);
    await expect(run(next, fakeDownload(files).download)).rejects.toThrow(SetupError);
    await expect(run(next, fakeDownload(files).download)).rejects.toThrow(/checksum/);
    expect(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).toBe(before);
    expect(checkInstall(dir, pins)).toBeNull();
    expect(ls(root)).toEqual(['quake']);
  });

  it('refuses a changed byte in a download, in a file taken out of a zip, and a download of the wrong size', async () => {
    const { pins, files } = makePins();
    const bad = new Map(files);
    const z = Buffer.from(files.get(URL_ENGINE)!);
    z[40] ^= 1; // inside the deflated js entry's data
    bad.set(URL_ENGINE, z);
    await expect(run(pins, fakeDownload(bad).download)).rejects.toThrow(/checksum/);
    expect(fs.existsSync(dir)).toBe(false);

    // The zip is as pinned, but one pinned file inside it is not what was expected.
    const wrongInside = structuredClone(pins);
    wrongInside.sources[0].files[1].sha256 = '2'.repeat(64);
    await expect(run(wrongInside, fakeDownload(files).download)).rejects.toThrow(/ftewebgl\.wasm.*checksum/);

    bad.set(URL_ENGINE, files.get(URL_ENGINE)!.subarray(0, 50));
    await expect(run(pins, fakeDownload(bad).download)).rejects.toThrow(/checksum/);
    expect(fs.existsSync(dir)).toBe(false);
    expect(ls(root)).toEqual([]);
  });

  it('a failed download or an entry missing from the zip leaves nothing behind', async () => {
    const { pins, files } = makePins();
    const gone = new Map(files);
    gone.delete(URL_DATA);
    await expect(run(pins, fakeDownload(gone).download)).rejects.toThrow(/could not get the data/);

    const missing = structuredClone(pins);
    missing.sources[0].files[0].entry = 'not-there.js';
    await expect(run(missing, fakeDownload(files).download)).rejects.toThrow(/not-there\.js/);
    expect(ls(root)).toEqual([]);
  });

  it('refuses a folder that is not ours and never changes it', async () => {
    const { pins, files } = makePins();
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'mine');
    const { download, asked } = fakeDownload(files);
    await expect(run(pins, download)).rejects.toThrow(/was not made by this tool/);
    expect(asked).toEqual([]);
    expect(ls(dir)).toEqual(['notes.txt']);

    // A manifest.json that is not one of ours does not make it ours.
    fs.writeFileSync(path.join(dir, 'manifest.json'), '{"name":"something else"}');
    await expect(run(pins, download)).rejects.toThrow(/was not made by this tool/);
    expect(ls(dir)).toEqual(['manifest.json', 'notes.txt']);

    // A plain file, or a link, at the target is refused too.
    const file = path.join(root, 'afile');
    fs.writeFileSync(file, 'x');
    await expect(run(pins, download, file)).rejects.toThrow(/was not made by this tool/);
    const link = path.join(root, 'link');
    fs.symlinkSync(dir, link);
    await expect(run(pins, download, link)).rejects.toThrow(/was not made by this tool/);
  });

  it('accepts an existing empty folder (the Docker build makes one)', async () => {
    const { pins, files } = makePins();
    fs.mkdirSync(dir);
    expect(await run(pins, fakeDownload(files).download)).toBe('installed');
    expect(checkInstall(dir, pins)).toBeNull();
    expect(ls(root)).toEqual(['quake']);
  });

  it('stops at Ctrl+C with nothing changed', async () => {
    const { pins, files } = makePins();
    const ctl = new AbortController();
    const { download } = fakeDownload(files);
    const slow: Download = async (url, o) => {
      const b = await download(url, o);
      ctl.abort();
      return b;
    };
    await expect(runSetup({ dir, pins, download: slow, log: () => undefined, signal: ctl.signal })).rejects.toThrow();
    expect(ls(root)).toEqual([]);
  });
});

describe('readManifest', () => {
  const good = (): QuakeManifest => ({
    version: 'abcdef012345',
    files: [
      { name: 'ftewebgl.js', size: 10, type: 'text/javascript', gz: true },
      { name: 'licence-a.txt', size: 5, type: 'text/plain; charset=utf-8', gz: false },
    ],
    credits: [{ name: 'A', what: 'a thing', source: 'https://github.com/a/b/tree/v1', licences: [{ label: 'BSD', file: 'licence-a.txt' }] }],
  });
  const errors = (j: unknown) => {
    const r = readManifest(j);
    return r.ok ? [] : r.errors;
  };

  it('accepts a good one and returns only the known fields', () => {
    const r = readManifest({ ...good(), extra: 1 });
    expect(r).toEqual({ ok: true, manifest: good() });
  });

  it('refuses what is not an object, a bad version, and no files', () => {
    expect(errors(null)).toEqual(['not-an-object']);
    expect(errors([])).toEqual(['not-an-object']);
    expect(errors({ ...good(), version: 'ABCDEF012345' })).toContain('bad-version');
    expect(errors({ ...good(), version: 'abc' })).toContain('bad-version');
    expect(errors({ ...good(), files: [] })).toContain('bad-files');
  });

  it('refuses names that are not flat, hidden, doubled, or clash with a twin or the manifest', () => {
    for (const name of ['../x.js', 'a/b.js', '.hidden', '..', '.', 'a b.js', 'a\\b', 'x.js.gz', 'manifest.json', '', 'é.js', 'a'.repeat(65)]) {
      const m = good();
      m.files[0].name = name;
      m.credits = [];
      expect(errors(m), name).toContain('bad-file-name-0');
    }
    const dup = good();
    dup.files[1].name = 'ftewebgl.js';
    dup.credits = [];
    expect(errors(dup)).toContain('duplicate-file-ftewebgl.js');
  });

  it('refuses bad sizes, types and gz flags', () => {
    for (const size of [0, -1, 1.5, '10', null, Number.MAX_SAFE_INTEGER + 1]) {
      const m = good();
      (m.files[0] as { size: unknown }).size = size;
      expect(errors(m), String(size)).toContain('bad-size-ftewebgl.js');
    }
    const t = good();
    (t.files[0] as { type: unknown }).type = 'text/html';
    expect(errors(t)).toContain('bad-type-ftewebgl.js');
    const g = good();
    (g.files[0] as { gz: unknown }).gz = 'yes';
    expect(errors(g)).toContain('bad-gz-ftewebgl.js');
  });

  it('refuses credits whose link is not https, or whose licence file is not in the files', () => {
    for (const source of ['http://github.com/a/b', 'javascript:alert(1)', 'github.com/a/b', 'https://user:pw@github.com/a', 5]) {
      const m = good();
      (m.credits[0] as { source: unknown }).source = source;
      expect(errors(m), String(source)).toContain('bad-credit-source-0');
    }
    const l = good();
    l.credits[0].licences[0].file = 'licence-missing.txt';
    expect(errors(l)).toContain('bad-licence-0');
    const n = good();
    n.credits[0].name = '';
    expect(errors(n)).toContain('bad-credit-text-0');
  });
});
