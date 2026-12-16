import { describe, expect, it } from 'vitest';
import { QUAKE_ENGINE_PATHS } from '../../shared/quake';
import { startMessage } from '../../src/quake/messages';
import { QuakeAvailability, downloadGame, progressLine, forgetVersion, fetchInstalled, progressText, type GameCache, wantedFiles, type InstalledQuake } from '../../src/quake/files';

const index: InstalledQuake = {
  installed: true,
  version: '0123456789ab',
  files: [
    { name: 'ftewebgl.js', size: 10 },
    { name: 'ftewebgl.wasm', size: 6 },
    { name: 'pak0.pak', size: 9 },
    { name: 'pak1.pak', size: 3 },
  ],
  credits: [],
};

/** A fetch that answers from a table of byte counts, in chunks of 2. */
function fakeFetch(sizes: Record<string, number>, log: string[] = []) {
  return async (url: string) => {
    log.push(url);
    const n = sizes[url.split('/').pop() ?? ''];
    if (n === undefined) return { ok: false, status: 404, body: null, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
    const bytes = new Uint8Array(n).fill(7);
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (let at = 0; at < n; at += 2) c.enqueue(bytes.slice(at, Math.min(n, at + 2)));
        c.close();
      },
    });
    return { ok: true, status: 200, body, json: async () => ({}), arrayBuffer: async () => bytes.buffer };
  };
}

describe('progressText', () => {
  it('says how much, in whole megabytes', () => {
    expect(progressText(12_400_000, 54_300_000)).toBe('Getting the game: 12 of 54 MB. Only the first time.');
    expect(progressText(99_000_000, 54_300_000)).toBe('Getting the game: 54 of 54 MB. Only the first time.');
  });
});

describe('fetchInstalled', () => {
  const answer = (json: unknown, ok = true) => async () => ({ ok, status: ok ? 200 : 500, body: null, json: async () => json, arrayBuffer: async () => new ArrayBuffer(0) });
  it('returns the index only when Quake is installed', async () => {
    expect(await fetchInstalled(answer({ installed: true, version: '0123456789ab', files: [{ name: 'a.pak', size: 1 }], credits: [] }))).toMatchObject({ installed: true });
    expect(await fetchInstalled(answer({ installed: false }))).toBeNull();
    expect(await fetchInstalled(answer({ installed: true }))).toBeNull();
    expect(await fetchInstalled(answer('junk'))).toBeNull();
    expect(await fetchInstalled(answer({}, false))).toBeNull();
  });
  it('is null, quietly, when the request fails', async () => {
    expect(await fetchInstalled(() => Promise.reject(new Error('offline')))).toBeNull();
  });
});

describe('QuakeAvailability', () => {
  it('asks again until installed, then keeps the answer', async () => {
    let answers = [{ installed: false }, { installed: true, version: '0123456789ab', files: [{ name: 'a.pak', size: 1 }], credits: [] }];
    let asked = 0;
    let changed = 0;
    const a = new QuakeAvailability(() => changed++, async () => ({ ok: true, status: 200, body: null, json: async () => answers[asked++], arrayBuffer: async () => new ArrayBuffer(0) }));
    await a.ask();
    expect(a.installed).toBe(false);
    expect(changed).toBe(0);
    await a.ask();
    expect(a.installed).toBe(true);
    expect(changed).toBe(1);
    answers = [];
    await a.ask();
    expect(asked).toBe(2);
    expect(a.installed).toBe(true);
  });
});

describe('QuakeAvailability.refresh', () => {
  const idx = (version: string) => ({ installed: true, version, files: [{ name: 'a.pak', size: 1 }], credits: [] });
  const make = (answers: (() => Promise<unknown>)[]) => {
    let changed = 0;
    const a = new QuakeAvailability(() => changed++, async () => ({ ok: true, status: 200, body: null, json: () => (answers.shift() ?? (() => Promise.reject(new Error('none'))))(), arrayBuffer: async () => new ArrayBuffer(0) }));
    return { a, changes: () => changed };
  };

  it('replaces the kept index with a new installed one', async () => {
    const { a } = make([async () => idx('0123456789ab'), async () => idx('ba9876543210')]);
    await a.ask();
    expect(a.index?.version).toBe('0123456789ab');
    expect(await a.refresh()).toBe('installed');
    expect(a.index?.version).toBe('ba9876543210');
  });

  it('drops the index when the server says it is not installed', async () => {
    const { a, changes } = make([async () => idx('0123456789ab'), async () => ({ installed: false })]);
    await a.ask();
    expect(await a.refresh()).toBe('gone');
    expect(a.installed).toBe(false);
    expect(changes()).toBe(2);
  });

  it('keeps the old index when there is no answer', async () => {
    const { a } = make([async () => idx('0123456789ab'), () => Promise.reject(new Error('offline')), async () => 'junk']);
    await a.ask();
    expect(await a.refresh()).toBe('no-answer');
    expect(await a.refresh()).toBe('no-answer');
    expect(a.index?.version).toBe('0123456789ab');
  });
});

describe('downloadGame', () => {
  it('fetches the engine and both game files from the versioned address, counting bytes over all of them', async () => {
    const log: string[] = [];
    const seen: [number, number][] = [];
    const got = await downloadGame(index, new AbortController().signal, (d, t) => seen.push([d, t]), fakeFetch({ 'ftewebgl.js': 10, 'ftewebgl.wasm': 6, 'pak0.pak': 9, 'pak1.pak': 3 }, log));
    expect(log).toEqual(['/quake/0123456789ab/ftewebgl.js', '/quake/0123456789ab/ftewebgl.wasm', '/quake/0123456789ab/pak0.pak', '/quake/0123456789ab/pak1.pak']);
    expect(got.wasm.byteLength).toBe(6);
    expect(got.engine.byteLength).toBe(10);
    // The engine looks for the game under id1/: what the start message carries is keyed by those paths and no others.
    expect(Object.keys(startMessage(got, {}, new MessageChannel().port2).message.files)).toEqual(Object.values(QUAKE_ENGINE_PATHS));
    expect(got.files['id1/pak0.pak'].byteLength).toBe(9);
    expect(got.files['id1/pak1.pak'].byteLength).toBe(3);
    expect(seen[0]).toEqual([0, 28]);
    expect(seen[seen.length - 1]).toEqual([28, 28]);
  });

  it('fails plainly on a missing, wrong-sized or refused file', async () => {
    const run = (sizes: Record<string, number>, idx = index) => downloadGame(idx, new AbortController().signal, () => {}, fakeFetch(sizes));
    await expect(run({ 'ftewebgl.js': 10, 'ftewebgl.wasm': 6, 'pak0.pak': 9 })).rejects.toThrow(/could not be downloaded \(404\)/);
    await expect(run({ 'ftewebgl.js': 10, 'ftewebgl.wasm': 6, 'pak0.pak': 10, 'pak1.pak': 3 })).rejects.toThrow(/bigger/);
    await expect(run({ 'ftewebgl.js': 10, 'ftewebgl.wasm': 5, 'pak0.pak': 9, 'pak1.pak': 3 })).rejects.toThrow(/smaller/);
    expect(() => wantedFiles({ ...index, files: index.files.filter((f) => f.name !== 'pak1.pak') })).toThrow(/pak1.pak is missing/);
  });
});

/** A Cache Storage in memory; `fail` makes the named call throw. */
function fakeStorage(fail: Partial<Record<'open' | 'match' | 'put' | 'keys' | 'delete', boolean>> = {}) {
  const caches = new Map<string, Map<string, ArrayBuffer>>();
  const boom = (what: keyof typeof fail) => {
    if (fail[what]) throw new Error(`${what} refused`);
  };
  const storage: GameCache = {
    async open(name) {
      boom('open');
      const entries = caches.get(name) ?? new Map<string, ArrayBuffer>();
      caches.set(name, entries);
      return {
        async match(url) {
          boom('match');
          const hit = entries.get(url);
          return hit ? { arrayBuffer: async () => hit } : undefined;
        },
        async put(url, response) {
          boom('put');
          entries.set(url, await response.arrayBuffer());
        },
        async delete(url) {
          return entries.delete(url);
        },
      };
    },
    async keys() {
      boom('keys');
      return [...caches.keys()];
    },
    async delete(name) {
      boom('delete');
      return caches.delete(name);
    },
  };
  return { storage, caches };
}

describe('downloadGame with the game kept in Cache Storage', () => {
  const sizes = { 'ftewebgl.js': 10, 'ftewebgl.wasm': 6, 'pak0.pak': 9, 'pak1.pak': 3 };
  const run = (storage: GameCache | null, log: string[] = [], seen: [number, number, number][] = []) =>
    downloadGame(index, new AbortController().signal, (d, t, n) => seen.push([d, t, n]), fakeFetch(sizes, log), storage);

  it('the first run stores the three files; the second fetches nothing and gives the same result', async () => {
    const { storage, caches } = fakeStorage();
    const log: string[] = [];
    const first = await run(storage, log);
    expect(log).toHaveLength(4);
    expect([...(caches.get('shyft-quake-0123456789ab')?.keys() ?? [])]).toEqual(['/quake/0123456789ab/ftewebgl.js', '/quake/0123456789ab/ftewebgl.wasm', '/quake/0123456789ab/pak0.pak', '/quake/0123456789ab/pak1.pak']);
    const seen: [number, number, number][] = [];
    const second = await run(storage, log, seen);
    expect(log).toHaveLength(4); // nothing more was fetched
    expect(Object.keys(second.files)).toEqual(Object.keys(first.files));
    expect(new Uint8Array(second.files['id1/pak0.pak'])).toEqual(new Uint8Array(first.files['id1/pak0.pak']));
    expect(second.wasm.byteLength).toBe(6);
    expect(seen[seen.length - 1]).toEqual([28, 28, 0]); // the bar jumps to done, nothing came over the network
  });

  it('downloads a damaged entry again and replaces it', async () => {
    const { storage, caches } = fakeStorage();
    await run(storage);
    caches.get('shyft-quake-0123456789ab')?.set('/quake/0123456789ab/pak0.pak', new ArrayBuffer(4)); // the wrong size
    const log: string[] = [];
    const got = await run(storage, log);
    expect(log).toEqual(['/quake/0123456789ab/pak0.pak']);
    expect(got.files['id1/pak0.pak'].byteLength).toBe(9);
    expect(caches.get('shyft-quake-0123456789ab')?.get('/quake/0123456789ab/pak0.pak')?.byteLength).toBe(9);
  });

  it('removes the caches of older versions once the new one is complete, and no others', async () => {
    const { storage, caches } = fakeStorage();
    caches.set('shyft-quake-ffffffffffff', new Map());
    caches.set('something-else', new Map());
    await run(storage);
    expect([...caches.keys()].sort()).toEqual(['shyft-quake-0123456789ab', 'something-else']);
  });

  it('keeps the old version when the new one did not finish', async () => {
    const { storage, caches } = fakeStorage();
    caches.set('shyft-quake-ffffffffffff', new Map());
    await expect(downloadGame(index, new AbortController().signal, () => {}, fakeFetch({ 'ftewebgl.js': 10, 'ftewebgl.wasm': 6, 'pak0.pak': 9 }), storage)).rejects.toThrow();
    expect(caches.has('shyft-quake-ffffffffffff')).toBe(true);
  });

  it.each(['open', 'match', 'put', 'keys', 'delete'] as const)('goes on and downloads when the cache fails at %s', async (what) => {
    const { storage } = fakeStorage({ [what]: true });
    const first = await run(storage);
    expect(first.wasm.byteLength).toBe(6);
    const log: string[] = [];
    const second = await run(storage, log);
    expect(second.files['id1/pak1.pak'].byteLength).toBe(3);
  });

  it('works with no Cache Storage at all (a plain http address)', async () => {
    const log: string[] = [];
    const got = await run(null, log);
    expect(log).toHaveLength(4);
    expect(got.files['id1/pak0.pak'].byteLength).toBe(9);
  });
});

describe('progressLine', () => {
  it('says "ready" when nothing came over the network, the usual words when something did, and nothing at the very start', () => {
    expect(progressLine(0, 54_000_000, 0)).toBeNull();
    expect(progressLine(54_000_000, 54_000_000, 0)).toBe('Getting the game ready\u2026');
    expect(progressLine(12_000_000, 54_000_000, 5_000_000)).toBe('Getting the game: 12 of 54 MB. Only the first time.');
  });
});

describe('forgetVersion', () => {
  it('removes this version\'s kept files and no other cache', async () => {
    const { storage, caches } = fakeStorage();
    caches.set('shyft-quake-0123456789ab', new Map([['/x', new ArrayBuffer(1)]]));
    caches.set('shyft-quake-ffffffffffff', new Map());
    caches.set('something-else', new Map());
    await forgetVersion('0123456789ab', storage);
    expect([...caches.keys()].sort()).toEqual(['shyft-quake-ffffffffffff', 'something-else']);
  });

  it('never throws: a refusing cache, or none', async () => {
    await expect(forgetVersion('0123456789ab', fakeStorage({ delete: true }).storage)).resolves.toBeUndefined();
    await expect(forgetVersion('0123456789ab', null)).resolves.toBeUndefined();
  });
});
