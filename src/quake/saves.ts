// The player's saved games and game settings. They live in this browser's database (IndexedDB `shyft-quake`), never in the office's
// small localStorage, and can be downloaded as one file and loaded back. The rules for what is kept are in shared/quake.ts (checkSave,
// fitsSaves); this file only applies them, in one place, to a save from the game, a file someone loads and the database.
import { QUAKE_SETTINGS_FILE, checkSave, fitsSaves, type SaveCheck } from '../../shared/quake';

const FORMAT = 'shyft-quake-saves';
const FILE_VERSION = 1;
/** The biggest saves file we read, in bytes (the limits in shared/quake.ts allow 32 MB of text; the rest is the file's own shape). */
export const MAX_LOAD_FILE_BYTES = 40_000_000;

/** What the strip says when the browser's database cannot be used. */
export const SAVES_MEMORY_ONLY_LINE = 'Your saves last only until you close the game. Use Download saves to keep them.';

/** The name of the downloaded file, from the local date: `quake-saves-2026-12-05.json`. */
export function saveFileName(day: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `quake-saves-${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}.json`;
}

/** The text of the saves file. */
export function packSaves(saves: Readonly<Record<string, string>>): string {
  return JSON.stringify({ format: FORMAT, version: FILE_VERSION, saves });
}

export type Unpacked = { ok: true; saves: Record<string, string> } | { ok: false; reason: string };

/** Reads a saves file's text. Every save goes through checkSave; a file that is wrong in any way gives one plain reason and nothing. */
export function unpackSaves(text: string): Unpacked {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'This file is not a Quake saves file. Pick the file made by Download saves.' };
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return { ok: false, reason: 'This file is not a Quake saves file. Pick the file made by Download saves.' };
  const f = json as Record<string, unknown>; // a plain object by the check above; each field is tested before use
  if (f.format !== FORMAT) return { ok: false, reason: 'This file is not a Quake saves file. Pick the file made by Download saves.' };
  if (f.version !== FILE_VERSION) return { ok: false, reason: 'This saves file is from a different version of the office and cannot be read.' };
  const list = f.saves;
  if (typeof list !== 'object' || list === null || Array.isArray(list)) return { ok: false, reason: 'This saves file is damaged: it has no saves in it.' };
  const saves: Record<string, string> = {};
  for (const [name, body] of Object.entries(list)) {
    const c = checkSave(name, body);
    if (!c.ok) return { ok: false, reason: `This saves file cannot be loaded: "${name.slice(0, 40)}" is not kept. ${c.reason}` };
    saves[name] = body as string; // checkSave said it is a string
  }
  if (Object.keys(saves).length === 0) return { ok: false, reason: 'This saves file has no saves in it.' };
  return { ok: true, saves };
}

/** Whether a name is a game setting (`.cfg`) rather than a saved game. */
export const isSettingName = (name: string): boolean => name === QUAKE_SETTINGS_FILE;

/** The line on the strip for a save that was not kept. */
export function notKeptLine(name: string, reason: string): string {
  return isSettingName(name) ? `Your game settings could not be kept: ${reason}` : `This save could not be kept: ${reason}`;
}

/** The question before a load. */
export function loadQuestion(count: number): string {
  return `Load ${count} ${count === 1 ? 'save' : 'saves'}? Saves with the same name are replaced and the game starts again.`;
}

/** The lines that outlive the layer: a save or setting that was not kept, even one whose name was refused. A failed load means nothing once the layer is shut; the storage line is made again. */
export function keptLines(lines: ReadonlyMap<string, string>): Map<string, string> {
  return new Map([...lines].filter(([key]) => key !== 'load' && key !== 'storage')); // every other line is keyed by a save's name, also a refused one
}

/** The Download saves button: off with a tip when there is nothing to download. */
export function downloadState(count: number): { disabled: boolean; title: string } {
  return count > 0 ? { disabled: false, title: 'Save every saved game and setting to a file' } : { disabled: true, title: 'Nothing to download yet: save a game first.' };
}

/**
 * Whether a file's saves can all be kept beside the ones already there (a name that exists is replaced). All or nothing: the first
 * thing that does not fit refuses the whole load.
 */
export function planLoad(existing: Readonly<Record<string, string>>, incoming: Readonly<Record<string, string>>): SaveCheck {
  const merged = { ...existing, ...incoming };
  const kept: { name: string; size: number }[] = [];
  for (const [name, text] of Object.entries(merged)) {
    const fit = fitsSaves(kept, name, text.length);
    if (!fit.ok) return { ok: false, reason: `Nothing was loaded. ${fit.reason}` };
    kept.push({ name, size: text.length });
  }
  return { ok: true };
}

/** The most lines about saves the strip shows at once; the newest stay. */
export const MAX_SAVE_LINES = 6;

/** The saves lines on the strip after one outcome: a refusal adds (or replaces) its line, a good save of that name removes it. */
export function nextLines(lines: ReadonlyMap<string, string>, name: string, outcome: { ok: true } | { ok: false; line: string }): Map<string, string> {
  const key = name.slice(0, 100); // the name is the game's own text, of any length
  const next = new Map(lines);
  next.delete(key); // a line shown again counts as the newest
  if (!outcome.ok) next.set(key, outcome.line);
  const about = [...next.keys()].filter((k) => k !== 'load' && k !== 'storage');
  for (const old of about.slice(0, -MAX_SAVE_LINES)) next.delete(old);
  return next;
}

/** Where saves are kept for good. A fake one stands in for the database in tests. */
export interface SaveStore {
  /** Everything kept. */
  readAll(): Promise<Record<string, string>>;
  /** Writes these together or not at all. */
  putMany(entries: readonly { name: string; text: string }[]): Promise<void>;
  /** Removes these entries (a name that is not there is fine). */
  removeMany(names: readonly string[]): Promise<void>;
}

export type SaveOutcome = { ok: true } | { ok: false; line: string };
export type LoadOutcome = { ok: true } | { ok: false; reason: string };

/**
 * All the saves: a copy in memory (what the game is started with and what Download gives) and the store behind it. Every change goes
 * through one queue, so two saves in a row never write out of order, and a restart waits for `settled()`. Without a usable store the game
 * still plays; the saves last until the game is closed.
 */
export class SaveKeeper {
  private mem: Record<string, string> = {};
  private tail: Promise<unknown> = Promise.resolve();
  /** True when there is no usable store: the saves last only this session. */
  memoryOnly: boolean;

  constructor(private store: SaveStore | null) {
    this.memoryOnly = store === null;
  }

  /** Reads what is kept. A store that cannot be read is given up on (memory only), never a reason to stop the game. */
  async load(): Promise<void> {
    if (!this.store) return;
    try {
      const all = await this.store.readAll();
      this.mem = {};
      for (const [name, text] of Object.entries(all)) if (checkSave(name, text).ok) this.mem[name] = text; // a damaged record is left out, not loaded
    } catch {
      this.store = null;
      this.memoryOnly = true;
    }
  }

  /** A copy of everything kept. */
  all(): Record<string, string> {
    return { ...this.mem };
  }

  count(): number {
    return Object.keys(this.mem).length;
  }

  /** Resolves when every change asked for so far has been written (or has failed). */
  settled(): Promise<void> {
    return this.tail.then(() => undefined);
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.tail.then(job);
    this.tail = run.catch(() => undefined); // one failed write never blocks the next
    return run;
  }

  /** Keeps one save from the game. A refusal or a failed write comes back as the line to show; nothing is lost without one. */
  offer(name: string, text: string): Promise<SaveOutcome> {
    return this.enqueue(async (): Promise<SaveOutcome> => {
      const fail = (reason: string): SaveOutcome => ({ ok: false, line: notKeptLine(name, reason) });
      const c = checkSave(name, text);
      if (!c.ok) return fail(c.reason);
      const fit = fitsSaves(Object.entries(this.mem).map(([n, t]) => ({ name: n, size: t.length })), name, text.length);
      if (!fit.ok) return fail(fit.reason);
      this.mem[name] = text; // this session has it either way, so Download gives it
      if (!this.store) return { ok: true };
      try {
        await this.store.putMany([{ name, text }]);
      } catch {
        return fail('Your browser would not store it. It stays until you close the game: use Download saves to keep it.');
      }
      return { ok: true };
    });
  }

  has(name: string): boolean {
    return Object.hasOwn(this.mem, name);
  }

  /** Removes one entry, from memory and from the store; the others stay. Not done when the store would not do it. */
  remove(name: string): Promise<{ ok: boolean }> {
    return this.enqueue(async () => {
      if (this.store) {
        try {
          await this.store.removeMany([name]);
        } catch {
          return { ok: false };
        }
      }
      delete this.mem[name];
      return { ok: true };
    });
  }

  /** Keeps all of a loaded file's saves, or none (planLoad, then one write). */
  replace(incoming: Readonly<Record<string, string>>): Promise<LoadOutcome> {
    return this.enqueue(async (): Promise<LoadOutcome> => {
      const plan = planLoad(this.mem, incoming);
      if (!plan.ok) return plan;
      if (this.store) {
        try {
          await this.store.putMany(Object.entries(incoming).map(([name, text]) => ({ name, text })));
        } catch {
          return { ok: false, reason: 'Nothing was loaded. Your browser would not store the saves.' };
        }
      }
      Object.assign(this.mem, incoming);
      return { ok: true };
    });
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The browser's database

const DB_NAME = 'shyft-quake';
const STORE = 'saves';

interface SaveRecord {
  name: string;
  text: string;
  at: number;
}

const wrap = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

/** How long the database has to answer before the game goes on without it (a browser that never answers must not hold the game back). */
const OPEN_LIMIT_MS = 5000;

/** Opens the database; null when the browser has none, it will not open (private mode, blocked, broken) or it does not answer in time. */
export async function openSaveStore(factory: IDBFactory | undefined = typeof indexedDB === 'undefined' ? undefined : indexedDB, limitMs = OPEN_LIMIT_MS): Promise<SaveStore | null> {
  if (!factory) return null;
  let opened: Promise<IDBDatabase>;
  try {
    const req = factory.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'name' });
    opened = wrap(req);
  } catch {
    return null;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let gaveUp = false;
  const wait = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      gaveUp = true;
      resolve(null);
    }, limitMs);
  });
  const db = await Promise.race([opened.catch(() => null), wait]);
  clearTimeout(timer);
  if (!db) {
    // One that opens after we gave up is closed, so it never blocks a later open or holds the page.
    void opened.then((late) => gaveUp && late.close(), () => undefined);
    return null;
  }
  return {
    async readAll() {
      const rows = (await wrap(db.transaction(STORE, 'readonly').objectStore(STORE).getAll())) as SaveRecord[]; // our own store: each row was written below
      const out: Record<string, string> = {};
      for (const r of rows) if (typeof r?.name === 'string' && typeof r.text === 'string') out[r.name] = r.text;
      return out;
    },
    putMany(entries) {
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        const store = tx.objectStore(STORE);
        const at = Date.now();
        for (const e of entries) store.put({ name: e.name, text: e.text, at } satisfies SaveRecord);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('aborted'));
      });
    },
    removeMany(names) {
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        for (const name of names) tx.objectStore(STORE).delete(name);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('aborted'));
      });
    },
  };
}
