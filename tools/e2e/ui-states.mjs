// The state table of the UI sweep: where a person can be (WHERES) and what can be open there (OPENS), how each is reached with
// real clicks and keys, and which overlaps are meant. `g` is the sweep's helper (two players, A measured and B helping).
// A state that cannot be reached throws `Unreachable`; the sweep reports it and goes on.

export class Unreachable extends Error {}
const need = (ok, why) => { if (!ok) throw new Unreachable(why); };

/** The order opens are tried in. Things that need the helper player (a notice, a call, a share, chat lines) come first so they are
 *  set up once per round of pairs instead of once per pair. */
export const OPEN_ORDER = ['notice', 'call', 'share', 'chat', 'music', 'status', 'admin', 'arena', 'pets', 'deskLook', 'deskCard', 'shop', 'board'];

const toggleButton = (button, panel) => ({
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
    probe: { sel: '#callPanel .shareBanner' },
    isOpen: (g) => g.shown(g.A, '#callPanel .shareBanner'),
    needs: ['call'],
    async open(g) {
      await OPENS.call.open(g);
      need(await g.click(g.A, '#callPanel .sharebtn', 'Share screen'), 'no Share screen button');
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
      let ok = false;
      for (const text of ['Ring', 'Wave']) {
        if (await g.click(g.B, '#people .acts button', text)) {
          await g.away(g.B);
          if (await g.waitFor(g.A, '#notices .notice button', 2500)) { ok = true; break; }
        }
      }
      need(ok, 'B could not ring or wave at A (no button, or the server said no)');
    },
    async close(g) {
      for (let i = 0; i < 4 && (await g.shown(g.A, '#notices .notice button')); i++) { await g.click(g.A, '#notices .notice button:last-of-type'); await g.sleep(120); }
      await g.away(g.A);
    },
  },

  chat: {
    label: 'Long chat log (12 lines)',
    probe: { sel: '#chatLog > div', min: CHAT_LINES },
    isOpen: (g) => g.eval(g.A, `document.querySelectorAll('#chatLog > div').length >= ${CHAT_LINES}`),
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
    },
    // A person cannot empty the log (a reload does); the sweep empties it so the next state starts with a short one.
    async close(g) { await g.eval(g.A, `document.getElementById('chatLog').replaceChildren()`); },
  },

  shop: {
    label: 'Arena shop',
    probe: { sel: '#arenaShop' },
    isOpen: (g) => g.shown(g.A, '#arenaShop'),
    async open(g) {
      need(await g.eval(g.A, `/Buy/.test(document.getElementById('ahPhase')?.textContent ?? '')`), 'the shop only opens in the buy phase');
      await g.A.key('KeyB', 'b');
      need(await g.waitFor(g.A, '#arenaShop', 1200), 'the B key did not open the shop');
    },
    async close(g) { if (await g.shown(g.A, '#arenaShop')) { await g.A.key('Escape', 'Escape'); await g.waitGone(g.A, '#arenaShop', 800); } },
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

const phaseIs = (g, re) => g.eval(g.A, `${re}.test(document.getElementById('ahPhase')?.textContent ?? '')`);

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
    need(await phaseIs(g, /Round \d+ · \d/), 'the play phase did not start');
  }
}

/** Takes both players out of any match, so the next place starts clean. */
async function leaveMatch(g) {
  for (const p of [g.A, g.B]) {
    if (!(await g.eval(p, `!document.getElementById('arenaHud').hidden`))) continue;
    await arenaPanelOpen(g, p, 'Leave');
    await g.sleep(300);
  }
}

/** Every where is entered from anywhere: this undoes whatever the last one left. */
export async function reset(g) {
  await g.B.key('Escape', 'Escape');
  if (await g.shown(g.A, '#studio')) { await g.A.key('Escape', 'Escape'); await g.sleep(300); }
  if (await g.shown(g.A, '#join')) { await g.click(g.A, '#joinCancel'); await g.sleep(300); }
  if (await g.shown(g.A, '#builderPanel')) { await g.click(g.A, '#buildBtn'); await g.sleep(250); }
  await leaveMatch(g);
  for (const id of [...OPEN_ORDER].reverse()) {
    const o = OPENS[id];
    try { if (await o.isOpen(g)) await o.close(g); } catch { /* it will be tried again by the state that needs it */ }
  }
  if (await g.shown(g.A, '#shareStage')) await g.click(g.A, '#callPanel .shareBanner .sharebtn', 'Open');
  if ((await g.modeOf()) === '3d') await g.setMode('2d');
  await g.away(g.A);
}

const inRoom = (id) => async (g, mode = '2d') => {
  const r = g.roomCentre(id);
  need(r, `no room "${id}" in this office`);
  await g.parkB(r);
  await g.goA(r.x, r.y);
  if (mode === '3d') await g.setMode('3d');
};

const COMMON = ['notice', 'call', 'share', 'chat', 'status', 'admin', 'arena', 'pets'];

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
  { id: 'fp-office', label: 'first person, open office', quick: true, opens: COMMON, async enter(g) { await reset(g); const t = g.openFloor(); await g.parkB(t); await g.goA(t.x, t.y); await g.setMode('3d'); } },
  { id: 'fp-private', label: 'first person, in a private room', opens: COMMON, async enter(g) { await reset(g); await inRoom('meet-a')(g, '3d'); } },
  {
    id: 'build', label: 'build mode', opens: ['notice', 'chat', 'status', 'admin', 'arena', 'pets'],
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
    id: 'character', label: 'Character screen', opens: ['notice'],
    async enter(g) {
      await reset(g);
      await g.parkB();
      need(await g.click(g.A, '#characterBtn'), 'no Character button');
      need(await g.waitFor(g.A, '#join', 2500), 'the Character screen did not open');
    },
  },
  {
    id: 'match-lobby', label: 'match, waiting room', group: 'match', quick: true, opens: ['notice', 'chat', 'status', 'admin', 'arena', 'pets', 'board'],
    async enter(g) { await reset(g); await ensurePhase(g, 'lobby'); },
    live: (g) => phaseIs(g, /Waiting/),
  },
  {
    id: 'match-buy', label: 'match, buy phase', group: 'match', quick: true, opens: ['notice', 'status', 'arena', 'shop', 'board'],
    async enter(g) {
      // Buy comes back only with the next round (after a 120 s play phase): from any other phase, start a new match (about 5 s).
      if (!(await phaseIs(g, /Buy|Waiting/))) await leaveMatch(g);
      await ensurePhase(g, 'buy');
    },
    live: (g) => phaseIs(g, /Buy/),
  },
  {
    id: 'match-play', label: 'match, play phase', group: 'match', quick: true, opens: ['notice', 'chat', 'status', 'admin', 'arena', 'pets', 'board'],
    async enter(g) { await ensurePhase(g, 'play'); },
    live: (g) => phaseIs(g, /Round \d+ · \d/),
  },
  {
    id: 'share-large', label: 'your share open large, with ink', opens: ['notice', 'chat', 'status', 'admin', 'arena', 'pets'],
    async enter(g) {
      await reset(g);
      const t = g.openFloor();
      await g.goA(t.x, t.y);
      await OPENS.share.open(g);
      need(await g.click(g.A, '#callPanel .shareBanner .sharebtn', 'Open'), 'no Open button on the share banner');
      need(await g.waitFor(g.A, '#shareStage', 2500), 'the large share did not open');
      await g.click(g.A, '#shareStage button[title="Draw on this screen"]');
      await g.away(g.A);
    },
  },
];

/**
 * The pieces that are meant to overlap, with a reason each (`[a, b, why]`). Ids are the sweep's piece ids.
 * Empty on purpose until a person has decided an overlap is right.
 */
export const INTENDED = [];

/**
 * The states to walk in one where: it alone, each open alone, then each pair (in table order, so the walk toggles as little as it can).
 * An open that needs another (the share needs the call) brings it along, so that pair is the single state already.
 */
export function statesFor(where, only = []) {
  const ids = OPEN_ORDER.filter((id) => where.opens.includes(id));
  const named = only.filter((id) => OPENS[id]);
  const wanted = (id) => !named.length || named.includes(id);
  const redundant = (a, b) => (OPENS[b].needs ?? []).includes(a) || (OPENS[a].needs ?? []).includes(b);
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

/** The wheres a `--only` list selects: by where id or group; with none of those named, the quick set (or all with `all`). */
export function selectWheres(only, all) {
  const named = WHERES.filter((w) => only.includes(w.id) || (w.group && only.includes(w.group)));
  if (named.length) return named;
  return all ? WHERES : WHERES.filter((w) => w.quick);
}
