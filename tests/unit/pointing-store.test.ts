import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PointingStore } from '../../server/pointing-store';
import { applyOp, createSession, TIMINGS, type PointingSession, type SessionOp } from '../../shared/pointing';

const H = 3600_000;
const NOW = 1_800_000_000_000;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function session(n: number, extra: Partial<PointingSession> = {}): PointingSession {
  const s = createSession({ id: uuid(n), roomId: 'meet-b', roomName: 'Meeting Room B', member: 'ana', name: 'Ana', guest: false, now: NOW - H }).s!;
  return { ...s, ...extra };
}

let dir: string;
const file = (name: string) => path.join(dir, name);
const write = (name: string, body: unknown) => fs.writeFileSync(file(name), typeof body === 'string' ? body : JSON.stringify(body));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pointing-store-'));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('PointingStore.load', () => {
  it('leaves a newer-version file untouched, byte for byte, with one warning', () => {
    const text = JSON.stringify({ ...session(1), v: 2, future: 'field' });
    write(`${uuid(1)}.json`, text);
    const { sessions } = PointingStore.load(dir, NOW);
    expect(sessions).toEqual([]);
    expect(fs.readFileSync(file(`${uuid(1)}.json`), 'utf8')).toBe(text);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it('moves an unreadable file aside, named with the time, and loads the rest', () => {
    write(`${uuid(1)}.json`, '{not json');
    write(`${uuid(2)}.json`, { v: 1, id: 'nope' });
    write(`${uuid(3)}.json`, session(3));
    const { sessions } = PointingStore.load(dir, NOW);
    expect(sessions.map((s) => s.id)).toEqual([uuid(3)]);
    expect(fs.readdirSync(dir).sort()).toEqual(
      [`${uuid(1)}.unreadable-${NOW}.json`, `${uuid(2)}.unreadable-${NOW}.json`, `${uuid(3)}.json`].sort(),
    );
  });

  // A damaged inside: one file per case, beside a good one. `full` has one of everything, as the rules themselves make it.
  const full = (n: number): PointingSession => {
    let s = session(n);
    s.participants.push({ pid: 'p2', member: 'eph-1', name: 'Gus', guest: true, joinedAt: NOW - H, skipped: false });
    const ops: SessionOp[] = [
      { op: 'addTask', key: 'A-1', title: 'One' },
      { op: 'addTask', key: 'A-2', title: 'Two', description: 'more' },
      { op: 'newTag', name: 'Mine', color: 'pink' },
      { op: 'start' },
    ];
    for (const op of ops) s = applyOp(s, { member: 'ana', isAdmin: false }, op, NOW - H).s;
    for (const t of s.tasks) s = applyOp(s, { member: 'eph-1', isAdmin: false }, { op: 'comment', task: t.id, text: 'hm' }, NOW - H).s;
    return s;
  };
  const nameless = ({ name: _, ...rest }: PointingSession['participants'][number]) => rest;
  const idless = ({ id: _, ...rest }: PointingSession['tasks'][number]) => rest;
  it.each<[string, (s: PointingSession) => object]>([
    ['nobody in participants', (s) => ({ participants: [...s.participants, null] })],
    ['a participant without a name', (s) => ({ participants: s.participants.map(nameless) })],
    ['null in tasks', (s) => ({ tasks: [...s.tasks, null] })],
    ['a task without an id', (s) => ({ tasks: s.tasks.map(idless) })],
    ['null in comments', (s) => ({ comments: [...s.comments, null] })],
    ['null in columns', (s) => ({ columns: [...s.columns, null] })],
    ['null in tags', (s) => ({ tags: [...s.tags, null] })],
    ['text where a task should be', (s) => ({ tasks: [...s.tasks, 'A-3'] })],
  ])('moves a file with %s aside, keeps what was in it, and loads the rest', (_what, damage) => {
    const bad = JSON.stringify({ ...full(1), ...damage(full(1)) });
    write(`${uuid(1)}.json`, bad);
    write(`${uuid(2)}.json`, full(2));
    const { sessions } = PointingStore.load(dir, NOW);
    expect(sessions.map((s) => s.id)).toEqual([uuid(2)]);
    expect(fs.readdirSync(dir).sort()).toEqual([`${uuid(1)}.unreadable-${NOW}.json`, `${uuid(2)}.json`].sort());
    expect(fs.readFileSync(file(`${uuid(1)}.unreadable-${NOW}.json`), 'utf8')).toBe(bad);
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining(`Ignoring unreadable pointing session ${uuid(1)}.json`));
  });

  it('loads a session with one of everything, with and without the fields that were added later or may be missing', () => {
    const s = full(1);
    expect([s.tasks.length, s.columns.length, s.tags.length, s.comments.length, s.participants.length]).toEqual([2, 1, 4, 2, 2]);
    const ended = { ...full(2), endedAt: NOW - 1000 };
    ended.participants = ended.participants.map((p) => ({ ...p, turnMs: 5 }));
    write(`${uuid(1)}.json`, s);
    write(`${uuid(2)}.json`, ended);
    const { sessions } = PointingStore.load(dir, NOW);
    expect(sessions.map((x) => x.id).sort()).toEqual([uuid(1), uuid(2)]);
    const live = sessions.find((x) => x.id === uuid(1))!;
    expect({ tasks: live.tasks, columns: live.columns, tags: live.tags, comments: live.comments }).toEqual({ tasks: s.tasks, columns: s.columns, tags: s.tags, comments: s.comments });
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('deletes aside files by the time in their name, not the file time', () => {
    const old = `${uuid(1)}.unreadable-${NOW - 13 * H}.json`;
    const fresh = `${uuid(2)}.unreadable-${NOW}.json`;
    write(old, 'x');
    write(fresh, 'y');
    const weekAgo = new Date(NOW - 7 * 24 * H);
    fs.utimesSync(file(fresh), weekAgo, weekAgo);
    PointingStore.load(dir, NOW);
    expect(fs.existsSync(file(old))).toBe(false);
    expect(fs.existsSync(file(fresh))).toBe(true);
  });

  it('deletes a session ended more than 12 h ago and keeps a younger report as it was', () => {
    write(`${uuid(1)}.json`, session(1, { startedAt: NOW - 20 * H, endedAt: NOW - 13 * H }));
    const young = session(2, { startedAt: NOW - 2 * H, endedAt: NOW - H });
    write(`${uuid(2)}.json`, young);
    const { sessions } = PointingStore.load(dir, NOW);
    expect(sessions).toEqual([young]);
    expect(fs.existsSync(file(`${uuid(1)}.json`))).toBe(false);
  });

  it('loads a live session with everyone away since load time and the empty-room clock restarted, host and original host unchanged', () => {
    const s = session(1, { startedAt: NOW - H, host: 'p2', hostHome: 'p1', turn: 'p2', emptySince: NOW - 10 * H });
    s.participants.push({ pid: 'p2', member: 'ben', name: 'Ben', guest: false, joinedAt: NOW - H, skipped: false });
    write(`${uuid(1)}.json`, s);
    const [loaded] = PointingStore.load(dir, NOW).sessions;
    expect(loaded).toMatchObject({ host: 'p2', hostHome: 'p1', turn: 'p2', emptySince: NOW });
    expect(loaded.participants.every((p) => p.awaySince === NOW)).toBe(true);
  });

  it('keeps one live session per room: an older started one is ended and kept as a report, an older unstarted one is dropped', () => {
    write(`${uuid(1)}.json`, session(1, { createdAt: NOW - 3 * H, startedAt: NOW - 3 * H }));
    write(`${uuid(2)}.json`, session(2, { createdAt: NOW - 2 * H }));
    write(`${uuid(3)}.json`, session(3, { createdAt: NOW - H }));
    const { store, sessions } = PointingStore.load(dir, NOW, { debounceMs: 0 });
    store.flush();
    const byId = new Map(sessions.map((s) => [s.id, s]));
    expect(byId.get(uuid(1))?.endedAt).toBe(NOW);
    expect(byId.has(uuid(2))).toBe(false);
    expect(byId.get(uuid(3))?.endedAt).toBeUndefined();
    expect(fs.existsSync(file(`${uuid(2)}.json`))).toBe(false);
    expect(JSON.parse(fs.readFileSync(file(`${uuid(1)}.json`), 'utf8')).endedAt).toBe(NOW);
  });

  it('starts from an empty or missing folder', () => {
    fs.rmSync(dir, { recursive: true });
    expect(PointingStore.load(dir, NOW).sessions).toEqual([]);
    expect(fs.existsSync(dir)).toBe(true);
  });
});

describe('PointingStore saves', () => {
  it('turns 50 rapid saves into at most 2 writes of the last state', async () => {
    const { store } = PointingStore.load(dir, NOW, { debounceMs: 20 });
    for (let i = 0; i < 50; i++) store.save(session(1, { next: 100 + i }));
    await sleep(80);
    expect(store.writes).toBeLessThanOrEqual(2);
    expect(JSON.parse(fs.readFileSync(file(`${uuid(1)}.json`), 'utf8'))).toMatchObject({ v: 1, id: uuid(1), next: 149 });
    expect(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('flushes pending saves at once, and remove deletes the file and drops a pending save', async () => {
    const { store } = PointingStore.load(dir, NOW, { debounceMs: 10_000 });
    store.save(session(1));
    store.save(session(2));
    store.flush();
    expect(fs.existsSync(file(`${uuid(1)}.json`))).toBe(true);
    store.save(session(1, { next: 7 }));
    store.remove(uuid(1));
    store.flush();
    expect(fs.existsSync(file(`${uuid(1)}.json`))).toBe(false);
    expect(fs.existsSync(file(`${uuid(2)}.json`))).toBe(true);
  });

  it('close writes waiting saves, then ignores later ones (the folder is not made again)', async () => {
    const { store } = PointingStore.load(dir, NOW, { debounceMs: 10 });
    store.save(session(1));
    store.close();
    expect(fs.existsSync(file(`${uuid(1)}.json`))).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
    store.save(session(2));
    store.flush();
    await sleep(40);
    expect(fs.existsSync(dir)).toBe(false);
  });

  it('round-trips a saved session through a load', () => {
    const { store } = PointingStore.load(dir, NOW, { debounceMs: 0 });
    const s = session(1, { startedAt: NOW - H, endedAt: NOW - 1000, scale: 'linear' });
    store.save(s);
    store.flush();
    expect(PointingStore.load(dir, NOW).sessions).toEqual([s]);
  });

  it('sweep deletes aside files whose name time is past 12 h', () => {
    const { store } = PointingStore.load(dir, NOW);
    const name = `${uuid(1)}.unreadable-${NOW}.json`;
    write(name, 'x');
    store.sweep(NOW + TIMINGS.RETENTION_MS - 1);
    expect(fs.existsSync(file(name))).toBe(true);
    store.sweep(NOW + TIMINGS.RETENTION_MS);
    expect(fs.existsSync(file(name))).toBe(false);
  });
});
