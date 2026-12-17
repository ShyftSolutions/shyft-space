import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QUAKE_ENGINE_PATHS } from '../../shared/quake';

// server/quake-frame/play.js, run as the browser runs it, in a made-up window.

const CODE = fs.readFileSync(path.resolve(import.meta.dirname, '../../server/quake-frame/play.js'), 'utf8');
const OFFICE = 'https://office.example';

type Listener = (e: FakeEvent) => void;
interface FakeEvent {
  type: string;
  stopped: boolean;
  prevented: boolean;
  [key: string]: unknown;
}

function open(opts: { inTab?: boolean; sheets?: boolean } = {}) {
  const listeners: { type: string; fn: Listener }[] = [];
  const told: { message: Record<string, unknown>; origin: string }[] = [];
  const scripts: { src: string; onload?: () => void; onerror?: () => void }[] = [];
  const blobs: { parts: unknown[]; type: unknown }[] = [];
  const revoked: string[] = [];
  const office = { postMessage: (message: Record<string, unknown>, origin: string) => told.push({ message, origin }) };
  // The private line the start brings: what the page tells over it is kept apart from what goes by the window.
  const portTold: Record<string, unknown>[] = [];
  const port = { postMessage: (message: Record<string, unknown>) => portTold.push(message) };
  const element = () => ({ style: {} as Record<string, string>, textContent: '' });
  const canvas = element();
  const document = {
    documentElement: element(),
    body: element(),
    adoptedStyleSheets: undefined as unknown,
    getElementById: () => canvas,
    createElement: () => ({ src: '' } as { src: string; onload?: () => void; onerror?: () => void }),
    head: { append: (el: { src: string }) => scripts.push(el) },
  };
  const win: Record<string, any> = {
    document,
    location: { origin: OFFICE },
    addEventListener: (type: string, fn: Listener) => listeners.push({ type, fn }),
    console: { error: () => {}, log: () => {} },
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (t: NodeJS.Timeout) => clearTimeout(t),
    ArrayBuffer, // the test's buffers are of this realm
    RTCPeerConnection: class {},
    navigator: { xr: { requestSession: () => {} }, wakeLock: { request: () => {} }, userAgent: 'test' } as Record<string, unknown>,
    Blob: class { constructor(parts: unknown[], options: { type?: unknown }) { blobs.push({ parts, type: options.type }); } },
    URL: { createObjectURL: () => `blob:made-up/${blobs.length}`, revokeObjectURL: (address: string) => revoked.push(address) },
    ...(opts.sheets ? { CSSStyleSheet: class { text = ''; replaceSync(t: string) { this.text = t; } } } : {}),
  };
  win.window = win;
  win.parent = opts.inTab ? win : office;
  vm.runInNewContext(CODE, win);
  /** The window as the page's own code sees it. */
  const self: unknown = vm.runInContext('window', win);
  /** Sends an event through the listeners in the order they were added, as a browser does on its target. */
  const fire = (type: string, fields: Record<string, unknown> = {}): FakeEvent => {
    const e: FakeEvent = { type, stopped: false, prevented: false, ...fields };
    e.stopImmediatePropagation = () => (e.stopped = true);
    e.preventDefault = () => (e.prevented = true);
    for (const l of listeners) if (l.type === type && !e.stopped) l.fn(e);
    return e;
  };
  const message = (data: unknown, from: { source?: unknown; origin?: string; ports?: unknown[] } = {}) => fire('message', { data, source: office, origin: OFFICE, ports: [port], ...from });
  return { win, self, document, canvas, listeners, told, portTold, scripts, blobs, revoked, fire, message, said: () => [...told.map((t) => t.message), ...portTold] };
}

const start = (more: Record<string, unknown> = {}) => ({
  quake: 'start',
  wasm: new ArrayBuffer(4),
  engine: new ArrayBuffer(6),
  files: Object.fromEntries(Object.values(QUAKE_ENGINE_PATHS).map((enginePath) => [enginePath, new ArrayBuffer(8)])),
  saves: { 'fte/old.sav': 'old' },
  ...more,
});

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the page that runs Quake', () => {
  it('says it is ready, to the office\'s own address only, and loads nothing yet', () => {
    const p = open();
    expect(p.told).toEqual([{ message: { quake: 'ready' }, origin: OFFICE }]);
    expect(p.scripts).toEqual([]);
    expect(p.canvas.style).toMatchObject({ width: '100%', height: '100%' });
  });

  it('sizes the picture by a style sheet the engine cannot take away, with the style objects as the fallback', () => {
    const sheeted = open({ sheets: true });
    const [sheet] = sheeted.document.adoptedStyleSheets as { text: string }[];
    expect(sheet.text).toMatch(/#canvas \{[^}]*position: absolute; inset: 0; width: 100% !important; height: 100% !important/);
    expect(sheet.text).toMatch(/html, body \{[^}]*height: 100%/);
    expect(sheeted.canvas.style).toEqual({}); // nothing in the style attribute for the engine to remove
    const plain = open();
    expect(plain.document.adoptedStyleSheets).toBeUndefined();
    expect(plain.canvas.style).toMatchObject({ width: '100%', height: '100%' });
  });

  it('hides WebXR and the wake lock from the engine, and leaves the rest of navigator', () => {
    const p = open();
    expect(p.win.navigator.xr).toBeDefined();
    p.message(start());
    expect(p.win.navigator.xr).toBeUndefined();
    expect(p.win.navigator.wakeLock).toBeUndefined();
    expect(p.win.navigator.userAgent).toBe('test');
  });

  it('opened straight in a tab: one line of text and nothing else', () => {
    const p = open({ inTab: true });
    expect(p.document.body.textContent).toBe("Open Quake from the office's Arena panel.");
    expect(p.listeners).toEqual([]);
    expect(p.told).toEqual([]);
    expect(p.scripts).toEqual([]);
  });

  it('a start from the office sets the engine up and loads it', () => {
    const p = open();
    const m = start();
    p.message(m);
    // Nothing is asked of our server: the engine runs from a blob made of the bytes in the message.
    expect(p.scripts.map((s) => s.src)).toEqual(['blob:made-up/1']);
    expect(p.blobs).toEqual([{ parts: [m.engine], type: 'text/javascript' }]);
    const { Module } = p.win;
    expect(Module.canvas).toBe(p.canvas);
    expect(Module.files).toBe(m.files);
    expect(Module.wasmBinary).toBe(m.wasm);
    expect([...Module.arguments]).toEqual(['+set', 'cfg_save_auto', '1']); // the engine keeps changed settings by itself
    expect(Module.mayregisterscemes).toBe(false);
    expect(p.win.RTCPeerConnection).toBeUndefined();
  });

  it.each<[string, unknown, { source?: unknown; origin?: string }]>([
    ['another window', start(), { source: {} }],
    ['another origin', start(), { origin: 'https://evil.example' }],
    ['an opaque origin', start(), { origin: 'null' }],
    ['no engine', start({ engine: undefined }), {}],
    ['an engine that is an address', start({ engine: 'https://evil.example/x.js' }), {}],
    ['another message', { ...start(), quake: 'stop' }, {}],
    ['no object', 'start', {}],
    ['nothing', null, {}],
    ['a program that is not bytes', start({ wasm: 'https://evil.example/x.wasm' }), {}],
    ['a file that is an address', start({ files: { [QUAKE_ENGINE_PATHS['pak0.pak']]: 'https://evil.example/x' } }), {}],
    ['no files', start({ files: {} }), {}],
    ['saves that are not text', start({ saves: { 'fte/a.sav': 7 } }), {}],
    ['saves in a list', start({ saves: ['a'] }), {}],
  ])('refuses a start: %s; a proper one still works after it', (_what, data, from) => {
    const p = open();
    expect(p.message(data, from).stopped).toBe(true);
    expect(p.scripts).toEqual([]);
    expect(p.win.Module).toBeUndefined();
    p.message(start());
    expect(p.scripts.length).toBe(1);
  });

  it('starts once', () => {
    const p = open();
    p.message(start());
    p.message(start());
    expect(p.scripts.length).toBe(1);
  });

  it('lets go of the engine\'s address once it has loaded, and when it fails', () => {
    const ok = open();
    ok.message(start());
    expect(ok.revoked).toEqual([]);
    ok.scripts[0].onload?.();
    expect(ok.revoked).toEqual(['blob:made-up/1']);

    const bad = open();
    bad.message(start());
    bad.scripts[0].onerror?.();
    expect(bad.revoked).toEqual(['blob:made-up/1']);
    expect(bad.said().at(-1)).toMatchObject({ quake: 'failed' });
  });

  it('the engine never sees a message from outside, only the window\'s own', () => {
    const p = open();
    p.message(start());
    const seen: unknown[] = [];
    p.win.addEventListener('message', (e: FakeEvent) => seen.push(e.data));
    p.message({ url: 'https://evil.example/x.pak', cmd: 'quit' });
    p.message({ cmd: 'quit' }, { source: {}, origin: 'https://evil.example' });
    p.message('setimmediate', { source: p.self, origin: 'null' });
    expect(seen).toEqual(['setimmediate']);
  });

  it('localStorage is a copy of the saves, and every save is told to the office', () => {
    const p = open();
    p.message(start());
    const store = p.win.localStorage;
    expect(store.getItem('fte/old.sav')).toBe('old');
    expect(store.getItem('fte/none.sav')).toBeNull();
    store.setItem('fte/new.sav', 'newÿ');
    expect(store.getItem('fte/new.sav')).toBe('newÿ');
    expect(p.said().at(-1)).toEqual({ quake: 'save', name: 'fte/new.sav', text: 'newÿ' });
    store.removeItem('fte/new.sav');
    expect(store.getItem('fte/new.sav')).toBeNull();
  });

  it('the cache for downloads is empty', async () => {
    const p = open();
    p.message(start());
    const cache = await p.win.caches.open('user');
    expect([...(await cache.keys())]).toEqual([]);
    expect(await cache.match('x')).toBeUndefined();
  });

  it('Ctrl+Backspace goes back to the office before the engine sees it; other keys are the game\'s', () => {
    const p = open();
    const seen: unknown[] = [];
    p.win.addEventListener('keydown', (e: FakeEvent) => seen.push(e.code));
    const back = p.fire('keydown', { ctrlKey: true, code: 'Backspace' });
    expect(back.prevented).toBe(true);
    expect(p.said().at(-1)).toEqual({ quake: 'back' });
    p.fire('keydown', { ctrlKey: false, code: 'Backspace' });
    p.fire('keydown', { ctrlKey: true, code: 'KeyW' });
    for (const more of [{ shiftKey: true }, { altKey: true }, { metaKey: true }]) p.fire('keydown', { ctrlKey: true, code: 'Backspace', ...more }); // the game's own
    expect(seen).toEqual(['Backspace', 'KeyW', 'Backspace', 'Backspace', 'Backspace']);
    expect(p.said().filter((m) => m.quake === 'back').length).toBe(1);
  });

  it('a start without exactly one port is not a start; a proper one still works after it', () => {
    const p = open();
    expect(p.message(start(), { ports: [] }).stopped).toBe(true);
    expect(p.message(start(), { ports: [{ postMessage() {} }, { postMessage() {} }] }).stopped).toBe(true);
    expect(p.scripts).toEqual([]);
    expect(p.win.Module).toBeUndefined();
    p.message(start());
    expect(p.scripts.length).toBe(1);
  });

  it('after the start everything is told over the port, and nothing but the first ready goes by the window', () => {
    const p = open();
    p.message(start());
    const windowBefore = p.told.length;
    p.win.localStorage.setItem('fte/a.sav', 'x');
    p.win.Module.postRun(); // no scheduler: fails over the port too
    p.win.Module.close();
    p.fire('keydown', { ctrlKey: true, code: 'Backspace' });
    expect(p.told.length).toBe(windowBefore);
    expect(p.portTold.map((m) => m.quake)).toEqual(['save', 'failed', 'quit', 'back']);
  });

  it('tells the office over the port and by the window when the page is being left, whatever the reason', () => {
    const p = open();
    p.message(start());
    p.fire('pagehide');
    expect(p.portTold.at(-1)).toEqual({ quake: 'left' });
    expect(p.told.at(-1)).toEqual({ message: { quake: 'left' }, origin: OFFICE });
  });

  it('the port is not reachable from the engine\'s side: not on window, not in Module', () => {
    const p = open();
    p.message(start());
    const ports = Object.values(p.win.Module).filter((v) => typeof v === 'object' && v !== null && 'postMessage' in v);
    expect(ports).toEqual([]);
    expect(Object.keys(p.win).filter((k) => ['port', 'line'].includes(k))).toEqual([]);
  });

  it('after quit, errors the engine throws late are swallowed, and before it they still count', () => {
    const p = open();
    p.message(start());
    const early = p.fire('error', { message: 'before' });
    expect(early.prevented).toBe(false);
    expect(p.portTold.at(-1)).toMatchObject({ quake: 'failed' });
    const q = open();
    q.message(start());
    q.win.Module.close();
    const late = q.fire('error', { message: 'wasmTable.get(...) is not a function' });
    expect(late.prevented).toBe(true);
    expect(q.portTold.filter((m) => m.quake === 'failed')).toEqual([]);
  });

  it('the engine\'s question when the page closes is never asked', () => {
    expect(open().fire('beforeunload').stopped).toBe(true);
  });

  it('running, then quit; a stray error or the start limit no longer counts', () => {
    const p = open();
    p.message(start());
    p.win.Module.sched = () => {};
    p.win.Module.postRun();
    p.fire('error', { message: 'a stray error' });
    vi.advanceTimersByTime(120_000);
    p.win.Module.close();
    expect(p.said()).toEqual([{ quake: 'ready' }, { quake: 'running' }, { quake: 'quit' }]);
  });

  it('the engine giving up while running is told', () => {
    const p = open();
    p.message(start());
    p.win.Module.sched = () => {};
    p.win.Module.postRun();
    p.win.Module.onAbort('out of memory');
    expect(p.said().at(-1)).toEqual({ quake: 'failed', text: 'The game stopped: out of memory' });
  });

  it.each<[string, (p: ReturnType<typeof open>) => void, RegExp]>([
    ['an error while starting', (p) => p.fire('error', { message: 'x'.repeat(1000) }), /^x{300}$/],
    ['no main loop (no WebGL)', (p) => p.win.Module.postRun(), /WebGL/],
    ['an engine script that does not load', (p) => p.scripts[0].onerror!(), /could not be loaded/],
    ['a minute without a game', () => vi.advanceTimersByTime(60_000), /within a minute/],
  ])('failed, once: %s', (_what, happen, text) => {
    const p = open();
    p.message(start());
    happen(p);
    p.win.Module.onAbort('later');
    p.win.Module.sched = () => {};
    p.win.Module.postRun();
    vi.advanceTimersByTime(120_000);
    const after = p.said().slice(1);
    expect(after).toEqual([{ quake: 'failed', text: expect.stringMatching(text) }]);
  });

  it('an error before the start is not the game\'s', () => {
    const p = open();
    p.fire('error', { message: 'x' });
    expect(p.said()).toEqual([{ quake: 'ready' }]);
  });
});
