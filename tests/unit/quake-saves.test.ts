import { describe, expect, it } from 'vitest';
import { MAX_SAVES, MAX_SAVE_CHARS } from '../../shared/quake';
import {
  SAVES_MEMORY_ONLY_LINE,
  SaveKeeper,
  downloadState,
  loadQuestion,
  nextLines,
  keptLines,
  notKeptLine,
  openSaveStore,
  packSaves,
  planLoad,
  saveFileName,
  unpackSaves,
  type SaveStore,
} from '../../src/quake/saves';

const saves = { 'fte/s0.sav': 'one', 'fte/s1.sav': 'two', 'id1/fte.cfg': 'bind a +left' };

describe('the saves file', () => {
  it('is named from the local date', () => {
    expect(saveFileName(new Date(2026, 11, 5))).toBe('quake-saves-2026-12-05.json');
    expect(saveFileName(new Date(2027, 0, 31))).toBe('quake-saves-2027-01-31.json');
  });

  it('round-trips', () => {
    const text = packSaves(saves);
    expect(JSON.parse(text)).toEqual({ format: 'shyft-quake-saves', version: 1, saves });
    expect(unpackSaves(text)).toEqual({ ok: true, saves });
  });

  it('gives one plain reason for a file that is not one of ours', () => {
    const bad = (text: string) => {
      const r = unpackSaves(text);
      expect(r.ok).toBe(false);
      return r.ok ? '' : r.reason;
    };
    expect(bad('not json')).toMatch(/not a Quake saves file/);
    expect(bad('[]')).toMatch(/not a Quake saves file/);
    expect(bad('null')).toMatch(/not a Quake saves file/);
    expect(bad(JSON.stringify({ format: 'other', version: 1, saves }))).toMatch(/not a Quake saves file/);
    expect(bad(JSON.stringify({ format: 'shyft-quake-saves', version: 2, saves }))).toMatch(/different version/);
    expect(bad(JSON.stringify({ format: 'shyft-quake-saves', version: 1 }))).toMatch(/damaged/);
    expect(bad(JSON.stringify({ format: 'shyft-quake-saves', version: 1, saves: [] }))).toMatch(/damaged/);
    expect(bad(JSON.stringify({ format: 'shyft-quake-saves', version: 1, saves: {} }))).toMatch(/no saves/);
  });

  it('refuses the whole file when one entry is not a save the office keeps', () => {
    const file = (s: unknown) => JSON.stringify({ format: 'shyft-quake-saves', version: 1, saves: s });
    expect(unpackSaves(file({ 'fte/ok.sav': 'x', '../evil.sav': 'x' })).ok).toBe(false);
    expect(unpackSaves(file({ 'fte/ok.sav': 'x', 'fte/bad.sav': 5 })).ok).toBe(false);
    expect(unpackSaves(file({ 'fte/bad.sav': 'snow ☃' })).ok).toBe(false);
    expect(unpackSaves(file({ 'fte/big.sav': 'x'.repeat(MAX_SAVE_CHARS + 1) })).ok).toBe(false);
    expect(unpackSaves(file({ 'fte/x.exe': 'x' })).ok).toBe(false);
  });
});

describe('command files are never kept', () => {
  // The engine runs fte/autoexec.cfg, fte/default.cfg and the like as commands when it starts: only id1/fte.cfg is a settings file.
  const names = ['fte/autoexec.cfg', 'fte/config.cfg', 'fte/default.cfg', 'fte/fte.cfg'];

  it('refuses them from a file someone loads, and the whole file with them', () => {
    for (const name of names) {
      const file = JSON.stringify({ format: 'shyft-quake-saves', version: 1, saves: { 'fte/ok.sav': 'x', [name]: 'sys_browserredirect https://example.com/' } });
      expect(unpackSaves(file).ok, name).toBe(false);
    }
  });

  it('refuses them from the game, with a line, and keeps nothing', async () => {
    const k = new SaveKeeper(fakeStore().store);
    await k.load();
    for (const name of names) expect(await k.offer(name, 'x'), name).toMatchObject({ ok: false });
    expect(k.count()).toBe(0);
  });
});

describe('planLoad: all or nothing', () => {
  it('accepts saves that fit, replacing a name that exists', () => {
    expect(planLoad({ 'fte/a.sav': 'old' }, { 'fte/a.sav': 'new', 'fte/b.sav': 'x' }).ok).toBe(true);
  });

  it('refuses everything when the count would pass the limit, and says nothing was loaded', () => {
    const existing: Record<string, string> = {};
    for (let i = 0; i < MAX_SAVES; i++) existing[`fte/e${i}.sav`] = 'x';
    const r = planLoad(existing, { 'fte/new.sav': 'x' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/^Nothing was loaded\./);
    expect(planLoad(existing, { 'fte/e0.sav': 'again' }).ok).toBe(true); // a replacement still fits
  });

  it('refuses when the saves together would be too big, but not when the new ones replace the big ones', () => {
    const big = 'x'.repeat(MAX_SAVE_CHARS);
    const existing: Record<string, string> = {};
    for (let i = 0; i < 16; i++) existing[`fte/b${i}.sav`] = big; // 32 MB, the most
    expect(planLoad(existing, { 'fte/c1.sav': big }).ok).toBe(false);
    const swap: Record<string, string> = { 'fte/c1.sav': big };
    for (let i = 0; i < 16; i++) swap[`fte/b${i}.sav`] = 'small';
    expect(planLoad(existing, swap).ok).toBe(true);
  });
});

describe('the words', () => {
  it('names a refused save and a refused setting differently', () => {
    expect(notKeptLine('fte/s0.sav', 'too big')).toBe('This save could not be kept: too big');
    expect(notKeptLine('id1/fte.cfg', 'too big')).toBe('Your game settings could not be kept: too big');
  });

  it('asks once, with the number', () => {
    expect(loadQuestion(3)).toBe('Load 3 saves? Saves with the same name are replaced and the game starts again.');
    expect(loadQuestion(1)).toBe('Load 1 save? Saves with the same name are replaced and the game starts again.');
  });

  it('turns Download off with a reason when there is nothing', () => {
    expect(downloadState(0)).toMatchObject({ disabled: true, title: expect.stringMatching(/Nothing to download/) as string });
    expect(downloadState(2).disabled).toBe(false);
  });

  it('keeps a refusal line until the next good save of that name', () => {
    let lines = nextLines(new Map(), 'fte/s0.sav', { ok: false, line: 'no' });
    lines = nextLines(lines, 'fte/s1.sav', { ok: false, line: 'also no' });
    expect([...lines.keys()]).toEqual(['fte/s0.sav', 'fte/s1.sav']);
    lines = nextLines(lines, 'fte/s0.sav', { ok: true });
    expect([...lines.keys()]).toEqual(['fte/s1.sav']);
    expect(SAVES_MEMORY_ONLY_LINE).toBe('Your saves last only until you close the game. Use Download saves to keep them.');
  });

  it('shows the newest six lines about saves, whatever names the game sends, and never drops the other lines for them', () => {
    let lines = new Map([['storage', 'memory only'], ['load', 'bad file']]);
    for (let i = 0; i < 20; i++) lines = nextLines(lines, `x/${i}`, { ok: false, line: `no ${i}` });
    expect([...lines.keys()]).toEqual(['storage', 'load', 'x/14', 'x/15', 'x/16', 'x/17', 'x/18', 'x/19']);
    const long = 'y'.repeat(5000);
    lines = nextLines(lines, long, { ok: false, line: 'too long' });
    expect(Math.max(...[...lines.keys()].map((k) => k.length))).toBe(100);
    expect([...nextLines(lines, long, { ok: true }).values()]).not.toContain('too long');
  });
});

/** A store in memory whose writes can be held, and made to fail, and which records the order they were written in. */
function fakeStore(initial: Record<string, string> = {}) {
  const written: string[] = [];
  const data = { ...initial };
  const release: (() => void)[] = [];
  let hold = false;
  let failNext = 0;
  let failRemove = false;
  const store: SaveStore = {
    async removeMany(names) {
      if (failRemove) throw new Error('blocked');
      for (const n of names) delete data[n];
    },
    async readAll() {
      return { ...data };
    },
    async putMany(entries) {
      if (hold) await new Promise<void>((r) => release.push(r));
      if (failNext > 0) {
        failNext--;
        throw new Error('quota');
      }
      for (const e of entries) {
        data[e.name] = e.text;
        written.push(`${e.name}=${e.text}`);
      }
    },
  };
  return {
    store,
    written,
    data,
    holdWrites: (on: boolean) => {
      hold = on;
      if (!on) for (const r of release.splice(0)) r();
    },
    failWrites: (n: number) => (failNext = n),
    failRemoves: () => (failRemove = true),
  };
}

describe('SaveKeeper', () => {
  it('starts from what the store holds, leaving out a damaged record', async () => {
    const f = fakeStore({ 'fte/s0.sav': 'ok', 'weird name': 'x', 'fte/s1.sav': 'snow ☃' });
    const k = new SaveKeeper(f.store);
    await k.load();
    expect(k.all()).toEqual({ 'fte/s0.sav': 'ok' });
    expect(k.memoryOnly).toBe(false);
  });

  it('writes in the order the saves came, even when the first write is slow', async () => {
    const f = fakeStore();
    const k = new SaveKeeper(f.store);
    await k.load();
    f.holdWrites(true);
    const a = k.offer('fte/s0.sav', 'first');
    const b = k.offer('fte/s0.sav', 'second');
    const c = k.offer('fte/s1.sav', 'third');
    await new Promise((r) => setTimeout(r, 0));
    expect(f.written).toEqual([]); // the first write is still held, so none of the later ones has started
    f.holdWrites(false);
    expect(await Promise.all([a, b, c])).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(f.written).toEqual(['fte/s0.sav=first', 'fte/s0.sav=second', 'fte/s1.sav=third']);
    expect(k.all()).toEqual({ 'fte/s0.sav': 'second', 'fte/s1.sav': 'third' });
  });

  it('settled() waits for every write asked for before it', async () => {
    const f = fakeStore();
    const k = new SaveKeeper(f.store);
    await k.load();
    void k.offer('fte/s0.sav', 'a');
    void k.offer('fte/s1.sav', 'b');
    await k.settled();
    expect(f.written).toEqual(['fte/s0.sav=a', 'fte/s1.sav=b']);
  });

  it('says so when a write fails, keeps the save for this session, and goes on with the next', async () => {
    const f = fakeStore();
    const k = new SaveKeeper(f.store);
    await k.load();
    f.failWrites(1);
    const bad = await k.offer('fte/s0.sav', 'lost?');
    expect(bad).toEqual({ ok: false, line: expect.stringMatching(/^This save could not be kept: .*Download saves/) as string });
    expect(k.all()['fte/s0.sav']).toBe('lost?'); // Download still gives it
    const good = await k.offer('fte/s1.sav', 'fine');
    expect(good).toEqual({ ok: true });
    expect(f.written).toEqual(['fte/s1.sav=fine']);
  });

  it('keeps the engine\'s settings file, and refuses a save typed into a subfolder with its line', async () => {
    const k = new SaveKeeper(fakeStore().store);
    await k.load();
    expect(await k.offer('id1/fte.cfg', 'bind w +forward')).toEqual({ ok: true });
    expect(await k.offer('fte/lq_quick.sav', 'x')).toEqual({ ok: true });
    expect(await k.offer('fte/x/y.sav', 'x')).toEqual({ ok: false, line: expect.stringMatching(/^This save could not be kept: /) as string });
    expect(Object.keys(k.all())).toEqual(['id1/fte.cfg', 'fte/lq_quick.sav']);
    expect(notKeptLine('id1/fte.cfg', 'why')).toBe('Your game settings could not be kept: why');
  });

  it('calls a refused setting "game settings"', async () => {
    const k = new SaveKeeper(fakeStore().store);
    await k.load();
    const r = await k.offer('id1/fte.cfg', 'x'.repeat(MAX_SAVE_CHARS + 1));
    expect(r).toEqual({ ok: false, line: expect.stringMatching(/^Your game settings could not be kept: /) as string });
    expect(k.count()).toBe(0);
  });

  it('refuses a bad name and a new save at the limit, never removing an old one', async () => {
    const f = fakeStore();
    const k = new SaveKeeper(f.store);
    await k.load();
    expect((await k.offer('../x.sav', 'a')).ok).toBe(false);
    for (let i = 0; i < MAX_SAVES; i++) expect((await k.offer(`fte/n${i}.sav`, 'a')).ok).toBe(true);
    const over = await k.offer('fte/one-more.sav', 'a');
    expect(over.ok).toBe(false);
    expect((await k.offer('fte/n0.sav', 'b')).ok).toBe(true); // overwriting still works
    expect(k.count()).toBe(MAX_SAVES);
    expect(k.all()['fte/n0.sav']).toBe('b');
  });

  it('replace() writes all of a file or none, and a failed write changes nothing', async () => {
    const f = fakeStore({ 'fte/a.sav': 'old' });
    const k = new SaveKeeper(f.store);
    await k.load();
    f.failWrites(1);
    expect(await k.replace({ 'fte/a.sav': 'new', 'fte/b.sav': 'x' })).toMatchObject({ ok: false });
    expect(k.all()).toEqual({ 'fte/a.sav': 'old' });
    expect(await k.replace({ 'fte/a.sav': 'new', 'fte/b.sav': 'x' })).toEqual({ ok: true });
    expect(k.all()).toEqual({ 'fte/a.sav': 'new', 'fte/b.sav': 'x' });
  });

  it('plays without a store: saves last the session and Download gives them', async () => {
    const k = new SaveKeeper(null);
    await k.load();
    expect(k.memoryOnly).toBe(true);
    expect(await k.offer('fte/s0.sav', 'a')).toEqual({ ok: true });
    expect(k.all()).toEqual({ 'fte/s0.sav': 'a' });
  });

  it('gives up on a store that cannot be read, and still plays', async () => {
    const broken: SaveStore = {
      readAll: () => Promise.reject(new Error('blocked')),
      putMany: () => Promise.reject(new Error('blocked')),
      removeMany: () => Promise.reject(new Error('blocked')),
    };
    const k = new SaveKeeper(broken);
    await k.load();
    expect(k.memoryOnly).toBe(true);
    expect(await k.offer('fte/s0.sav', 'a')).toEqual({ ok: true });
  });
});

describe('resetting the game settings', () => {
  const kept = { 'fte/a.sav': 'one', 'fte/b.sav': 'two', 'id1/fte.cfg': 'sys_browserredirect https://example.com/' };

  it('removes the settings only, from memory and from the database; the saved games stay', async () => {
    const f = fakeStore(kept);
    const k = new SaveKeeper(f.store);
    await k.load();
    expect(k.has('id1/fte.cfg')).toBe(true);
    expect(await k.remove('id1/fte.cfg')).toEqual({ ok: true });
    expect(k.has('id1/fte.cfg')).toBe(false);
    expect(k.all()).toEqual({ 'fte/a.sav': 'one', 'fte/b.sav': 'two' });
    expect(f.data).toEqual({ 'fte/a.sav': 'one', 'fte/b.sav': 'two' });
  });

  it('goes through the write queue, after the saves asked for before it', async () => {
    const f = fakeStore(kept);
    const k = new SaveKeeper(f.store);
    await k.load();
    void k.offer('id1/fte.cfg', 'bad again');
    expect(await k.remove('id1/fte.cfg')).toEqual({ ok: true });
    expect(f.data['id1/fte.cfg']).toBeUndefined();
  });

  it('changes nothing when the database will not remove it', async () => {
    const f = fakeStore(kept);
    const k = new SaveKeeper(f.store);
    await k.load();
    f.failRemoves();
    expect(await k.remove('id1/fte.cfg')).toEqual({ ok: false });
    expect(k.has('id1/fte.cfg')).toBe(true);
  });

  it('works in memory alone too', async () => {
    const k = new SaveKeeper(null);
    await k.load();
    await k.offer('id1/fte.cfg', 'x');
    expect(await k.remove('id1/fte.cfg')).toEqual({ ok: true });
    expect(k.count()).toBe(0);
  });
});

describe('the lines that outlive the layer', () => {
  it('keep the saves and settings that were not kept, not a failed load', () => {
    const lines = new Map([['fte/s0.sav', 'a'], ['id1/fte.cfg', 'b'], ['fte/x/y.sav', 'a refused name'], ['load', 'c'], ['storage', 'd']]);
    expect([...keptLines(lines).keys()]).toEqual(['fte/s0.sav', 'id1/fte.cfg', 'fte/x/y.sav']);
  });
});

describe('openSaveStore', () => {
  /** A database that has not answered yet; `answer()` makes it open. */
  function slowFactory() {
    const closed: number[] = [];
    const req: { onsuccess: (() => void) | null; onerror: (() => void) | null; onupgradeneeded: (() => void) | null; result?: unknown } = { onsuccess: null, onerror: null, onupgradeneeded: null };
    // Only the one call the code makes is faked.
    const factory = { open: () => req } as unknown as IDBFactory;
    return {
      factory,
      closed,
      answer: () => {
        req.result = { close: () => closed.push(1) };
        req.onsuccess?.();
      },
    };
  }

  it('gives up after the limit, and closes a database that opens later', async () => {
    const f = slowFactory();
    expect(await openSaveStore(f.factory, 10)).toBeNull();
    f.answer();
    await new Promise((r) => setTimeout(r, 0));
    expect(f.closed).toEqual([1]);
  });

  it('is null with no database at all, or one that throws', async () => {
    expect(await openSaveStore(undefined)).toBeNull();
    const throwing = { open: () => { throw new Error('denied'); } } as unknown as IDBFactory; // only open() is called
    expect(await openSaveStore(throwing)).toBeNull();
  });

  it('gives the store when it answers in time', async () => {
    const f = slowFactory();
    const pending = openSaveStore(f.factory, 1000);
    f.answer();
    expect(await pending).not.toBeNull();
    expect(f.closed).toEqual([]);
  });
});
