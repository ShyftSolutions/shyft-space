// The state table of the UI sweep: where a person can be (WHERES) and what can be open there (OPENS), how each is reached with
// real clicks and keys, and which overlaps are meant. `g` is the sweep's helper (two players, A measured and B helping).
// A state that cannot be reached throws `Unreachable`; the sweep reports it and goes on.

export class Unreachable extends Error {}
const need = (ok, why) => { if (!ok) throw new Unreachable(why); };

/** The order opens are tried in. Things that need the helper player (a notice, a call, a share, chat lines) come first so they are
 *  set up once per round of pairs instead of once per pair. */
export const OPEN_ORDER = ['notice', 'call', 'share', 'chat', 'music', 'people', 'keys', 'status', 'admin', 'arena', 'pets', 'deskLook', 'deskCard', 'shop', 'board', 'pointing'];

const toggleButton = (button, panel) => ({
  button,
  probe: { sel: panel },
  isOpen: (g) => g.shown(g.A, panel),
  async open(g) {
    need(await g.click(g.A, button), g.cover ? `${g.cover} covers the ${button} button, so it cannot be clicked` : `the ${button} button is not there`);
    need(await g.waitFor(g.A, panel), `${panel} did not open after clicking ${button}`);
  },
  /** Closes the way a person would: the button again, then the panel's own close button, then Escape. Last, a plain DOM click on the
   *  button, only to clean up after a state where the real click cannot reach it (that state is reported by its own measurements). */
  async close(g) {
    const gone = (ms) => g.waitGone(g.A, panel, ms);
    if (!(await g.shown(g.A, panel))) return;
    await g.click(g.A, button);
    await g.away(g.A);
    if (await gone(500)) return;
    if (await g.click(g.A, `${panel} button[title="Close"], ${panel} button[aria-label="Close"], ${panel} .head button`)) { await g.away(g.A); if (await gone(500)) return; }
    await g.A.key('Escape', 'Escape');
    if (await gone(400)) return;
    await g.eval(g.A, `document.querySelector(${JSON.stringify(button)})?.click()`);
    await g.away(g.A);
    await gone(500);
  },
});

const CHAT_LINES = 12;
const SONGS = ['dQw4w9WgXcQ', '9bZkp7q19f0', 'kJQP7kiw5Fk', 'JGwWNGJdvx8', 'RgKAFK5djSk', 'OPf0YbXqDm0'];

/** The things that can be open on top of where you are. */
export const OPENS = {
  status: { label: 'Status panel', ...toggleButton('#statusBtn', '#statusPanel') },
  admin: { label: 'Admin panel', ...toggleButton('#adminBtn', '#adminPanel') },
  arena: { label: 'Arena panel', ...toggleButton('#arenaBtn', '#arenaPanel') },
  pets: { label: 'Pets panel', ...toggleButton('#petsBtn', '#petsPanel') },
  keys: { label: 'Keys card', ...toggleButton('#keysBtn', '#keysCard') },

  people: {
    label: 'People list (the place chip, open)',
    probe: { sel: '#people' },
    isOpen: (g) => g.shown(g.A, '#people'),
    async open(g) {
      need(await g.click(g.A, '#placeChip'), g.cover ? `${g.cover} covers the place chip, so it cannot be clicked` : 'the place chip is not there');
      need(await g.waitFor(g.A, '#people'), 'the people list did not open after clicking the place chip');
      await g.away(g.A);
    },
    async close(g) {
      if (!(await g.shown(g.A, '#people'))) return;
      await g.click(g.A, '#placeChip');
      await g.away(g.A);
      if (await g.waitGone(g.A, '#people', 500)) return;
      await g.A.key('Escape', 'Escape');
      await g.waitGone(g.A, '#people', 400);
    },
  },

  deskLook: {
    label: 'Customize desk',
    probe: { sel: '#deskLookPanel' },
    isOpen: (g) => g.shown(g.A, '#deskLookPanel'),
    async open(g) {
      need(await g.click(g.A, '#deskCue .cueBtn') || await g.click(g.A, '#callPanel .sharebtn', 'Customize desk'), 'no Customize desk button (not at your own desk)');
      need(await g.waitFor(g.A, '#deskLookPanel'), 'the Customize desk panel did not open');
    },
    async close(g) {
      if (!(await g.shown(g.A, '#deskLookPanel'))) return;
      await g.click(g.A, '#deskLookPanel .head button');
      await g.away(g.A);
      await g.waitGone(g.A, '#deskLookPanel', 800);
    },
  },

  deskCard: {
    label: 'Desk card',
    probe: { sel: '#deskCard' },
    isOpen: (g) => g.shown(g.A, '#deskCard'),
    async open(g) {
      const at = await g.deskOnScreen();
      need(at, 'no free desk on the screen to click');
      await g.A.click(at.x, at.y);
      need(await g.waitFor(g.A, '#deskCard'), 'clicking a desk did not open its card');
      await g.away(g.A);
    },
    async close(g) {
      if (!(await g.shown(g.A, '#deskCard'))) return;
      await g.click(g.A, '#deskCard .head button');
      await g.away(g.A);
      await g.waitGone(g.A, '#deskCard', 800);
    },
  },

  call: {
    label: 'Call panel (B next to A)',
    probe: { sel: '#callPanel .tile', min: 2 },
    isOpen: (g) => g.eval(g.A, `document.querySelectorAll('#callPanel .tile').length >= 2`),
    async open(g) {
      await g.nearB();
      need(await g.waitFor(g.A, '#callPanel', 3000), 'no call panel after B walked next to A');
      need(await g.waitFor(g.A, () => document.querySelectorAll('#callPanel .tile').length >= 2, 3000), 'B did not appear in the call');
    },
    async close(g) { await g.parkB(); await g.waitFor(g.A, () => document.querySelectorAll('#callPanel .tile').length < 2, 2500); },
  },

  share: {
    label: 'Your share banner',
    button: '#shareBtn',
    probe: { sel: '#callPanel .shareBanner' },
    isOpen: (g) => g.shown(g.A, '#callPanel .shareBanner'),
    needs: ['call'],
    async open(g) {
      await OPENS.call.open(g);
      // The Share screen button is in the bar (its name turns into "Stop sharing" while you share), not in the call panel.
      need(await g.click(g.A, '#shareBtn', 'Share screen'), g.cover ? `${g.cover} covers the Share screen button, so it cannot be clicked` : 'no Share screen button in the bar');
      need(await g.waitFor(g.A, '#callPanel .shareBanner', 4000), 'the share banner did not appear (screen capture did not start)');
    },
    async close(g) {
      if (await g.shown(g.A, '#callPanel .shareBanner')) { await g.click(g.A, '#callPanel .shareBanner .stop'); await g.waitGone(g.A, '#callPanel .shareBanner', 2500); }
    },
  },

  music: {
    label: 'Music card with a long queue',
    probe: { sel: '#jamCard .jamQueue li', min: 3 },
    isOpen: (g) => g.eval(g.A, `document.querySelectorAll('#jamCard .jamQueue li').length >= 3`),
    async open(g) {
      need(await g.shown(g.A, '#jamCard'), 'no music card (not in the Jam Room)');
      if (await g.shown(g.A, '#jamCard .jamFold', 'Open')) await g.click(g.A, '#jamCard .jamFold');
      for (let i = 0; i < 3; i++) {
        need(await g.click(g.A, '#jamCard .jamInput'), 'no song box in the music card');
        await g.A.type(`https://www.youtube.com/watch?v=${SONGS[i]}`);
        await g.A.key('Enter', 'Enter');
        await g.sleep(350);
      }
      need(await g.eval(g.A, `document.querySelectorAll('#jamCard .jamQueue li').length >= 1`), 'songs were not queued (the title lookup needs the internet)');
    },
    async close(g) {
      for (let i = 0; i < 6; i++) {
        if (!(await g.click(g.A, '#jamCard .jamRemove'))) break;
        await g.sleep(200);
      }
    },
  },

  notice: {
    label: 'A notice with buttons (B rings A)',
    probe: { sel: '#notices .notice button' },
    isOpen: (g) => g.shown(g.A, '#notices .notice button'),
    async open(g) {
      // The people list is closed until the place chip is clicked: B opens it, presses Wave or Ring on A's row, and closes it again.
      let ok = false;
      if (!(await g.shown(g.B, '#people'))) { await g.click(g.B, '#placeChip'); await g.waitFor(g.B, '#people', 1000); }
      for (const text of ['Ring', 'Wave']) {
        if (await g.click(g.B, '#people .acts button', text)) {
          await g.away(g.B);
          if (await g.waitFor(g.A, '#notices .notice button', 2500)) { ok = true; break; }
        }
      }
      if (await g.shown(g.B, '#people')) { await g.click(g.B, '#placeChip'); await g.away(g.B); }
      need(ok, 'B could not ring or wave at A (no button, or the server said no)');
    },
    async close(g) {
      for (let i = 0; i < 4 && (await g.shown(g.A, '#notices .notice button')); i++) { await g.click(g.A, '#notices .notice button:last-of-type'); await g.sleep(120); }
      await g.away(g.A);
    },
  },

  chat: {
    label: 'Long chat log (12 lines)',
    probe: { sel: '#chat[data-open="true"] #chatLog > div', min: CHAT_LINES },
    isOpen: (g) => g.eval(g.A, `document.querySelectorAll('#chat[data-open="true"] #chatLog > div').length >= ${CHAT_LINES}`),
    async open(g) {
      // Both players write, so neither goes over the server's five lines a second.
      for (let i = 1; i <= CHAT_LINES; i++) {
        const who = i % 2 ? g.B : g.A;
        await who.key('Enter', 'Enter');
        await who.type(`Sweep line ${i}: a message long enough to wrap onto a second row of the chat log`);
        await who.key('Enter', 'Enter');
        await g.sleep(110);
      }
      need(await g.eval(g.A, `document.querySelectorAll('#chatLog > div').length >= ${CHAT_LINES}`), 'the chat lines did not reach A');
      // The chat starts closed (the last two lines); the state is the whole log, so A opens it the way a person does: Enter.
      if (!(await g.shown(g.A, '#chat[data-open="true"]'))) { await g.A.key('Enter', 'Enter'); await g.waitFor(g.A, '#chat[data-open="true"]', 800); }
      need(await g.shown(g.A, '#chat[data-open="true"]'), 'the chat did not open');
    },
    // A person cannot empty the log (a reload does); the sweep closes the chat (Escape) and empties the log so the next state starts with a short one.
    async close(g) {
      if (await g.shown(g.A, '#chat[data-open="true"]')) { await g.A.key('Escape', 'Escape'); await g.waitGone(g.A, '#chat[data-open="true"]', 500); }
      await g.eval(g.A, `document.getElementById('chatLog').replaceChildren()`);
    },
  },

  shop: {
    label: 'Arena shop',
    probe: { sel: '#arenaShop' },
    isOpen: (g) => g.shown(g.A, '#arenaShop'),
    async open(g) {
      need(await phaseIs(g, /Buy/), 'the shop only opens in the buy phase');
      await g.A.key('KeyB', 'b');
      need(await g.waitFor(g.A, '#arenaShop', 1200), 'the B key did not open the shop');
    },
    async close(g) { if (await g.shown(g.A, '#arenaShop')) { await g.A.key('Escape', 'Escape'); await g.waitGone(g.A, '#arenaShop', 800); } },
  },

  pointing: {
    label: 'Pointing board (P)',
    probe: { sel: '#pointingBoard' },
    isOpen: (g) => g.shown(g.A, '#pointingBoard'),
    async open(g) {
      need(await g.eval(g.A, `document.getElementById('pointingCue') && !document.getElementById('pointingCue').hidden`), 'no Pointing room cue (not in the Pointing room)');
      await g.A.key('KeyP', 'p');
      need(await g.waitFor(g.A, '#pointingBoard', 1500), 'the P key did not open the Pointing board');
      await g.away(g.A);
    },
    async close(g) {
      if (!(await g.shown(g.A, '#pointingBoard'))) return;
      await g.A.key('Escape', 'Escape');
      await g.waitGone(g.A, '#pointingBoard', 800);
    },
  },

  board: {
    label: 'Arena scoreboard (hold K)',
    probe: { sel: '#arenaBoard' },
    isOpen: (g) => g.shown(g.A, '#arenaBoard'),
    async open(g) {
      await g.A.keyDown('KeyK', 'k');
      need(await g.waitFor(g.A, '#arenaBoard', 1200), 'holding K did not show the scoreboard');
    },
    async close(g) { await g.A.keyUp('KeyK', 'k'); await g.waitGone(g.A, '#arenaBoard', 800); },
  },
};

// ---------------------------------------------------------------- where you are

const arenaPanelOpen = async (g, p, text) => {
  if (!(await g.shown(p, '#arenaPanel'))) need(await g.click(p, '#arenaBtn'), 'no Arena button');
  need(await g.waitFor(p, '#arenaPanel'), 'the Arena panel did not open');
  const ok = await g.click(p, '#arenaPanel button', text);
  await g.sleep(250);
  if (await g.shown(p, '#arenaPanel')) await g.click(p, '#arenaBtn');
  await g.away(p);
  return ok;
};

/** Both players in a match, in its waiting room: A starts it, B joins from the banner or the panel. */
async function ensureMatch(g) {
  if (await g.eval(g.A, `!document.getElementById('arenaHud').hidden`)) return;
  need(await g.eval(g.A, `!!document.getElementById('arenaBtn')`), 'no Arena button');
  need(await arenaPanelOpen(g, g.A, 'Start match'), 'could not start a match (Arena off in the Admin panel?)');
  need(await g.waitFor(g.A, '#arenaHud', 3000), 'the match did not start');
  if (!(await g.click(g.B, '#arenaBanner button', 'Join'))) need(await arenaPanelOpen(g, g.B, 'Join'), 'B could not join the match');
  await g.sleep(500);
}

// The whole score-line sentence: the words (#ahPhase) and the countdown (#ahClock); #ahPhase's title holds both ("Round 1 · Buy 0:09").
const phaseIs = (g, re) => g.eval(g.A, `${re}.test(document.getElementById('ahPhase')?.title || document.getElementById('ahPhase')?.textContent || '')`);

async function ensurePhase(g, phase) {
  await ensureMatch(g);
  if (phase === 'lobby') return;
  if (await phaseIs(g, /Waiting/)) {
    need(await arenaPanelOpen(g, g.A, 'Begin'), 'could not begin the match (needs two players)');
    await g.sleep(500);
  }
  if (phase === 'buy') {
    // The buy phase lasts 15 s and comes back with every round (a play phase is 120 s): a re-entry waits for the next one.
    for (let i = 0; i < 300 && !(await phaseIs(g, /Buy/)); i++) await g.sleep(500);
    need(await phaseIs(g, /Buy/), 'no buy phase came within 150 s');
  } else {
    for (let i = 0; i < 40 && (await phaseIs(g, /Buy|Waiting/)); i++) await g.sleep(500);
    need(await phaseIs(g, /^Round \d+ \d+:\d\d$/), 'the play phase did not start');
  }
}

/** Takes both players out of any match, so the next place starts clean. */
async function leaveMatch(g) {
  for (const p of [g.A, g.B]) {
    if (!(await g.eval(p, `!document.getElementById('arenaHud').hidden`))) continue;
    // In a match the bar is the slim one: Leave match is its own button (the Arena button is the host's only).
    if (!(await g.click(p, '#leaveMatchBtn'))) await arenaPanelOpen(g, p, 'Leave');
    await g.away(p);
    await g.sleep(300);
  }
}

/**
 * Leaves build mode the way a person does: the B key, then the builder's own Close button (Escape never leaves it: build mode
 * holds the side slot). Throws if it is still on afterwards, so a place never starts with the builder in the way.
 */
export async function leaveBuild(g) {
  const on = () => g.shown(g.A, '#builderPanel');
  if (!(await on())) return;
  await g.eval(g.A, `document.activeElement instanceof HTMLElement && document.activeElement.blur()`);
  await g.A.key('KeyB', 'b');
  if (await g.waitGone(g.A, '#builderPanel', 900)) return;
  if (await g.click(g.A, '#builderPanel button', 'Close')) { await g.away(g.A); if (await g.waitGone(g.A, '#builderPanel', 900)) return; }
  need(!(await on()), 'build mode would not turn off (neither the B key nor the builder Close button worked)');
}

/** Every where is entered from anywhere: this undoes whatever the last one left. */
export async function reset(g) {
  await g.B.key('Escape', 'Escape');
  // The studio's first Escape only leaves a field that has focus, so Escape is pressed again, then its own Close button is used.
  for (let i = 0; i < 2 && (await g.shown(g.A, '#studio')); i++) { await g.A.key('Escape', 'Escape'); await g.sleep(300); }
  if (await g.shown(g.A, '#studio')) { await g.click(g.A, '#studio button', 'Close'); await g.away(g.A); await g.sleep(300); }
  if (await g.shown(g.A, '#join')) { await g.click(g.A, '#joinCancel'); await g.sleep(300); }
  await leaveBuild(g);
  await leaveMatch(g);
  for (const id of [...OPEN_ORDER].reverse()) {
    const o = OPENS[id];
    try { if (await o.isOpen(g)) await o.close(g); } catch { /* it will be tried again by the state that needs it */ }
  }
  if (await g.shown(g.A, '#shareStage')) await g.click(g.A, '#callPanel .shareBanner .sharebtn', 'Open');
  if ((await g.modeOf()) === '3d') await g.setMode('2d');
  await g.leaveRoom?.(); // a private room's call panel must not stay open for the next place
  await g.away(g.A);
}

const inRoom = (id) => async (g, mode = '2d') => {
  const r = g.roomCentre(id);
  need(r, `no room "${id}" in this office`);
  await g.parkB(r);
  await g.goA(r.x, r.y);
  if (mode === '3d') await g.setMode('3d');
};

/** The side panels: the panel manager shows one at a time, and build mode holds the side slot, so these refuse to open while building. */
export const SIDE_PANELS = ['status', 'admin', 'arena', 'pets'];

const COMMON = ['notice', 'call', 'share', 'chat', 'people', 'keys', 'status', 'admin', 'arena', 'pets'];

/**
 * The bar's buttons while you are in a match (the slim bar, `body[data-match]`): microphone, camera, Leave match, Arena (the host's only)
 * and Keys. Status, Share, Chat, Desk, Character, Pets, Build and Admin are not there, so a match place offers none of their opens
 * (chat is opened with Enter, the people list with the place chip).
 */
export const SLIM_BAR_BUTTONS = ['micBtn', 'camBtn', 'leaveMatchBtn', 'arenaBtn', 'keysBtn'];

/** Where you can be. `quick` ones are in `--quick`; `opens` is what can be open there (in OPEN_ORDER). */
export const WHERES = [
  {
    id: 'office', label: 'top-down, open office', quick: true, opens: [...COMMON, 'deskCard'],
    async enter(g) { await reset(g); const t = g.openFloor(); await g.parkB(t); await g.goA(t.x, t.y); },
  },
  {
    id: 'desk', label: 'top-down, at your desk', opens: [...COMMON, 'deskLook', 'deskCard'],
    async enter(g) {
      await reset(g);
      await g.parkB();
      need(await g.click(g.A, '#deskBtn'), 'no Desk button');
      await g.sleep(500);
      if (!(await g.waitFor(g.A, '#deskCue', 1500))) { await g.click(g.A, '#deskBtn'); await g.waitFor(g.A, '#deskCue', 3000); }
      need(await g.shown(g.A, '#deskCue'), 'the Desk button did not take A to a desk');
    },
  },
  { id: 'private', label: 'top-down, in a private room', opens: COMMON, async enter(g) { await reset(g); await inRoom('meet-a')(g); } },
  { id: 'music', label: 'top-down, in the music room', opens: [...COMMON, 'music'], async enter(g) { await reset(g); await inRoom('kitchen')(g); } },
  { id: 'pointing', label: 'top-down, in the Pointing room', opens: [...COMMON, 'pointing'], async enter(g) { await reset(g); await inRoom('meet-b')(g); } },
  { id: 'fp-pointing', label: 'first person, in the Pointing room', opens: [...COMMON, 'pointing'], async enter(g) { await reset(g); await inRoom('meet-b')(g, '3d'); } },
  { id: 'fp-office', label: 'first person, open office', quick: true, opens: COMMON, async enter(g) { await reset(g); const t = g.openFloor(); await g.parkB(t); await g.goA(t.x, t.y); await g.setMode('3d'); } },
  { id: 'fp-private', label: 'first person, in a private room', opens: COMMON, async enter(g) { await reset(g); await inRoom('meet-a')(g, '3d'); } },
  {
    id: 'build', label: 'build mode', opens: ['notice', 'chat', 'people', 'keys', ...SIDE_PANELS], refuses: [...SIDE_PANELS, 'keys'],
    async enter(g) {
      await reset(g);
      await g.parkB();
      need(await g.click(g.A, '#buildBtn'), 'no Build button (A cannot build)');
      need(await g.waitFor(g.A, '#builderPanel', 2000), 'the builder panel did not open');
    },
  },
  {
    id: 'studio', label: 'furniture studio', opens: ['notice'],
    async enter(g) {
      await reset(g);
      await g.parkB();
      need(await g.click(g.A, '#buildBtn'), 'no Build button (A cannot build)');
      need(await g.waitFor(g.A, '#builderPanel', 2000), 'the builder panel did not open');
      need(await g.click(g.A, '#builderPanel button', 'New item'), 'no New item button in the builder');
      need(await g.waitFor(g.A, '#studio', 2500), 'the studio did not open');
    },
  },
  {
    id: 'character', label: 'Character screen', phone: true, opens: ['notice'],
    async enter(g) {
      await reset(g);
      await g.parkB();
      need(await g.click(g.A, '#characterBtn'), 'no Character button');
      need(await g.waitFor(g.A, '#join', 2500), 'the Character screen did not open');
    },
  },
  {
    id: 'match-lobby', label: 'match, waiting room', group: 'match', slim: true, quick: true, opens: ['notice', 'chat', 'people', 'keys', 'arena', 'board'],
    async enter(g) { await reset(g); await ensurePhase(g, 'lobby'); },
    live: (g) => phaseIs(g, /Waiting/),
  },
  {
    id: 'match-buy', label: 'match, buy phase', group: 'match', slim: true, quick: true, opens: ['notice', 'people', 'keys', 'arena', 'shop', 'board'],
    async enter(g) {
      // Buy comes back only with the next round (after a 120 s play phase): from any other phase, start a new match (about 5 s).
      if (!(await phaseIs(g, /Buy|Waiting/))) await leaveMatch(g);
      await ensurePhase(g, 'buy');
    },
    live: (g) => phaseIs(g, /Buy/),
  },
  {
    id: 'match-play', label: 'match, play phase', group: 'match', slim: true, quick: true, opens: ['notice', 'chat', 'people', 'keys', 'arena', 'board'],
    async enter(g) { await ensurePhase(g, 'play'); },
    live: (g) => phaseIs(g, /^Round \d+ \d+:\d\d$/),
  },
  {
    id: 'share-large', label: 'your share open large, with ink', opens: ['notice', 'chat', 'people', 'keys', 'status', 'admin', 'arena', 'pets'],
    async enter(g) {
      await reset(g);
      const t = g.openFloor();
      await g.goA(t.x, t.y);
      await OPENS.share.open(g);
      await openLargeShare(g);
      await g.click(g.A, '#shareStage button[title="Draw on this screen"]');
      await g.away(g.A);
    },
  },
];

const OPEN_SHARE_BUTTON = '#callPanel .shareBanner .sharebtn';

/**
 * Opens the large view of your own share from the call panel. The panel is still changing size for a moment after the share starts
 * (the self tile gets its share mark, the banner settles), and a click on a moving Open button can miss. So it waits for the mark
 * and for the button's box to hold still, clicks, and clicks once more if the large share did not open, saying so as a MINOR finding.
 */
export async function openLargeShare(g) {
  await g.waitFor(g.A, () => !!document.querySelector('#callPanel .tile:has(video.self) .sharemark:not([hidden])'), 4000);
  const read = () => g.eval(g.A, () => {
    const r = [...document.querySelectorAll('#callPanel .shareBanner .sharebtn')].find((b) => b.textContent.trim() === 'Open')?.getBoundingClientRect();
    return r && r.width > 0 ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null;
  });
  let prev = null, same = 0;
  for (let i = 0; i < 30 && same < 2; i++) {
    const box = await read();
    const key = box ? JSON.stringify(box) : null;
    same = key !== null && key === prev ? same + 1 : 0;
    prev = key;
    if (same < 2) await g.sleep(80);
  }
  need(prev !== null, 'no Open button on the share banner');
  for (const attempt of [1, 2]) {
    if (await g.click(g.A, OPEN_SHARE_BUTTON, 'Open') && await g.waitFor(g.A, '#shareStage', attempt === 1 ? 1500 : 2500)) {
      if (attempt === 2) g.flag({ level: 'MINOR', rule: 'second-click', a: 'share-large', text: 'share-large needed a second click on Open' });
      return;
    }
  }
  need(false, 'the large share did not open after a second click');
}

/**
 * The pieces that are meant to overlap, with a reason each (`[a, b, why, { when }?]`). Ids are the sweep's piece ids.
 * With `{ when: '<selector>' }` the entry applies only in a state where that selector matches (the page flags the case itself).
 * Only overlaps a person has decided are right go here.
 */
export const INTENDED = [
  ['#arenaHud>#ahCross', '#lockHint', 'until the mouse is captured the hint replaces aiming'],
  ['#arenaHud>#ahCross', '#arenaBoard', 'the scoreboard is held open with K on purpose; aiming waits while it is held'],
  ['notice#*', '#jamCard', 'with too little room above the music card, notices draw over it, as before the HUD zones, so a notice is never cut off'],
  // The Pointing board fills the page and covers the chat, the people list and the room label on purpose; notices stay above it
  // (specs/015-pointing-room/research.md R11, contracts/ui-behavior.md "Opening and closing").
  ['#pointingBoard', '#people', 'the board covers the people list, which is inert while the board is open'],
  ['#pointingBoard', '#chat', 'the board covers the chat, which is inert while the board is open'],
  ['#pointingBoard', 'mapLabel', 'the board covers the top-down room label drawn on the canvas'],
  ['#pointingBoard', 'notice#*', 'notices stay on top of the board so they are never hidden'],
  ['#deskCard', '#callPanel', 'a desk card opened while a large share leaves less than 300 px under the call panel sits over it on purpose; short-lived, closes with Esc', { when: 'body[data-centre-over]' }],
];

/** Of these opens, the ones this place does not let open (build mode holds the side slot, so the side panels refuse). */
export function refusedOpens(where, ids) {
  return ids.filter((id) => (where.refuses ?? []).includes(id));
}

const sameTile = (t, p) => t.x === Math.floor(p.x) && t.y === Math.floor(p.y);

/** The desk whose tiles include the tile of this position, or null. */
export function deskUnder(world, p) {
  return world.desks.find((d) => d.tiles.some((t) => sameTile(t, p))) ?? null;
}

/**
 * Whether the server would put B in one conversation with A (shared/proximity.ts, read-only): inside a cubicle pod's desk only the
 * same desk shares a conversation; on the open floor B must be within talking range and not seated in the same ambient pod as A
 * (neighbours seated in one pod only overhear each other).
 */
export function inSameTalk(world, p, q, range = 2.6) {
  const da = deskUnder(world, p), db = deskUnder(world, q);
  const cubicle = (d) => d && world.pods.find((x) => x.id === d.podId)?.mode === 'cubicle';
  if (cubicle(da) || cubicle(db)) return !!da && da === db;
  if (da && db && da.podId === db.podId) return false;
  return Math.hypot(p.x - q.x, p.y - q.y) <= range;
}

/**
 * Tiles (x+.5, y+.5, nearest first) where B can stand to be in A's conversation: at a desk of a cubicle pod, another tile of the
 * same desk; at a desk of an ambient pod, the open floor within talking range (never a desk tile of that pod); elsewhere, near A.
 */
export function spotsNear(world, p, range = 2.6) {
  const here = { x: Math.floor(p.x), y: Math.floor(p.y) };
  const walkable = (t) => t.x >= 0 && t.y >= 0 && t.x < world.w && t.y < world.h && !world.block[t.y * world.w + t.x];
  const out = [];
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
    const t = { x: here.x + dx, y: here.y + dy };
    if (!(dx || dy) || !walkable(t)) continue;
    const c = { x: t.x + 0.5, y: t.y + 0.5 };
    if (!inSameTalk(world, p, c, range)) continue;
    out.push({ ...c, d: Math.hypot(c.x - p.x, c.y - p.y) });
  }
  return out.sort((m, n) => m.d - n.d);
}

/**
 * The states to walk in one where: it alone, each open alone, then each pair (in table order, so the walk toggles as little as it can).
 * An open that needs another (the share needs the call) brings it along, so that pair is the single state already.
 */
export function statesFor(where, only = []) {
  const ids = OPEN_ORDER.filter((id) => where.opens.includes(id));
  const named = only.filter((id) => OPENS[id]);
  const wanted = (id) => !named.length || named.includes(id);
  const redundant = (a, b) => (OPENS[b].needs ?? []).includes(a) || (OPENS[a].needs ?? []).includes(b)
    // Two things the place refuses are listed once each under "Cannot be open together"; their pair adds nothing.
    || (refusedOpens(where, [a, b]).length === 2);
  const states = [{ id: 'none', opens: [] }];
  ids.forEach((a, i) => {
    if (wanted(a)) states.push({ id: a, opens: [a] });
    for (const b of ids.slice(i + 1)) {
      if (redundant(a, b) || !(wanted(a) || wanted(b))) continue;
      states.push({ id: `${a}+${b}`, opens: [a, b] });
    }
  });
  // A timed place (a match phase) ends on its own clock: singles first, so the important states land in its first seconds.
  return where.live ? states.map((st, i) => [st, i]).sort((x, y) => x[0].opens.length - y[0].opens.length || x[1] - y[1]).map((x) => x[0]) : states;
}

/** Window sizes: the quick run, the full run, and the phone size the full run adds for places marked `phone` (the join screen). */
export const QUICK_SIZES = [[1280, 720], [1024, 768]];
export const FULL_SIZES = [...QUICK_SIZES, [1440, 900], [1920, 1080], [900, 700], [1280, 600]];
export const PHONE_SIZE = [390, 844];

/** The window sizes a place is measured at: the run's sizes, plus the phone size for a `phone` place in a full run. */
export function sizesFor(where, full) {
  const base = full ? FULL_SIZES : QUICK_SIZES;
  return full && where.phone ? [...base, PHONE_SIZE] : base;
}

/** The wheres a `--only` list selects: by where id or group; with none of those named, the quick set (or all with `all`). */
export function selectWheres(only, all) {
  const named = WHERES.filter((w) => only.includes(w.id) || (w.group && only.includes(w.group)));
  if (named.length) return named;
  return all ? WHERES : WHERES.filter((w) => w.quick);
}
