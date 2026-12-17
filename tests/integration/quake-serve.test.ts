import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RunningServer } from '../../server/app';
import { loadQuake } from '../../server/quake';
import { readQuakeIndex } from '../../shared/quake';
import { startTestServer } from './helpers';

const VERSION = '0123456789ab';
const OFFICE = "frame-ancestors 'self' https://portal.example; base-uri 'self'; object-src 'none'";
const FILE_POLICY = `${OFFICE}; sandbox; default-src 'none'`;
/** The page's policy: its one inline script is named by its hash, and nothing is loaded from our server. */
const playPolicy = (hash: string) =>
  `${OFFICE}; default-src 'none'; script-src 'sha256-${hash}' blob: 'wasm-unsafe-eval'; connect-src 'none'; img-src blob: data:; media-src blob:; ` +
  `form-action 'none'; sandbox allow-scripts allow-pointer-lock`;
const PAK = Buffer.from('a made-up game file '.repeat(500));
const FILES = [
  { name: 'ftewebgl.js', type: 'text/javascript', gz: true, bytes: Buffer.from('console.log("engine");'.repeat(50)) },
  { name: 'ftewebgl.wasm', type: 'application/wasm', gz: true, bytes: Buffer.from([0, 0x61, 0x73, 0x6d]) },
  { name: 'pak0.pak', type: 'application/octet-stream', gz: true, bytes: PAK },
  { name: 'licence.txt', type: 'text/plain; charset=utf-8', gz: false, bytes: Buffer.from('Do as you like.') },
];
const CREDITS = [{ name: 'Someone', what: 'the levels', source: 'https://example.org/source', licences: [{ label: 'Licence', file: 'licence.txt' }] }];

const made: string[] = [];
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-quake-'));
  made.push(dir);
  return dir;
}

function install(): string {
  const dir = tempDir();
  for (const f of FILES) {
    fs.writeFileSync(path.join(dir, f.name), f.bytes);
    if (f.gz) fs.writeFileSync(path.join(dir, `${f.name}.gz`), gzipSync(f.bytes));
  }
  const files = FILES.map(({ name, type, gz, bytes }) => ({ name, type, gz, size: bytes.length }));
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ version: VERSION, files, credits: CREDITS }));
  return dir;
}

function builtClient(): string {
  const dist = tempDir();
  fs.writeFileSync(path.join(dist, 'index.html'), '<p>office</p>');
  return dist;
}

interface Answer {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}
/** A plain request: the address goes out exactly as written and nothing is unpacked, unlike with fetch. */
function ask(port: number, address: string, headers: http.OutgoingHttpHeaders = {}, method = 'GET'): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = http.request({ port, host: 'localhost', path: address, method, headers, agent: false }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (d: Buffer) => parts.push(d));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(parts) }));
    });
    req.on('error', reject);
    req.end();
  });
}

afterAll(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

describe('the Quake files, installed', () => {
  let s: RunningServer;
  let dir: string;
  const get = (address: string, headers?: http.OutgoingHttpHeaders, method?: string) => ask(s.port, address, headers, method);
  beforeAll(async () => {
    dir = install();
    s = await startTestServer({ distDir: builtClient(), quakeDir: dir, frameAncestors: ['https://portal.example'] });
  });
  afterAll(async () => {
    await s.close();
  });

  it('index.json lists the version, the files and the credits, with the office\'s own headers', async () => {
    const r = await get('/quake/index.json');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('application/json');
    expect(r.headers['cache-control']).toBe('no-cache');
    expect(r.headers['content-security-policy']).toBe(OFFICE);
    const json: unknown = JSON.parse(r.body.toString());
    expect(json).toEqual({ installed: true, version: VERSION, files: FILES.map((f) => ({ name: f.name, size: f.bytes.length })), credits: CREDITS });
    expect(readQuakeIndex(json)).toEqual(json);
  });

  it('play.html: our page with play.js inline, named in its policy by hash, always checked for a new version, in a sandbox', async () => {
    const page = await get('/quake/play.html');
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(page.headers['cache-control']).toBe('no-cache');
    expect(page.headers['x-content-type-options']).toBe('nosniff');
    expect(page.headers['content-length']).toBe(String(page.body.length));
    const html = page.body.toString();
    expect(html).not.toMatch(/<style|style=| src=|<link/); // nothing is asked for after the page itself
    const js = fs.readFileSync(path.resolve(import.meta.dirname, '../../server/quake-frame/play.js'), 'utf8').replace(/\r\n?/g, '\n'); // as the page holds it, also on a Windows checkout
    const inline = /<script>([\s\S]*)<\/script>/.exec(html)?.[1];
    expect(inline).toBe(js); // play.js's text, nothing added
    expect(html.match(/<script/g)).toHaveLength(1);
    const hash = crypto.createHash('sha256').update(inline ?? '', 'utf8').digest('base64'); // from the served body
    expect(page.headers['content-security-policy']).toBe(playPolicy(hash));
  });

  it('play.js has no address of its own any more', async () => {
    const script = await get('/quake/play.js');
    expect(script.status).toBe(404);
    expect(script.headers['content-security-policy']).toBe(FILE_POLICY);
  });

  for (const f of FILES) {
    it(`${f.name}: its type, cached for good, as it is and packed`, async () => {
      const plain = await get(`/quake/${VERSION}/${f.name}`);
      expect(plain.status).toBe(200);
      expect(plain.headers['content-type']).toBe(f.type);
      expect(plain.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      expect(plain.headers.vary).toBe('accept-encoding');
      expect(plain.headers['content-encoding']).toBeUndefined();
      expect(plain.headers['content-length']).toBe(String(f.bytes.length));
      expect(plain.headers['content-security-policy']).toBe(FILE_POLICY);
      expect(plain.body.equals(f.bytes)).toBe(true);

      const packed = await get(`/quake/${VERSION}/${f.name}`, { 'accept-encoding': 'gzip, deflate, br' });
      expect(packed.headers['content-type']).toBe(f.type);
      expect(packed.headers.vary).toBe('accept-encoding');
      expect(packed.headers['content-encoding']).toBe(f.gz ? 'gzip' : undefined);
      expect(packed.headers['content-length']).toBe(String(packed.body.length));
      expect((f.gz ? gunzipSync(packed.body) : packed.body).equals(f.bytes)).toBe(true);
    });
  }

  it('gzip;q=0 gets the file as it is', async () => {
    const r = await get(`/quake/${VERSION}/pak0.pak`, { 'accept-encoding': 'gzip;q=0, *' });
    expect(r.headers['content-encoding']).toBeUndefined();
    expect(r.body.equals(PAK)).toBe(true);
  });

  it('HEAD gives the headers of GET and no body', async () => {
    for (const address of ['/quake/index.json', '/quake/play.html', `/quake/${VERSION}/pak0.pak`]) {
      const full = await get(address);
      const head = await get(address, {}, 'HEAD');
      expect(head.status, address).toBe(200);
      expect(head.body.length, address).toBe(0);
      expect(head.headers['content-length'], address).toBe(String(full.body.length));
      expect(head.headers['content-type'], address).toBe(full.headers['content-type']);
    }
  });

  it('anything but GET and HEAD is refused', async () => {
    for (const address of ['/quake/index.json', `/quake/${VERSION}/pak0.pak`, '/quake/']) {
      for (const method of ['POST', 'PUT', 'DELETE']) {
        const r = await get(address, {}, method);
        expect(r.status, `${method} ${address}`).toBe(405);
        expect(r.headers.allow).toBe('GET, HEAD');
      }
    }
  });

  it.each([
    '/quake', '/quake/', '/quake/nope', '/quake/manifest.json', '/quake/pak0.pak', '/quake/ffffffffffff/pak0.pak',
    `/quake/${VERSION}`, `/quake/${VERSION}/`, `/quake/${VERSION}/nope.pak`, `/quake/${VERSION}/manifest.json`,
    `/quake/${VERSION}/pak0.pak.gz`, `/quake/${VERSION}/PAK0.PAK`, `/quake/${VERSION}/pak0.pak/`, `/quake/${VERSION}//pak0.pak`,
    `/quake/${VERSION}/../manifest.json`, `/quake/${VERSION}/%2e%2e%2fmanifest.json`, `/quake/${VERSION}/..%5cmanifest.json`,
    `/quake/${VERSION}/%252e%252e%252fmanifest.json`, '/quake/%2e%2e%2fpackage.json', '/quake/..%5cpackage.json',
    '/quake//etc/passwd', '/quake/%2fetc%2fpasswd', `/quake/${VERSION}/%2fetc%2fpasswd`, `/quake/${VERSION}/pak0.pak%00`,
    '/quake/__proto__', '/quake/constructor',
  ])('%s is not found, and is never the office page', async (address) => {
    const r = await get(address);
    expect(r.status).toBe(404);
    expect(r.body.length).toBe(0);
    expect(r.headers['content-security-policy']).toBe(FILE_POLICY);
  });

  it('other addresses are as before: the page, a path that only starts alike, the sprites', async () => {
    for (const address of ['/', '/quakeX', '/quake.html']) {
      const r = await get(address);
      expect(r.status, address).toBe(200);
      expect(r.body.toString(), address).toBe('<p>office</p>');
      expect(r.headers['content-security-policy'], address).toBe(OFFICE);
      expect(r.headers['cache-control'], address).toBe('no-cache');
    }
    const sprites = await get('/sprites/index.json');
    expect(sprites.status).toBe(200);
    expect(sprites.headers['content-security-policy']).toBe(OFFICE);
  });

  it('a file that is gone or got shorter breaks off that one answer; the office goes on', async () => {
    const file = path.join(dir, 'pak0.pak');
    fs.writeFileSync(file, PAK.subarray(0, 100));
    await expect(get(`/quake/${VERSION}/pak0.pak`)).rejects.toThrow();
    fs.rmSync(file);
    await expect(get(`/quake/${VERSION}/pak0.pak`)).rejects.toThrow();
    fs.writeFileSync(file, PAK);
    expect((await get(`/quake/${VERSION}/pak0.pak`)).body.equals(PAK)).toBe(true);
  });
});

describe('the Quake files, not installed', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['no folder set', () => undefined],
    ['a folder that does not exist', () => path.join(tempDir(), 'none')],
    ['an empty folder', () => tempDir()],
  ])('%s: index.json says so, the rest is not found, nothing is logged', async (_what, dir) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = await startTestServer({ distDir: builtClient(), quakeDir: dir() });
    try {
      const r = await ask(s.port, '/quake/index.json');
      expect(r.status).toBe(200);
      expect(JSON.parse(r.body.toString())).toEqual({ installed: false });
      for (const address of ['/quake/play.html', '/quake/play.js', `/quake/${VERSION}/pak0.pak`, '/quake/']) {
        expect((await ask(s.port, address)).status, address).toBe(404);
      }
      expect(warn).not.toHaveBeenCalled();
    } finally {
      await s.close();
    }
  });

  it.each<[string, (dir: string) => void, RegExp]>([
    ['a file of the wrong size', (d) => fs.appendFileSync(path.join(d, 'pak0.pak'), 'x'), /pak0\.pak has 10001 bytes, not 10000/],
    ['a missing file', (d) => fs.rmSync(path.join(d, 'ftewebgl.wasm')), /ftewebgl\.wasm is missing/],
    ['a missing packed copy', (d) => fs.rmSync(path.join(d, 'pak0.pak.gz')), /pak0\.pak\.gz is missing/],
    ['a folder where a file should be', (d) => { fs.rmSync(path.join(d, 'licence.txt')); fs.mkdirSync(path.join(d, 'licence.txt')); }, /licence\.txt .*is not a file/],
    ['no manifest', (d) => fs.rmSync(path.join(d, 'manifest.json')), /manifest\.json is missing/],
    ['a manifest that is not JSON', (d) => fs.writeFileSync(path.join(d, 'manifest.json'), '{\n'), /JSON/],
    ['a manifest with a bad version', (d) => fs.writeFileSync(path.join(d, 'manifest.json'), '{"version":"x"}'), /bad-version/],
  ])('%s: not installed, with one plain log line', (_what, damage, why) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const dir = install();
    damage(dir);
    expect(loadQuake(dir)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0][0]);
    expect(line).toMatch(/^Quake is not available: /);
    expect(line).toMatch(why);
    expect(line).not.toContain('\n');
  });

  it('a damaged install is served as not installed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const dir = install();
    fs.appendFileSync(path.join(dir, 'pak0.pak'), 'x');
    const s = await startTestServer({ distDir: builtClient(), quakeDir: dir });
    try {
      expect(JSON.parse((await ask(s.port, '/quake/index.json')).body.toString())).toEqual({ installed: false });
      expect((await ask(s.port, `/quake/${VERSION}/ftewebgl.js`)).status).toBe(404);
    } finally {
      await s.close();
    }
  });
});
