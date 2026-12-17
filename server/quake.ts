/**
 * Serves the Quake files `npm run quake:setup` fetched, and the page that runs them (server/quake-frame/). Optional: with
 * no such folder only /quake/index.json answers, saying so. A file is looked up by the exact names in the folder's
 * manifest, so no path is ever built from an address. The game's page and files are locked away from the office by their
 * Content-Security-Policy, also when one is opened straight in a tab.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { QUAKE_MANIFEST_FILE, readManifest, type QuakeIndex, type QuakeManifest } from '../shared/quake';
import { contentPolicy } from './safety-headers';

/** The game's own page and script, kept in the repository beside this file. */
const FRAME_DIR = path.join(import.meta.dirname, 'quake-frame');

interface StoredFile {
  path: string;
  size: number;
}

export interface QuakeInstall {
  manifest: QuakeManifest;
  /** By the part of the address after /quake/: `<version>/<name>`. */
  files: Map<string, { type: string; plain: StoredFile; gzip?: StoredFile }>;
  /** The game's own page, with its script inline, and the hash its policy names. */
  play: PlayPage;
}

export interface PlayPage {
  page: Buffer;
  /** sha256 of exactly the script's text, in base64, as a policy names it. */
  hash: string;
}

/** The marker in play.html that is replaced by play.js's text. */
const SCRIPT_MARKER = '<script src="play.js"></script>';

/**
 * play.html with play.js put inline in its one script. A page that asks for nothing after itself is the only kind that loads inside the
 * portal's frame, where requests from a frame without an origin carry no login cookie. Throws (a plain reason) when the script holds
 * text that would end the script element early or a NUL character, or the page lacks its marker.
 */
export function buildPlayPage(html: string, rawJs: string): PlayPage {
  // A browser reads a script with plain line breaks, so the text is hashed the way it is read (a Windows checkout may have \r\n).
  const js = rawJs.replace(/\r\n?/g, '\n');
  if (js.includes('\0')) throw new Error('play.js holds a NUL character');
  if (/<\/script/i.test(js) || js.includes('<!--')) throw new Error('play.js holds text that would end its script element early');
  if (html.split(SCRIPT_MARKER).length !== 2) throw new Error('play.html does not have exactly one place for play.js');
  const page = html.replace(SCRIPT_MARKER, () => `<script>${js}</script>`); // a function: `$` in the script is not a pattern
  return { page: Buffer.from(page), hash: crypto.createHash('sha256').update(js, 'utf8').digest('base64') };
}

/** The size of a regular file; anything else (missing, a folder, a link) throws with a plain reason. */
function fileSize(file: string): number {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new Error(`${path.basename(file)} is missing or is not a file`);
  return stat.size;
}

/**
 * Reads and checks the Quake folder. Null when there is none, or an empty one (an image built without Quake); also null,
 * with one log line, when something in it is wrong. Never throws: the office runs without the game.
 */
export function loadQuake(dir: string): QuakeInstall | null {
  try {
    if (!fs.existsSync(dir) || fs.readdirSync(dir).length === 0) return null;
    fileSize(path.join(dir, QUAKE_MANIFEST_FILE));
    const read = readManifest(JSON.parse(fs.readFileSync(path.join(dir, QUAKE_MANIFEST_FILE), 'utf8')));
    if (!read.ok) throw new Error(`${QUAKE_MANIFEST_FILE} is not valid: ${read.errors.join(', ')}`);
    const { manifest } = read;
    const files: QuakeInstall['files'] = new Map();
    for (const f of manifest.files) {
      const file = path.join(dir, f.name);
      const size = fileSize(file);
      if (size !== f.size) throw new Error(`${f.name} has ${size} bytes, not ${f.size}`);
      const gzip = f.gz ? { path: `${file}.gz`, size: fileSize(`${file}.gz`) } : undefined;
      if (gzip?.size === 0) throw new Error(`${f.name}.gz is empty`);
      files.set(`${manifest.version}/${f.name}`, { type: f.type, plain: { path: file, size }, gzip });
    }
    const play = buildPlayPage(fs.readFileSync(path.join(FRAME_DIR, 'play.html'), 'utf8'), fs.readFileSync(path.join(FRAME_DIR, 'play.js'), 'utf8'));
    return { manifest, files, play };
  } catch (err) {
    const why = (err as Error).message.replace(/\s+/g, ' ');
    console.warn(`Quake is not available: ${why} (folder ${dir}; run \`npm run quake:setup\` again)`);
    return null;
  }
}

/** Whether an Accept-Encoding header takes gzip: named, or by `*`, and not with a weight of 0. */
export function acceptsGzip(header: string | string[] | undefined): boolean {
  const weights = new Map<string, number>();
  for (const part of String(header ?? '').toLowerCase().split(',')) {
    const [name, ...params] = part.split(';').map((s) => s.trim());
    const q = params.find((p) => /^q\s*=/.test(p));
    weights.set(name, q === undefined ? 1 : Number(q.slice(q.indexOf('=') + 1)));
  }
  return (weights.get('gzip') ?? weights.get('*') ?? 0) > 0;
}

/**
 * What the game's own page may do: run its one inline script (named by its hash), the engine the office hands it as a blob, the engine's
 * WebAssembly, pictures and sound it makes itself; no network and nothing fetched from our server.
 */
const playPolicyParts = (hash: string) => [
  "default-src 'none'",
  `script-src 'sha256-${hash}' blob: 'wasm-unsafe-eval'`,
  "connect-src 'none'",
  'img-src blob: data:',
  'media-src blob:',
  "form-action 'none'",
  'sandbox allow-scripts allow-pointer-lock',
];
/** Every other answer: nothing at all, should someone open a file as a page. */
const FILE_POLICY = ['sandbox', "default-src 'none'"];

/** Answers every address from /quake on; `urlPath` is the decoded path. Nothing here falls through to the office page. */
export function quakeRoute(install: QuakeInstall | null, frameAncestors: readonly string[]) {
  const playPolicy = install ? contentPolicy(frameAncestors, playPolicyParts(install.play.hash)) : '';
  const filePolicy = contentPolicy(frameAncestors, FILE_POLICY);
  const index: QuakeIndex = install
    ? {
        installed: true,
        version: install.manifest.version,
        files: install.manifest.files.map(({ name, size }) => ({ name, size })),
        credits: install.manifest.credits,
      }
    : { installed: false };

  return (urlPath: string, req: http.IncomingMessage, res: http.ServerResponse): void => {
    const name = urlPath.slice('/quake/'.length);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Content-Security-Policy', filePolicy);
      res.writeHead(405, { allow: 'GET, HEAD' }).end();
      return;
    }
    const send = (type: string, body: Buffer) => {
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache', 'content-length': body.length });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    if (name === 'index.json') return send('application/json', Buffer.from(JSON.stringify(index)));

    res.setHeader('Content-Security-Policy', name === 'play.html' && install ? playPolicy : filePolicy);
    if (install && name === 'play.html') return send('text/html; charset=utf-8', install.play.page);

    const file = install?.files.get(name);
    if (!file) {
      res.writeHead(404).end();
      return;
    }
    const gzip = file.gzip && acceptsGzip(req.headers['accept-encoding']) ? file.gzip : undefined;
    const stored = gzip ?? file.plain;
    res.writeHead(200, {
      'content-type': file.type,
      'cache-control': 'public, max-age=31536000, immutable',
      vary: 'accept-encoding',
      'content-length': stored.size,
      ...(gzip ? { 'content-encoding': 'gzip' } : {}),
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    // Never more bytes than announced, and a shorter file breaks off the answer: the folder may be replaced while we run.
    const stream = fs.createReadStream(stored.path, { end: stored.size - 1 });
    stream.on('end', () => {
      if (stream.bytesRead !== stored.size) res.destroy();
    });
    // A file that cannot be read ends this one answer, not the server; a browser that leaves closes the file.
    pipeline(stream, res, () => {});
  };
}
