import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { FULL_SIZES, INTENDED, OPENS, OPEN_ORDER, PHONE_SIZE, QUICK_SIZES, SIDE_PANELS, SLIM_BAR_BUTTONS, WHERES, deskUnder, inSameTalk, leaveBuild, openLargeShare, refusedOpens, selectWheres, sizesFor, spotsNear, statesFor } from '../../tools/e2e/ui-states.mjs';
import { isIntended } from '../../tools/e2e/ui-rules.mjs';

describe('the UI sweep state table', () => {
  it('lists every open in the walking order, once', () => {
    expect([...OPEN_ORDER].sort()).toEqual(Object.keys(OPENS).sort());
    expect(new Set(OPEN_ORDER).size).toBe(OPEN_ORDER.length);
  });

  it('gives every open a way in, a way out and a way to tell it is open', () => {
    for (const [id, o] of Object.entries(OPENS)) {
      expect(typeof o.open, id).toBe('function');
      expect(typeof o.close, id).toBe('function');
      expect(typeof o.isOpen, id).toBe('function');
      expect(o.probe.sel, id).toBeTruthy();
    }
  });

  it('only lets a place offer opens that exist, and has a unique id and a way in for each place', () => {
    const ids = WHERES.map((w) => w.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const w of WHERES) {
      expect(typeof w.enter, w.id).toBe('function');
      for (const o of w.opens) expect(OPENS[o as keyof typeof OPENS], `${w.id} → ${o}`).toBeDefined();
    }
  });

  it('lists intended overlaps with a reason each, between two pieces the sweep knows', () => {
    const root = path.resolve(__dirname, '../..');
    const ids = (file: string) => new Set([...fs.readFileSync(path.join(root, file), 'utf8').matchAll(/id="([A-Za-z][\w-]*)"/g)].map((m) => m[1]));
    const page = ids('index.html');
    const arena = ids('src/arena/hud.ts');
    const known = (id: string) =>
      id.startsWith('#arenaHud>#') ? arena.has(id.slice('#arenaHud>#'.length)) : id.startsWith('#') ? page.has(id.slice(1)) : /^notice#(\d+|\*)$|^minimap$|^mapLabel$/.test(id);
    expect(INTENDED.length).toBeGreaterThanOrEqual(2);
    for (const [a, b, why] of INTENDED) {
      expect(known(a), a).toBe(true);
      expect(known(b), b).toBe(true);
      expect(a).not.toBe(b);
      expect(typeof why === 'string' && why.length > 10, `${a}|${b} reason`).toBe(true);
    }
    const pairs = INTENDED.map(([a, b]) => [a, b].sort().join('|'));
    expect(pairs).toContain('#arenaHud>#ahCross|#lockHint');
    expect(pairs).toContain('#arenaBoard|#arenaHud>#ahCross');
    expect(pairs).toContain('#jamCard|notice#*');
  });

  it('records the Pointing board over the people list, the chat and the map label, and notices over the board', () => {
    for (const under of ['#people', '#chat', 'mapLabel']) {
      expect(isIntended(INTENDED, '#pointingBoard', under), under).toBe(true);
      expect(isIntended(INTENDED, under, '#pointingBoard'), under).toBe(true);
    }
    expect(isIntended(INTENDED, 'notice#3', '#pointingBoard')).toBe(true);
    expect(isIntended(INTENDED, '#pointingBoard', 'notice#12')).toBe(true);
    expect(isIntended(INTENDED, '#pointingBoard', '#callPanel')).toBe(false);
    expect(isIntended(INTENDED, '#pointingBoard', '#keysCard')).toBe(false);
  });

  it('accepts a desk card over the call panel only while the page flags it', () => {
    const e = INTENDED.find(([a, b]) => [a, b].sort().join('|') === '#callPanel|#deskCard');
    expect(e).toBeDefined();
    const [a, b, why, opts] = e!;
    expect(typeof why === 'string' && why.length > 10).toBe(true);
    const page = fs.readFileSync(path.resolve(__dirname, '../../index.html'), 'utf8');
    for (const id of [a, b]) expect(page.includes(`id="${id.slice(1)}"`), id).toBe(true);
    expect(opts).toEqual({ when: 'body[data-centre-over]' });
    expect(isIntended(INTENDED, '#deskCard', '#callPanel')).toBe(false);
    expect(isIntended(INTENDED, '#deskCard', '#callPanel', ['body[data-centre-over]'])).toBe(true);
  });

  it('matches any notice number for the notice-over-music-card pair, in either order, and nothing else', () => {
    expect(isIntended(INTENDED, 'notice#1', '#jamCard')).toBe(true);
    expect(isIntended(INTENDED, '#jamCard', 'notice#12')).toBe(true);
    expect(isIntended(INTENDED, 'notice#1', '#chat')).toBe(false);
    expect(isIntended(INTENDED, 'noticeboard#1', '#jamCard')).toBe(false);
    expect(isIntended(INTENDED, 'notice#x', '#jamCard')).toBe(false);
  });

  it('walks a place alone, then each open, then each pair, in order', () => {
    const where = { id: 't', label: 't', opens: ['status', 'admin', 'pets'], enter: async () => {} };
    expect(statesFor(where).map((s) => s.id)).toEqual(['none', 'status', 'status+admin', 'status+pets', 'admin', 'admin+pets', 'pets']);
  });

  it('walks a timed place singles first, so the important states come before the phase ends', () => {
    const where = { id: 't', label: 't', opens: ['status', 'admin', 'pets'], enter: async () => {}, live: async () => true };
    expect(statesFor(where).map((s) => s.id)).toEqual(['none', 'status', 'admin', 'pets', 'status+admin', 'status+pets', 'admin+pets']);
  });

  it('does not walk the pair of a share and the call it needs', () => {
    const ids = statesFor({ id: 't', label: 't', opens: ['call', 'share', 'status'], enter: async () => {} }).map((s) => s.id);
    expect(ids).toContain('share');
    expect(ids).not.toContain('call+share');
  });

  it('narrows to the opens named, with every other open as their partner', () => {
    const ids = statesFor({ id: 't', label: 't', opens: ['status', 'admin', 'pets'], enter: async () => {} }, ['admin']).map((s) => s.id);
    expect(ids).toEqual(['none', 'status+admin', 'admin', 'admin+pets']);
  });

  it('picks the quick places by default, all with --full, and a named place or group alone', () => {
    expect(selectWheres([], false).every((w) => w.quick)).toBe(true);
    expect(selectWheres([], true)).toHaveLength(WHERES.length);
    expect(selectWheres(['match'], false).map((w) => w.id)).toEqual(['match-lobby', 'match-buy', 'match-play']);
    expect(selectWheres(['fp-office', 'status'], false).map((w) => w.id)).toEqual(['fp-office']);
    expect(selectWheres(['arena'], false).every((w) => w.quick)).toBe(true);
  });

  it('measures the Character screen at a phone size too, with --full only, and no other place', () => {
    expect(PHONE_SIZE).toEqual([390, 844]);
    expect(QUICK_SIZES).toEqual([[1280, 720], [1024, 768]]);
    expect(FULL_SIZES).toEqual([[1280, 720], [1024, 768], [1440, 900], [1920, 1080], [900, 700], [1280, 600]]);
    const character = WHERES.find((w) => w.id === 'character')!;
    expect(sizesFor(character, true)).toEqual([...FULL_SIZES, PHONE_SIZE]);
    expect(sizesFor(character, false)).toEqual(QUICK_SIZES);
    for (const w of WHERES.filter((x) => x.id !== 'character')) {
      expect(sizesFor(w, true), w.id).toEqual(FULL_SIZES);
      expect(sizesFor(w, false), w.id).toEqual(QUICK_SIZES);
    }
    expect(selectWheres(['character'], true).map((w) => w.id)).toEqual(['character']);
  });

  it('covers the places the sweep is for: top-down, first person, a match, the studio and the Character screen', () => {
    const ids = WHERES.map((w) => w.id);
    for (const id of ['office', 'desk', 'private', 'music', 'pointing', 'fp-office', 'fp-private', 'fp-pointing', 'build', 'studio', 'character', 'match-lobby', 'match-buy', 'match-play', 'share-large']) expect(ids).toContain(id);
  });
});

describe('the UI sweep and the new bar', () => {
  const root = path.resolve(__dirname, '../..');
  const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

  it('opens the place chip\'s people list and the Keys card, both as real opens', () => {
    expect(OPEN_ORDER).toContain('people');
    expect(OPEN_ORDER).toContain('keys');
    expect(OPENS.people.probe.sel).toBe('#people');
    expect(OPENS.keys.probe.sel).toBe('#keysCard');
    for (const w of WHERES.filter((x) => !x.slim && x.id !== 'studio' && x.id !== 'character')) expect(w.opens, w.id).toContain('keys');
  });

  it('only names ids and buttons that the page has', () => {
    const ids = new Set([...page.matchAll(/id="([A-Za-z][\w-]*)"/g)].map((m) => m[1]));
    for (const id of ['bar', 'placeChip', 'people', 'minimap', 'keysCard', 'keysBtn', 'shareBtn', 'chatBtn', 'leaveMatchBtn', 'viewToggle', 'hintLine']) expect(ids.has(id), id).toBe(true);
    for (const b of SLIM_BAR_BUTTONS) expect(ids.has(b), b).toBe(true);
    for (const o of Object.values(OPENS)) if (o.button) expect(ids.has(o.button.slice(1)), o.button).toBe(true);
  });

  it('offers no open in the slim match bar whose button is not in it', () => {
    const slim = WHERES.filter((w) => w.slim);
    expect(slim.map((w) => w.id)).toEqual(['match-lobby', 'match-buy', 'match-play']);
    for (const w of slim) {
      for (const id of w.opens) {
        const button = OPENS[id].button;
        if (button) expect(SLIM_BAR_BUTTONS, `${w.id} → ${id}`).toContain(button.slice(1));
      }
    }
    expect(SLIM_BAR_BUTTONS).toEqual(['micBtn', 'camBtn', 'leaveMatchBtn', 'arenaBtn', 'keysBtn']);
  });

  it('has the Share open click the bar\'s Share screen button, not a button in the call panel', () => {
    expect(OPENS.share.button).toBe('#shareBtn');
  });
});

describe('the UI sweep and panels that cannot open together', () => {
  it('build mode holds the side slot: the side panels are listed as refused there, not as unreachable', () => {
    const build = WHERES.find((w) => w.id === 'build')!;
    expect(refusedOpens(build, ['notice', 'status', 'admin', 'arena', 'pets', 'chat'])).toEqual(['status', 'admin', 'arena', 'pets']);
    expect(refusedOpens(WHERES.find((w) => w.id === 'office')!, ['status', 'pets'])).toEqual([]);
    for (const id of SIDE_PANELS) expect(build.opens).toContain(id);
  });

  it('build mode refuses the Keys button too, like the side panels', () => {
    const build = WHERES.find((w) => w.id === 'build')!;
    expect(build.opens).toContain('keys');
    expect(refusedOpens(build, ['keys', 'notice', 'people'])).toEqual(['keys']);
    expect(refusedOpens(WHERES.find((w) => w.id === 'office')!, ['keys'])).toEqual([]);
  });

  it('does not walk the pair of two refused opens, but keeps each alone and each with something else', () => {
    const build = WHERES.find((w) => w.id === 'build')!;
    const ids = statesFor(build).map((s) => s.id);
    expect(ids).toContain('status');
    expect(ids).toContain('notice+status');
    expect(ids).not.toContain('status+admin');
    expect(ids).not.toContain('arena+pets');
  });

  it('turns build mode off before the next place (reset calls leaveBuild)', async () => {
    const calls: string[] = [];
    let builder = true;
    const g: any = {
      A: { key: async (code: string) => { calls.push(code); if (code === 'KeyB') builder = false; } },
      B: { key: async () => {} },
      shown: async (_p: unknown, sel: string) => sel === '#builderPanel' && builder,
      waitGone: async () => !builder,
      click: async () => false, eval: async () => undefined, away: async () => {}, sleep: async () => {},
    };
    await leaveBuild(g);
    expect(calls).toEqual(['KeyB']);
    expect(builder).toBe(false);
  });

  it('falls back to the builder Close button, and says so if build mode stays on', async () => {
    let builder = true;
    const clicked: string[] = [];
    const base: any = {
      A: { key: async () => {} },
      shown: async () => builder,
      waitGone: async () => !builder,
      eval: async () => undefined, away: async () => {},
    };
    await leaveBuild({ ...base, click: async (_p: unknown, sel: string, text?: string) => { clicked.push(`${sel}|${text}`); builder = false; return true; } });
    expect(clicked).toEqual(['#builderPanel button|Close']);
    builder = true;
    await expect(leaveBuild({ ...base, click: async () => false })).rejects.toThrow(/build mode would not turn off/);
  });
});

describe('the UI sweep puts B in the same conversation as A at a desk', () => {
  const tiles = (x0: number, y0: number) => [0, 1, 2].flatMap((dy) => [0, 1, 2].map((dx) => ({ x: x0 + dx, y: y0 + dy })));
  const world = (mode: 'ambient' | 'cubicle') => ({
    w: 20, h: 12, block: new Uint8Array(20 * 12),
    pods: [{ id: 'p1', mode }],
    desks: [{ id: 'd1', podId: 'p1', seat: { x: 3, y: 3 }, tiles: tiles(2, 2) }, { id: 'd2', podId: 'p1', seat: { x: 7, y: 3 }, tiles: tiles(6, 2) }],
  });
  const seatA = { x: 3.5, y: 3.5 };

  it('does not count a neighbour seated in the same ambient pod, but counts someone on the floor nearby', () => {
    const w = world('ambient');
    expect(inSameTalk(w, seatA, { x: 7.5, y: 3.5 })).toBe(false);
    expect(inSameTalk(w, seatA, { x: 3.5, y: 6.5 })).toBe(false); // too far (3 tiles)
    expect(inSameTalk(w, seatA, { x: 3.5, y: 5.5 })).toBe(true);
  });

  it('picks spots off the desk tiles around an ambient desk, nearest first', () => {
    const w = world('ambient');
    const spots = spotsNear(w, seatA);
    expect(spots.length).toBeGreaterThan(0);
    for (const s of spots) expect(deskUnder(w, s), `${s.x},${s.y}`).toBeNull();
    expect(spots.every((s, i) => i === 0 || spots[i - 1].d <= s.d)).toBe(true);
  });

  it('picks another tile of the same desk in a cubicle pod, never the next desk', () => {
    const w = world('cubicle');
    const spots = spotsNear(w, seatA);
    expect(spots.length).toBeGreaterThan(0);
    for (const s of spots) expect(deskUnder(w, s)?.id).toBe('d1');
    expect(inSameTalk(w, seatA, { x: 7.5, y: 3.5 })).toBe(false);
  });

  it('keeps the plain distance rule away from desks', () => {
    const w = world('ambient');
    expect(inSameTalk(w, { x: 12.5, y: 8.5 }, { x: 14.5, y: 8.5 })).toBe(true);
    expect(inSameTalk(w, { x: 12.5, y: 8.5 }, { x: 16.5, y: 8.5 })).toBe(false);
    expect(spotsNear(w, { x: 12.5, y: 8.5 })[0].d).toBeLessThan(1.5);
  });
});

describe('the large share state', () => {
  /** A fake helper: the share mark is there, the Open box settles after `settle` samples, and the large share opens on click number `opensOn` (0 = never). */
  function fake(opts: { settle?: number; opensOn?: number } = {}) {
    const { settle = 3, opensOn = 1 } = opts;
    const log: string[] = [];
    let samples = 0, clicks = 0, stageOpen = false;
    const g = {
      A: { name: 'A' },
      async sleep() { log.push('sleep'); },
      async waitFor(_p: unknown, what: unknown) {
        if (typeof what === 'string' && what === '#shareStage') { log.push('wait:stage'); return stageOpen; }
        log.push('wait:mark');
        return true;
      },
      async eval() {
        samples++;
        log.push('box');
        return { x: 10, y: samples < settle ? 40 - samples : 38, w: 60, h: 24 };
      },
      async click(_p: unknown, sel: string, text?: string) {
        clicks++;
        log.push(`click:${sel}:${text ?? ''}`);
        if (clicks === opensOn) stageOpen = true;
        return true;
      },
      flag: vi.fn(),
    };
    return { g, log };
  }

  it('waits for the self tile share mark and a steady Open button before it clicks', async () => {
    const { g, log } = fake({ settle: 4 });
    await openLargeShare(g);
    const click = log.findIndex((l) => l.startsWith('click:'));
    expect(log.indexOf('wait:mark')).toBeGreaterThanOrEqual(0);
    expect(log.indexOf('wait:mark')).toBeLessThan(click);
    expect(log.slice(0, click).filter((l) => l === 'box').length).toBeGreaterThanOrEqual(4);
    expect(log[click]).toBe('click:#callPanel .shareBanner .sharebtn:Open');
    expect(g.flag).not.toHaveBeenCalled();
  });

  it('clicks Open a second time when the first did nothing, says so once as a MINOR finding, and goes on', async () => {
    const { g, log } = fake({ opensOn: 2 });
    await expect(openLargeShare(g)).resolves.toBeUndefined();
    expect(log.filter((l) => l.startsWith('click:'))).toHaveLength(2);
    expect(g.flag).toHaveBeenCalledTimes(1);
    expect(g.flag.mock.calls[0][0]).toMatchObject({ level: 'MINOR', text: 'share-large needed a second click on Open' });
  });

  it('stops with a plain reason when two clicks did not open it', async () => {
    const { g, log } = fake({ opensOn: 0 });
    await expect(openLargeShare(g)).rejects.toThrow('the large share did not open after a second click');
    expect(log.filter((l) => l.startsWith('click:'))).toHaveLength(2);
  });

  it('does not click or flag when there is no Open button to settle', async () => {
    const { g, log } = fake();
    (g as { eval: () => Promise<unknown> }).eval = async () => null;
    await expect(openLargeShare(g)).rejects.toThrow('no Open button on the share banner');
    expect(log.some((l) => l.startsWith('click:'))).toBe(false);
    expect(g.flag).not.toHaveBeenCalled();
  });
});
