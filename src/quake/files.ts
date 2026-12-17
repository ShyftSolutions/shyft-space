// Asking the server whether Quake is installed, and getting its files. Our page fetches them (so the browser's cache keeps them and a
// progress bar can show), then hands the bytes to the game's frame; the frame itself cannot use the cache.
import { QUAKE_ENGINE_PATHS, readQuakeIndex, type QuakeIndex } from '../../shared/quake';
import { at } from '../base';

export type InstalledQuake = Extract<QuakeIndex, { installed: true }>;

/** The files the game needs, in the order they are fetched. */
export const ENGINE_FILE = 'ftewebgl.js';
export const WASM_FILE = 'ftewebgl.wasm';
export const PAK_FILES = Object.keys(QUAKE_ENGINE_PATHS) as (keyof typeof QUAKE_ENGINE_PATHS)[]; // the object's own keys, typed as they are

/** The part of fetch's answer that is used (a real Response fits; so does a plain object in a test). */
interface Reply {
  ok: boolean;
  status: number;
  body: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }> } } | null;
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
}
type Fetch = (input: string, init?: { signal?: AbortSignal }) => Promise<Reply>;

/** Asks /quake/index.json. Null when there is no good answer (a server without Quake, a network failure, junk): no section, no noise. */
export async function fetchIndex(fetcher: Fetch = (u, i) => fetch(at(u), i)): Promise<QuakeIndex | null> {
  try {
    const res = await fetcher('/quake/index.json');
    if (!res.ok) return null;
    return readQuakeIndex(await res.json());
  } catch {
    return null;
  }
}

/** The index when Quake is installed, otherwise null. */
export async function fetchInstalled(fetcher: Fetch = (u, i) => fetch(at(u), i)): Promise<InstalledQuake | null> {
  const index = await fetchIndex(fetcher);
  return index?.installed ? index : null;
}

/** What `refresh()` found: a current index, Quake gone from the server, or no answer (the old index stays). */
export type Refreshed = 'installed' | 'gone' | 'no-answer';

/** Whether Quake is installed here: asked when the Arena panel opens, and kept once it is. */
export class QuakeAvailability {
  index: InstalledQuake | null = null;
  private asking = false;

  constructor(private onChange: () => void, private fetcher: Fetch = (u, i) => fetch(at(u), i)) {}

  get installed(): boolean {
    return this.index !== null;
  }

  async ask(): Promise<void> {
    if (this.index || this.asking) return;
    this.asking = true;
    try {
      this.index = await fetchInstalled(this.fetcher);
    } finally {
      this.asking = false;
    }
    if (this.index) this.onChange();
  }

  /**
   * Asks again (the server may have been updated, so the kept version's files are gone). A new installed index replaces the old one;
   * "not installed" drops it; no answer keeps it.
   */
  async refresh(): Promise<Refreshed> {
    const index = await fetchIndex(this.fetcher);
    if (!index) return 'no-answer';
    this.index = index.installed ? index : null;
    this.onChange();
    return index.installed ? 'installed' : 'gone';
  }
}

/** "Getting the game: 12 of 54 MB. Only the first time." */
export function progressText(done: number, total: number): string {
  const mb = (n: number) => Math.round(n / 1_000_000);
  return `Getting the game: ${mb(Math.min(done, total))} of ${mb(total)} MB. Only the first time.`;
}

export interface GameFiles {
  wasm: ArrayBuffer;
  /** The engine's script: run by the frame from a blob. */
  engine: ArrayBuffer;
  /** The game data, keyed by the path the engine looks for (QUAKE_ENGINE_PATHS). */
  files: Record<string, ArrayBuffer>;
}

/** What was missing or wrong, in plain words. */
export class GameFilesError extends Error {}

/** Which files to fetch, with the sizes the index gives; throws when the index lacks one. */
export function wantedFiles(index: InstalledQuake): { name: string; size: number }[] {
  return [ENGINE_FILE, WASM_FILE, ...PAK_FILES].map((name) => {
    const f = index.files.find((x) => x.name === name);
    if (!f) throw new GameFilesError(`The game file ${name} is missing on this server.`);
    return f;
  });
}

/** Fetches one file, counting the bytes as they arrive (decoded, so they match the sizes in the index). */
async function fetchFile(fetcher: Fetch, url: string, size: number, signal: AbortSignal, add: (n: number) => void): Promise<ArrayBuffer> {
  const res = await fetcher(url, { signal });
  if (!res.ok) throw new GameFilesError(`The game file could not be downloaded (${res.status}).`);
  const out = new Uint8Array(size);
  let at = 0;
  const take = (chunk: Uint8Array) => {
    if (at + chunk.length > size) throw new GameFilesError('A game file is bigger than it should be.');
    out.set(chunk, at);
    at += chunk.length;
    add(chunk.length);
  };
  if (res.body) {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      take(value);
    }
  } else {
    take(new Uint8Array(await res.arrayBuffer()));
  }
  if (at !== size) throw new GameFilesError('A game file is smaller than it should be.');
  return out.buffer;
}

/** The part of the browser's Cache Storage that is used (the real one fits; a test passes a made-up one). */
export interface GameCache {
  open(name: string): Promise<{
    match(url: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | undefined>;
    put(url: string, response: Response): Promise<void>;
    delete(url: string): Promise<boolean>;
  }>;
  keys(): Promise<string[]>;
  delete(name: string): Promise<boolean>;
}

/** Cache Storage when the page has it (not on a plain http address), else null. */
const pageCache = (): GameCache | null => (typeof caches === 'undefined' ? null : caches);

/** The name of the cache that holds one version's files; older versions' caches are removed once a newer one is complete. */
const CACHE_PREFIX = 'shyft-quake-';

/** Removes this version's kept files: after a game that would not run, so a damaged copy cannot stay. Never throws. */
export async function forgetVersion(version: string, storage: GameCache | null = pageCache()): Promise<void> {
  try {
    await storage?.delete(CACHE_PREFIX + version);
  } catch {
    /* it stays; the next download puts a whole one over it only if the size is wrong, so this is best effort */
  }
}

/**
 * What the progress bar's words should say, or null to leave them as they are. The browser's own cache does not keep a file as big as
 * the game data, so the files are kept in Cache Storage: when nothing had to be downloaded the words are "ready", not "only the first time".
 */
export function progressLine(done: number, total: number, downloaded: number): string | null {
  if (downloaded > 0) return progressText(done, total);
  return done > 0 ? 'Getting the game ready\u2026' : null;
}

/**
 * Downloads the engine and the game data, one after the other, or takes a file from Cache Storage when this version's copy is there.
 * `onProgress(done, total, downloaded)` counts bytes over all of them; `downloaded` is what really came over the network.
 * Any trouble with the cache (none, full, refusing) is ignored: the files are just downloaded.
 */
export async function downloadGame(
  index: InstalledQuake,
  signal: AbortSignal,
  onProgress: (done: number, total: number, downloaded: number) => void,
  fetcher: Fetch = (u, i) => fetch(at(u), i),
  storage: GameCache | null = pageCache(),
): Promise<GameFiles> {
  const wanted = wantedFiles(index);
  const total = wanted.reduce((sum, f) => sum + f.size, 0);
  const name = CACHE_PREFIX + index.version;
  let done = 0;
  let downloaded = 0;
  const add = (n: number) => {
    done += n;
    downloaded += n;
    onProgress(done, total, downloaded);
  };
  onProgress(0, total, 0);
  let cache: Awaited<ReturnType<GameCache['open']>> | null = null;
  try {
    cache = (await storage?.open(name)) ?? null;
  } catch {
    cache = null;
  }
  const got: Record<string, ArrayBuffer> = {};
  for (const f of wanted) {
    const url = `/quake/${index.version}/${f.name}`;
    const kept = await fromCache(cache, url, f.size);
    if (kept) {
      got[f.name] = kept;
      done += f.size;
      onProgress(done, total, downloaded);
      continue;
    }
    got[f.name] = await fetchFile(fetcher, url, f.size, signal, add);
    try {
      await cache?.put(url, new Response(got[f.name])); // after the size check: only a whole file is kept
    } catch {
      /* a full disk or a refusing browser: the file was downloaded, that is enough */
    }
  }
  await dropOldCaches(storage, name);
  const files: Record<string, ArrayBuffer> = {};
  for (const file of PAK_FILES) files[QUAKE_ENGINE_PATHS[file]] = got[file]; // the engine's paths, not the manifest's names
  return { wasm: got[WASM_FILE], engine: got[ENGINE_FILE], files };
}

/** A file kept from an earlier visit, if it is whole; one of the wrong size is removed. */
async function fromCache(cache: Awaited<ReturnType<GameCache['open']>> | null, url: string, size: number): Promise<ArrayBuffer | null> {
  if (!cache) return null;
  try {
    const hit = await cache.match(url);
    if (!hit) return null;
    const bytes = await hit.arrayBuffer();
    if (bytes.byteLength === size) return bytes;
    await cache.delete(url);
  } catch {
    /* unreadable: download it again */
  }
  return null;
}

/** Once this version is complete, the caches of older versions go. */
async function dropOldCaches(storage: GameCache | null, keep: string): Promise<void> {
  try {
    for (const other of (await storage?.keys()) ?? []) if (other.startsWith(CACHE_PREFIX) && other !== keep) await storage?.delete(other);
  } catch {
    /* they will go next time */
  }
}
