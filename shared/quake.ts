/**
 * The Quake files' manifest: what `npm run quake:setup` writes last into the Quake folder and what the server reads to
 * serve them. One file names every other file, its size and type, whether a `.gz` twin sits next to it, and who made
 * what with a link to the exact source and the licence texts we ship. Also what the browser is told about them, and
 * which saved games the office keeps. Pure; no file access.
 */

/** The only content types a Quake file is served with. */
export const QUAKE_FILE_TYPES = ['text/javascript', 'application/wasm', 'application/octet-stream', 'text/plain; charset=utf-8'] as const;
export type QuakeFileType = (typeof QUAKE_FILE_TYPES)[number];

export interface QuakeFile {
  /** A flat file name inside the Quake folder; its gzip twin, when `gz` is true, is `<name>.gz`. */
  name: string;
  /** The size in bytes of the file itself (not of the twin). */
  size: number;
  type: QuakeFileType;
  gz: boolean;
}

export interface QuakeCredit {
  /** Who made it: "LibreQuake". */
  name: string;
  /** What it is in plain words: "the levels, models, textures and sounds". */
  what: string;
  /** An https link to the exact source we ship. */
  source: string;
  /** Licence texts shipped with it; `file` names one of the manifest's files. */
  licences: { label: string; file: string }[];
}

export interface QuakeManifest {
  /** 12 hex characters; changes whenever any file does. Used in the files' addresses so they can be cached for good. */
  version: string;
  files: QuakeFile[];
  credits: QuakeCredit[];
}

/** The manifest's own file name inside the Quake folder. */
export const QUAKE_MANIFEST_FILE = 'manifest.json';

/** A flat name: letters, digits, dot, dash, underscore; no leading dot, so never `.` or `..`. */
export const QUAKE_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}$/;
const VERSION = /^[0-9a-f]{12}$/;
const MAX_TEXT = 300;
const MAX_FILES = 64;
const MAX_CREDITS = 16;
const MAX_LICENCES = 16;

export type ManifestResult = { ok: true; manifest: QuakeManifest } | { ok: false; errors: string[] };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function text(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0 && v.length <= MAX_TEXT;
}

function httpsLink(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > 400) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && u.hostname !== '' && u.username === '' && u.password === '';
  } catch {
    return false;
  }
}

/** The credits, copied field by field; every problem goes to `errors`. `names` are the files a licence may point at. */
function readCredits(json: unknown, names: ReadonlySet<string>, errors: string[]): QuakeCredit[] {
  const credits: QuakeCredit[] = [];
  if (!Array.isArray(json) || json.length > MAX_CREDITS) errors.push('bad-credits');
  else {
    json.forEach((c: unknown, i) => {
      if (!isRecord(c)) return errors.push(`bad-credit-${i}`);
      const { name, what, source, licences } = c;
      if (!text(name) || !text(what)) return errors.push(`bad-credit-text-${i}`);
      if (!httpsLink(source)) return errors.push(`bad-credit-source-${i}`);
      if (!Array.isArray(licences) || licences.length > MAX_LICENCES) return errors.push(`bad-credit-licences-${i}`);
      const list: { label: string; file: string }[] = [];
      for (const l of licences as unknown[]) {
        if (!isRecord(l) || !text(l.label) || typeof l.file !== 'string' || !names.has(l.file)) return errors.push(`bad-licence-${i}`);
        list.push({ label: l.label, file: l.file });
      }
      credits.push({ name, what, source, licences: list });
    });
  }
  return credits;
}

/** Checks parsed manifest JSON. On success the copy holds only the known fields; otherwise every problem found, as short codes. */
export function readManifest(json: unknown): ManifestResult {
  const errors: string[] = [];
  if (!isRecord(json)) return { ok: false, errors: ['not-an-object'] };

  const version = json.version;
  if (typeof version !== 'string' || !VERSION.test(version)) errors.push('bad-version');

  const files: QuakeFile[] = [];
  const names = new Set<string>();
  if (!Array.isArray(json.files) || json.files.length === 0 || json.files.length > MAX_FILES) errors.push('bad-files');
  else {
    json.files.forEach((f: unknown, i) => {
      if (!isRecord(f)) return errors.push(`bad-file-${i}`);
      const { name, size, type, gz } = f;
      // A name ending in .gz would clash with a twin; the manifest's own name is never one of the files.
      const okName = typeof name === 'string' && QUAKE_NAME.test(name) && !name.endsWith('.gz') && name !== QUAKE_MANIFEST_FILE;
      if (!okName) return errors.push(`bad-file-name-${i}`);
      if (names.has(name)) return errors.push(`duplicate-file-${name}`);
      if (typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0) return errors.push(`bad-size-${name}`);
      if (typeof type !== 'string' || !(QUAKE_FILE_TYPES as readonly string[]).includes(type)) return errors.push(`bad-type-${name}`);
      if (typeof gz !== 'boolean') return errors.push(`bad-gz-${name}`);
      names.add(name);
      files.push({ name, size, type: type as QuakeFileType, gz });
    });
  }

  const credits = readCredits(json.credits, names, errors);
  if (errors.length) return { ok: false, errors };
  return { ok: true, manifest: { version: version as string, files, credits } };
}

/** What `/quake/index.json` answers: whether the game is there, and what the browser fetches and credits. */
export type QuakeIndex =
  | { installed: false }
  | { installed: true; version: string; files: { name: string; size: number }[]; credits: QuakeCredit[] };

/** Checks a parsed `/quake/index.json`; null when it is not one. The copy holds only the known fields. */
export function readQuakeIndex(json: unknown): QuakeIndex | null {
  if (!isRecord(json)) return null;
  if (json.installed === false) return { installed: false };
  if (json.installed !== true || typeof json.version !== 'string' || !VERSION.test(json.version)) return null;
  if (!Array.isArray(json.files) || json.files.length === 0 || json.files.length > MAX_FILES) return null;
  const files: { name: string; size: number }[] = [];
  const names = new Set<string>();
  for (const f of json.files as unknown[]) {
    if (!isRecord(f) || typeof f.name !== 'string' || !QUAKE_NAME.test(f.name) || names.has(f.name)) return null;
    if (typeof f.size !== 'number' || !Number.isSafeInteger(f.size) || f.size <= 0) return null;
    names.add(f.name);
    files.push({ name: f.name, size: f.size });
  }
  const errors: string[] = [];
  const credits = readCredits(json.credits, names, errors);
  return errors.length ? null : { installed: true, version: json.version, files, credits };
}

/**
 * The game data files the engine is given, and the path it looks for each under: the engine takes the keys of the files it is
 * handed as paths, and finds the game in the folder `id1`. The left side is the name in the manifest.
 */
export const QUAKE_ENGINE_PATHS = { 'pak0.pak': 'id1/pak0.pak', 'pak1.pak': 'id1/pak1.pak' } as const;

/** The game's one settings file. The engine runs it as commands when it starts, so no other command file is ever kept. */
export const QUAKE_SETTINGS_FILE = 'id1/fte.cfg';

/**
 * The names the engine saves under that the office keeps: saved games (`.sav`: the menu's, `save quick`, F6's, ones typed by name) in
 * the folder `fte`, and the settings file `id1/fte.cfg`. Nothing else, and no subfolders: a save typed as `x/y` is refused, and so is
 * any other `.cfg` (a command file such as `autoexec.cfg` or `default.cfg` would run when the game starts).
 */
export const QUAKE_SAVE_NAME = /^(fte\/[A-Za-z0-9_][A-Za-z0-9_ .-]{0,63}\.sav|id1\/fte\.cfg)$/;
/** The longest one save may be, in characters (the engine stores one byte per character). */
export const MAX_SAVE_CHARS = 2_000_000;
export const MAX_SAVES = 64;
/** The most all saves together may be, in characters. */
export const MAX_SAVES_CHARS = 32_000_000;

export type SaveCheck = { ok: true } | { ok: false; reason: string };

/** Whether this is a save the office keeps, wherever it comes from: the game, or a file someone loads. */
export function checkSave(name: unknown, text: unknown): SaveCheck {
  if (typeof name !== 'string' || !QUAKE_SAVE_NAME.test(name) || name.includes('..')) {
    return { ok: false, reason: 'The office does not keep files with this name. Use only letters, digits, spaces, dots, dashes and underscores.' };
  }
  if (typeof text !== 'string') return { ok: false, reason: 'This is not a saved game.' };
  if (text.length > MAX_SAVE_CHARS) return { ok: false, reason: 'It is too big: one save can be at most 2 MB.' };
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 255) return { ok: false, reason: 'It holds characters a saved game never has, so it is damaged or is not a saved game.' };
  }
  return { ok: true };
}

/**
 * Whether one more save fits beside the ones already kept. A save with a name that exists replaces that one. At the
 * limit the new one is refused; an older save is never removed to make room.
 */
export function fitsSaves(existing: readonly { name: string; size: number }[], name: string, size: number): SaveCheck {
  const others = existing.filter((s) => s.name !== name);
  if (others.length >= MAX_SAVES) {
    return { ok: false, reason: `You have ${others.length} saves, the most the office keeps. Save over one of them instead.` };
  }
  if (others.reduce((sum, s) => sum + s.size, size) > MAX_SAVES_CHARS) {
    return { ok: false, reason: 'Your saves together would be more than 32 MB, the most the office keeps. Save over a big one instead.' };
  }
  return { ok: true };
}
