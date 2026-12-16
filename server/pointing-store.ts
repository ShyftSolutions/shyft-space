// Pointing Room sessions on disk: one JSON file per session in data/pointing/, written beside the real file and renamed,
// so a crash never leaves half a file. Ended sessions are deleted 12 h after End; files this build cannot read are
// moved aside and deleted 12 h later; files written by a newer build are left untouched (that build tidies its own).
import fs from 'node:fs';
import path from 'node:path';
import { isSessionId, restored, TIMINGS, type PointingSession } from '../shared/pointing';
import { RETRY_MS } from './store';

const ASIDE_RE = /\.unreadable-(\d+)\.json$/;

export interface PointingStoreOptions {
  /** Many saves of one session in this long become one write. Default 500 ms. */
  debounceMs?: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const isObjList = (v: unknown): v is Record<string, unknown>[] => Array.isArray(v) && v.every(isObj);

/**
 * Enough of a session's shape to run it: anything else is moved aside rather than crash the engine later. Of what is in
 * the lists only what the rules cannot do without is asked for (a person's name, a task's id), so a session saved by an
 * earlier version, with fields missing that came later, is never turned away.
 */
function looksLikeSession(v: Record<string, unknown>, fileId: string): v is Record<string, unknown> & PointingSession {
  return (
    v.v === 1 &&
    isSessionId(v.id) &&
    v.id === fileId &&
    typeof v.roomId === 'string' &&
    typeof v.roomName === 'string' &&
    typeof v.host === 'string' &&
    typeof v.hostHome === 'string' &&
    isNum(v.createdAt) &&
    isNum(v.next) &&
    (v.startedAt === undefined || isNum(v.startedAt)) &&
    (v.endedAt === undefined || isNum(v.endedAt)) &&
    ['participants', 'tasks', 'columns', 'tags', 'comments'].every((k) => isObjList(v[k])) &&
    (v.participants as Record<string, unknown>[]).every((p) => typeof p.name === 'string') &&
    (v.tasks as Record<string, unknown>[]).every((t) => typeof t.id === 'string')
  );
}

/**
 * Guest member ids (`eph-<n>`) are counted from 1 again on every start, so a saved guest could match whoever is given the
 * same id next. On load every guest gets a member id no live connection can have: they stay in the session and its
 * report, but nobody is ever taken for them (a guest's identity does not survive a reconnect either).
 */
export function withGuestsLeft(s: PointingSession): PointingSession {
  if (!s.participants.some((p) => p.guest)) return s;
  return { ...s, participants: s.participants.map((p) => (p.guest ? { ...p, member: `guest-left:${p.pid}` } : p)) };
}

export class PointingStore {
  /** Files written since the start (for tests). */
  writes = 0;
  private pending = new Map<string, PointingSession>();
  private timers = new Map<string, NodeJS.Timeout>();
  private debounceMs: number;
  /** Set by close(): later saves are ignored. */
  private closed = false;

  private constructor(private dir: string, opts: PointingStoreOptions) {
    this.debounceMs = opts.debounceMs ?? 500;
  }

  /**
   * Reads every session in `dir` at `now`: newer versions skipped (one warning each, file untouched), unreadable files
   * moved aside, aside files and reports past 12 h deleted, live sessions restored (everyone away, empty-room clock
   * restarted). At most one live session per room is kept: an older started one is ended, an older unstarted one dropped.
   */
  static load(dir: string, now: number, opts: PointingStoreOptions = {}): { store: PointingStore; sessions: PointingSession[] } {
    const store = new PointingStore(dir, opts);
    fs.mkdirSync(dir, { recursive: true });
    const found: PointingSession[] = [];
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      if (ASIDE_RE.test(name)) {
        store.sweepFile(name, now);
        continue;
      }
      if (name.endsWith('.tmp')) {
        fs.rmSync(full, { force: true }); // a write that never finished; the real file is still whole
        continue;
      }
      if (!name.endsWith('.json')) continue;
      const fileId = name.slice(0, -'.json'.length);
      let parsed: unknown;
      try {
        parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
      } catch (err) {
        store.putAside(name, now, (err as Error).message);
        continue;
      }
      if (isObj(parsed) && isNum(parsed.v) && parsed.v > 1) {
        console.warn(`Pointing session ${name} was written by a newer version (v${parsed.v}); it is left as it is.`);
        continue;
      }
      if (!isObj(parsed) || !looksLikeSession(parsed, fileId)) {
        store.putAside(name, now, 'not a session this version can read');
        continue;
      }
      const s = withGuestsLeft(parsed as PointingSession);
      if (s.endedAt !== undefined && now >= s.endedAt + TIMINGS.RETENTION_MS) {
        fs.rmSync(full, { force: true });
        continue;
      }
      found.push(restored(s, now));
    }
    // One live session per room: the newest stays.
    const sessions: PointingSession[] = [];
    const liveByRoom = new Map<string, PointingSession[]>();
    for (const s of found) {
      if (s.endedAt !== undefined) sessions.push(s);
      else liveByRoom.set(s.roomId, [...(liveByRoom.get(s.roomId) ?? []), s]);
    }
    for (const list of liveByRoom.values()) {
      list.sort((a, b) => b.createdAt - a.createdAt);
      sessions.push(list[0]);
      for (const older of list.slice(1)) {
        if (older.startedAt === undefined) {
          store.remove(older.id);
          continue;
        }
        const ended = { ...older, endedAt: now };
        delete ended.emptySince;
        store.save(ended);
        sessions.push(ended);
      }
    }
    return { store, sessions };
  }

  /** Saves `s` soon; many saves in quick succession become one write. */
  save(s: PointingSession) {
    if (this.closed) return;
    this.pending.set(s.id, s);
    if (this.timers.has(s.id)) return;
    const t = setTimeout(() => this.write(s.id, true), this.debounceMs);
    t.unref?.();
    this.timers.set(s.id, t);
  }

  /** Deletes a session's file and forgets any save still waiting. */
  remove(id: string) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.pending.delete(id);
    if (!isSessionId(id)) return;
    fs.rmSync(path.join(this.dir, `${id}.json`), { force: true });
  }

  /** Writes every waiting save now (on shutdown). */
  flush() {
    for (const id of [...this.pending.keys()]) this.write(id, false);
  }

  /**
   * Writes every waiting save, then ignores later ones (on shutdown: people leaving as their sockets close would
   * otherwise schedule saves that land after the server, or a test, has gone).
   */
  close() {
    this.flush();
    this.closed = true;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.pending.clear();
  }

  /** Deletes aside files whose name says they were moved aside 12 h ago or more. */
  sweep(now: number) {
    let names: string[];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      return;
    }
    for (const name of names) if (ASIDE_RE.test(name)) this.sweepFile(name, now);
  }

  private sweepFile(name: string, now: number) {
    const at = Number(ASIDE_RE.exec(name)?.[1]);
    if (Number.isFinite(at) && now - at >= TIMINGS.RETENTION_MS) fs.rmSync(path.join(this.dir, name), { force: true });
  }

  private putAside(name: string, now: number, why: string) {
    const aside = `${name.slice(0, -'.json'.length)}.unreadable-${now}.json`;
    try {
      fs.renameSync(path.join(this.dir, name), path.join(this.dir, aside));
      console.warn(`Ignoring unreadable pointing session ${name} (moved to ${aside}, deleted after 12 hours): ${why}`);
    } catch (err) {
      console.warn(`Ignoring unreadable pointing session ${name}: ${why} (${(err as Error).message})`);
    }
  }

  private write(id: string, retry: boolean) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    const s = this.pending.get(id);
    if (this.closed || !s || !isSessionId(id)) return;
    const file = path.join(this.dir, `${id}.json`);
    const tmp = `${file}.tmp`;
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(s));
      fs.renameSync(tmp, file);
      this.writes++;
      if (this.pending.get(id) === s) this.pending.delete(id);
    } catch (err) {
      fs.rmSync(tmp, { force: true });
      console.error(`Could not save pointing session ${id}${retry ? `; trying again in ${RETRY_MS / 1000} s` : ''}:`, (err as Error).message);
      if (retry && !this.timers.has(id)) {
        const t = setTimeout(() => this.write(id, true), RETRY_MS);
        t.unref?.();
        this.timers.set(id, t);
      }
    }
  }
}
