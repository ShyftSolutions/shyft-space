// @ts-check
'use strict';
/**
 * The page around the Quake engine. It runs in a sandboxed frame whose origin is opaque: no office storage, no network.
 * So the office page hands over the files and the saves in one `start` message, and is told about every new save.
 * The engine is a large program by others: whatever it needs from a browser is replaced here before it loads.
 */
(() => {
  const win = /** @type {any} */ (window);
  // Opened straight in a tab there is no office page to bring the files: nothing starts.
  if (window.parent === window) {
    document.body.textContent = "Open Quake from the office's Arena panel.";
    return;
  }

  const office = location.origin; // the address's origin; the frame's own is opaque ('null')
  const START_LIMIT_MS = 60_000;
  /** @type {'waiting' | 'starting' | 'running' | 'failed'} */
  let state = 'waiting';
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let startTimer;

  /**
   * The private line to the office, brought by the start message. A page this frame is sent to later is in the same window but has no
   * port, so only this page can use it: after the start everything goes over it.
   * @type {MessagePort | null}
   */
  let port = null;
  let quit = false;
  /** @param {{ quake: string, name?: string, text?: string }} message */
  const tell = (message) => {
    if (port) port.postMessage(message);
    else window.parent.postMessage(message, office);
  };
  /** @param {unknown} why */
  const fail = (why) => {
    if (state === 'failed') return; // the first reason is the useful one
    state = 'failed';
    clearTimeout(startTimer);
    tell({ quake: 'failed', text: String(why).slice(0, 300) });
  };

  const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('canvas'));
  // The picture always fills the window. The engine removes the width and height it finds in the canvas's own style whenever the
  // window changes size, so the size is given by a rule it cannot reach: a constructed style sheet, which the policy allows (it
  // is not an inline style or a style element). Without that, the style objects (the engine takes those away after its first resize).
  const rules = 'html, body { height: 100%; margin: 0; background: #000; overflow: hidden; } #canvas { position: absolute; inset: 0; width: 100% !important; height: 100% !important; display: block; }';
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(rules);
    document.adoptedStyleSheets = [sheet];
  } catch {
    Object.assign(document.documentElement.style, { height: '100%' });
    Object.assign(document.body.style, { height: '100%', margin: '0', background: '#000', overflow: 'hidden' });
    Object.assign(canvas.style, { width: '100%', height: '100%', display: 'block' });
  }

  // All listeners are added now, before the engine's own, and in the capture phase: they see every event first.
  window.addEventListener('message', (e) => {
    if (e.source === window) return; // the engine's own timer
    e.stopImmediatePropagation(); // the engine takes commands by message, from anyone
    // A start brings exactly one port; one without is not a start.
    if (state !== 'waiting' || e.source !== window.parent || e.origin !== office || !isStart(e.data) || e.ports.length !== 1) return;
    port = e.ports[0];
    start(e.data);
  }, true);
  window.addEventListener('keydown', (e) => {
    if (!e.ctrlKey || e.shiftKey || e.altKey || e.metaKey || e.code !== 'Backspace') return; // the same rule as the office's strip
    e.preventDefault();
    e.stopImmediatePropagation();
    tell({ quake: 'back' });
  }, true);
  // The engine asks "quit this game?" when the page goes away; closing the office must not ask that.
  window.addEventListener('beforeunload', (e) => e.stopImmediatePropagation(), true);
  // The engine has a command that sends the page somewhere else, and a settings line could run it. The office is told over the port and
  // by the window (the office reads the window after the start for this one message only, and closes the game). Which message of the
  // old page and the new one arrives first is not certain, so the office does not rely on it: only the port is trusted.
  window.addEventListener('pagehide', () => {
    tell({ quake: 'left' });
    if (port) window.parent.postMessage({ quake: 'left' }, office);
  });
  // Once it runs the engine survives a stray error; before that, one means it will never start. After it has said `quit` the engine has
  // cleared its tables, and a late resize or mouse event then calls into them: those errors are swallowed.
  window.addEventListener('error', (e) => {
    if (quit) e.preventDefault();
    else if (state === 'starting') fail(e.message || 'The game could not start.');
  });

  /** @typedef {{ wasm: ArrayBuffer, engine: ArrayBuffer, files: Record<string, ArrayBuffer>, saves: Record<string, string> }} Start */

  /** @param {unknown} v @returns {v is Record<string, unknown>} */
  function isRecord(v) {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
  }

  /** @param {unknown} m @returns {m is Start} */
  function isStart(m) {
    if (!isRecord(m) || m.quake !== 'start') return false;
    // The engine's script is bytes too: it runs from a blob, never from an address the office could be tricked into naming.
    if (!(m.wasm instanceof ArrayBuffer) || !(m.engine instanceof ArrayBuffer) || !isRecord(m.files) || !isRecord(m.saves)) return false;
    // Only bytes: the engine would fetch a text as an address, and look for files itself if there were none.
    const files = Object.values(m.files);
    return files.length > 0 && files.every((f) => f instanceof ArrayBuffer) && Object.values(m.saves).every((s) => typeof s === 'string');
  }

  /** @param {string} name @param {unknown} value */
  const replace = (name, value) => Object.defineProperty(window, name, { value, configurable: true });

  /** @param {Start} m */
  function start(m) {
    state = 'starting';
    startTimer = setTimeout(() => fail('The game did not start within a minute.'), START_LIMIT_MS);

    // The real localStorage throws in this frame. The engine keeps its saves there, one text per file.
    const store = new Map(Object.entries(m.saves));
    replace('localStorage', {
      getItem: (/** @type {unknown} */ name) => store.get(String(name)) ?? null,
      setItem: (/** @type {unknown} */ name, /** @type {unknown} */ text) => {
        store.set(String(name), String(text));
        tell({ quake: 'save', name: String(name), text: String(text) });
      },
      removeItem: (/** @type {unknown} */ name) => void store.delete(String(name)),
    });
    // Its cache for downloaded files: always empty.
    const cache = { keys: async () => [], match: async () => undefined, put: async () => {}, delete: async () => false };
    replace('caches', { open: async () => cache });
    // The page's policy stops fetch and sockets but not WebRTC; the engine does without it when the name is undefined.
    replace('RTCPeerConnection', undefined);
    replace('webkitRTCPeerConnection', undefined);
    // The engine asks for WebXR and the screen wake lock when it starts; this frame may use neither, and each ask would be an uncaught rejection.
    for (const name of ['xr', 'wakeLock']) {
      try {
        Object.defineProperty(window.navigator, name, { value: undefined, configurable: true });
      } catch {
        /* a browser without the name has nothing to hide */
      }
    }

    win.Module = {
      canvas,
      files: m.files,
      wasmBinary: m.wasm,
      // Set, so the engine builds no command line from this page's address. With this and `files` it wants no `manifest`.
      // cfg_save_auto is 0 unless set: the engine then writes its settings only after a question in its own quit menu. With 1 it
      // saves changed settings when a level starts, a save is loaded and when quitting from its menu.
      arguments: ['+set', 'cfg_save_auto', '1'],
      mayregisterscemes: false, // the engine's own spelling: do not ask to open quake links
      print: () => {},
      printErr: (/** @type {unknown} */ line) => console.error(line),
      setStatus: () => {},
      close: () => {
        quit = true;
        tell({ quake: 'quit' });
      },
      onAbort: (/** @type {unknown} */ why) => fail(`The game stopped: ${why}`),
      postRun: () => {
        if (state !== 'starting') return;
        // The engine sets `sched` with its main loop; without WebGL it gives up before that.
        if (!win.Module.sched) return fail('The game could not start. WebGL may be switched off in this browser.');
        state = 'running';
        clearTimeout(startTimer);
        tell({ quake: 'running' });
      },
    };
    // Nothing is requested from here: this page's script is inline and the engine comes in the start message (a request made from a
    // frame without an origin carries no login cookie, so behind a portal it would be refused). The address is dropped once used.
    const address = URL.createObjectURL(new Blob([m.engine], { type: 'text/javascript' }));
    const engine = document.createElement('script');
    engine.src = address;
    engine.onload = () => URL.revokeObjectURL(address);
    engine.onerror = () => {
      URL.revokeObjectURL(address);
      fail('The game engine could not be loaded.');
    };
    document.head.append(engine);
  }

  tell({ quake: 'ready' });
})();
