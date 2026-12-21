import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_POLICY,
  EMPTY_SLOTS,
  barButtons,
  closeCentre,
  closeSide,
  escCentre,
  escTarget,
  focusTarget,
  matchEntry,
  openCentre,
  openSide,
  sideWithoutOpener,
  visibleCentre,
  type BarButtonId,
  type BarContext,
  type EscContext,
  type SideId,
  type SlotState,
} from '../../src/hudSlots';

const PLAIN: SideId[] = ['status', 'admin', 'arena', 'pets', 'keys'];
const NO_CTX: EscContext = { typing: false, penDown: false, largeShare: false, petMenu: false };

function withSide(side: SideId | null): SlotState {
  return { ...EMPTY_SLOTS, side };
}

describe('side slot', () => {
  it('Status then Arena: Arena owns, Status is closed', () => {
    const a = openSide(EMPTY_SLOTS, 'status');
    expect(a.ok).toBe(true);
    expect(a.state.side).toBe('status');
    expect(a.close).toEqual([]);
    const b = openSide(a.state, 'arena');
    expect(b.ok).toBe(true);
    expect(b.state.side).toBe('arena');
    expect(b.close).toEqual(['status']);
  });

  it('any of the five plain panels (the Keys card too) replaces any other', () => {
    for (const from of PLAIN) {
      for (const to of PLAIN) {
        if (from === to) continue;
        const r = openSide(withSide(from), to);
        expect(r.ok).toBe(true);
        expect(r.state.side).toBe(to);
        expect(r.close).toEqual([from]);
      }
    }
  });

  it('opening the owner again changes nothing', () => {
    const r = openSide(withSide('pets'), 'pets');
    expect(r.ok).toBe(true);
    expect(r.state.side).toBe('pets');
    expect(r.close).toEqual([]);
  });

  it('builder entering closes the open plain panel', () => {
    for (const from of PLAIN) {
      const r = openSide(withSide(from), 'builder');
      expect(r.ok).toBe(true);
      expect(r.state.side).toBe('builder');
      expect(r.close).toEqual([from]);
    }
  });

  it('a held owner refuses another panel with a reason', () => {
    for (const to of [...PLAIN, 'builder'] as SideId[]) {
      const r = openSide(withSide('deskLook'), to);
      expect(r.ok).toBe(false);
      expect(r.state.side).toBe('deskLook');
      expect(r.close).toEqual([]);
      if (!r.ok) expect(r.reason).toBe('Close Customize desk first');
    }
    for (const to of [...PLAIN, 'deskLook'] as SideId[]) {
      const r = openSide(withSide('builder'), to);
      expect(r.ok).toBe(false);
      expect(r.state.side).toBe('builder');
      if (!r.ok) expect(r.reason).toBe('Leave build mode first (B)');
    }
  });

  it('build mode refuses Keys with the usual note, and Customize desk refuses it too', () => {
    const b = openSide(withSide('builder'), 'keys');
    expect(b.ok).toBe(false);
    expect(b.state.side).toBe('builder');
    expect(b.close).toEqual([]);
    if (!b.ok) expect(b.reason).toBe('Leave build mode first (B)');
    const d = openSide(withSide('deskLook'), 'keys');
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.reason).toBe('Close Customize desk first');
  });

  it('the hold policy is configurable: without holds the new panel replaces them', () => {
    const r = openSide(withSide('deskLook'), 'status', { holds: [] });
    expect(r.ok).toBe(true);
    expect(r.state.side).toBe('status');
    expect(r.close).toEqual(['deskLook']);
    const b = openSide(withSide('builder'), 'pets', { holds: ['deskLook'] });
    expect(b.ok).toBe(true);
    expect(b.close).toEqual(['builder']);
  });

  it('defaults to both held', () => {
    expect([...DEFAULT_POLICY.holds].sort()).toEqual(['builder', 'deskLook']);
  });

  it('closeSide clears only the owner', () => {
    expect(closeSide(withSide('arena'), 'arena').side).toBeNull();
    expect(closeSide(withSide('arena'), 'status').side).toBe('arena');
  });
});

describe('centre slot', () => {
  it('shop then board: board visible, shop hidden but not closed, back when the board closes', () => {
    let s = openCentre(EMPTY_SLOTS, 'shop');
    expect(visibleCentre(s)).toBe('shop');
    s = openCentre(s, 'board');
    expect(visibleCentre(s)).toBe('board');
    expect(s.centre).toContain('shop');
    s = closeCentre(s, 'board');
    expect(visibleCentre(s)).toBe('shop');
    s = closeCentre(s, 'shop');
    expect(visibleCentre(s)).toBeNull();
  });

  it('newest on top; re-opening moves it to the top', () => {
    let s = openCentre(EMPTY_SLOTS, 'deskCard');
    s = openCentre(s, 'shop');
    s = openCentre(s, 'deskCard');
    expect(s.centre).toEqual(['shop', 'deskCard']);
    expect(visibleCentre(s)).toBe('deskCard');
  });

  it('closing one that is not open changes nothing', () => {
    const s = openCentre(EMPTY_SLOTS, 'shop');
    expect(closeCentre(s, 'board')).toEqual(s);
  });
});

describe('escTarget', () => {
  const full: SlotState = { side: 'status', centre: ['deskCard', 'shop'] };

  it('follows the order: typing, pen, pet menu, centre dialog, large share, side', () => {
    expect(escTarget(full, { typing: true, penDown: true, largeShare: true, petMenu: true })).toEqual({ kind: 'blur' });
    expect(escTarget(full, { ...NO_CTX, penDown: true, largeShare: true, petMenu: true })).toEqual({ kind: 'pen' });
    expect(escTarget(full, { ...NO_CTX, largeShare: true, petMenu: true })).toEqual({ kind: 'petMenu' });
    expect(escTarget(full, { ...NO_CTX, largeShare: true })).toEqual({ kind: 'centre', id: 'shop' });
    expect(escTarget(full, NO_CTX)).toEqual({ kind: 'centre', id: 'shop' });
    expect(escTarget({ side: 'status', centre: [] }, { ...NO_CTX, largeShare: true })).toEqual({ kind: 'share' });
    expect(escTarget({ side: 'status', centre: [] }, NO_CTX)).toEqual({ kind: 'side', id: 'status' });
    expect(escTarget(EMPTY_SLOTS, NO_CTX)).toBeNull();
  });

  it('closes the desk card before the large shared screen, and skips the held scoreboard', () => {
    const card: SlotState = { side: null, centre: ['deskCard'] };
    expect(escTarget(card, { ...NO_CTX, largeShare: true })).toEqual({ kind: 'centre', id: 'deskCard' });
    expect(escCentre(card)).toBe('deskCard');
    const board: SlotState = { side: null, centre: ['deskCard', 'board'] };
    expect(escCentre(board)).toBe('deskCard');
    expect(escCentre({ side: null, centre: ['board'] })).toBeNull();
    expect(escTarget({ side: null, centre: ['board'] }, { ...NO_CTX, largeShare: true })).toEqual({ kind: 'share' });
  });

  it('closes each plain side panel', () => {
    for (const id of PLAIN) expect(escTarget(withSide(id), NO_CTX)).toEqual({ kind: 'side', id });
  });

  it('never targets builder or Customize desk', () => {
    expect(escTarget(withSide('builder'), NO_CTX)).toBeNull();
    expect(escTarget(withSide('deskLook'), NO_CTX)).toBeNull();
  });

  it('Esc closes the Keys card like any other plain side panel', () => {
    expect(escTarget(withSide('keys'), NO_CTX)).toEqual({ kind: 'side', id: 'keys' });
  });

  it('skips the held scoreboard and closes the shop under it', () => {
    expect(escTarget({ side: null, centre: ['shop', 'board'] }, NO_CTX)).toEqual({ kind: 'centre', id: 'shop' });
    expect(escTarget({ side: 'pets', centre: ['board'] }, NO_CTX)).toEqual({ kind: 'side', id: 'pets' });
  });
});

describe('focusTarget', () => {
  it('names the opener button of each plain side panel', () => {
    expect(focusTarget('status')).toBe('statusBtn');
    expect(focusTarget('admin')).toBe('adminBtn');
    expect(focusTarget('arena')).toBe('arenaBtn');
    expect(focusTarget('pets')).toBe('petsBtn');
    expect(focusTarget('keys')).toBe('keysBtn');
    expect(focusTarget('builder')).toBe('buildBtn');
    expect(focusTarget('deskLook')).toBeNull();
  });
});

describe('matchEntry', () => {
  it('refuses Start match / Join while Customize desk holds the slot', () => {
    const r = matchEntry(withSide('deskLook'));
    expect(r).toEqual({ ok: false, reason: 'Close Customize desk first' });
  });

  it('lets build mode and plain panels through (build mode ends on its own)', () => {
    expect(matchEntry(withSide('builder'))).toEqual({ ok: true });
    for (const id of PLAIN) expect(matchEntry(withSide(id))).toEqual({ ok: true });
    expect(matchEntry(EMPTY_SLOTS)).toEqual({ ok: true });
  });

  it('lets Customize desk through when it does not hold', () => {
    expect(matchEntry(withSide('deskLook'), { holds: [] })).toEqual({ ok: true });
  });
});

// ---- The bar at the bottom: which buttons, in which groups (ui-redesign Q3) ------------------------------------------

describe('barButtons', () => {
  const ctx = (over: Partial<BarContext> = {}): BarContext => ({ inMatch: false, isHost: false, isAdmin: false, canBuild: false, reservations: true, ...over });
  const flat = (c: BarContext): BarButtonId[] => barButtons(c).flat();

  it('is you | mic, camera, share | chat | desk, character, pets, arena, reservations | keys for a plain member', () => {
    expect(barButtons(ctx())).toEqual([
      ['statusBtn'],
      ['micBtn', 'camBtn', 'shareBtn'],
      ['chatBtn'],
      ['deskBtn', 'characterBtn', 'petsBtn', 'arenaBtn', 'reserveBtn'],
      ['keysBtn'],
    ]);
  });
  it('has no Reservations button in any group when the server has the board turned off, and the other buttons stay as they were', () => {
    for (const inMatch of [false, true]) for (const isHost of [false, true]) for (const isAdmin of [false, true]) for (const canBuild of [false, true]) {
      const off = barButtons(ctx({ inMatch, isHost, isAdmin, canBuild, reservations: false }));
      expect(off.flat()).not.toContain('reserveBtn');
      for (const g of off) expect(g.length).toBeGreaterThan(0);
      expect(off.flat()).toEqual(barButtons(ctx({ inMatch, isHost, isAdmin, canBuild })).flat().filter((id) => id !== 'reserveBtn'));
    }
    expect(barButtons(ctx({ reservations: false }))[3]).toEqual(['deskBtn', 'characterBtn', 'petsBtn', 'arenaBtn']);
  });
  it('puts Build before Keys when the member may build, and Admin after Build for admins', () => {
    expect(barButtons(ctx({ canBuild: true })).at(-1)).toEqual(['buildBtn', 'keysBtn']);
    expect(barButtons(ctx({ isAdmin: true })).at(-1)).toEqual(['adminBtn', 'keysBtn']);
    expect(barButtons(ctx({ canBuild: true, isAdmin: true })).at(-1)).toEqual(['buildBtn', 'adminBtn', 'keysBtn']);
  });
  it('lists each button once, never an empty group', () => {
    for (const inMatch of [false, true]) for (const isHost of [false, true]) for (const isAdmin of [false, true]) for (const canBuild of [false, true]) {
      const groups = barButtons({ inMatch, isHost, isAdmin, canBuild, reservations: true });
      for (const g of groups) expect(g.length).toBeGreaterThan(0);
      const all = groups.flat();
      expect(new Set(all).size).toBe(all.length);
    }
  });
  it('in a match (Q3) the bar is slim: mic, camera, Leave match and Keys, plus Arena for the host', () => {
    expect(barButtons(ctx({ inMatch: true }))).toEqual([['micBtn', 'camBtn'], ['leaveMatchBtn'], ['keysBtn']]);
    expect(barButtons(ctx({ inMatch: true, isHost: true }))).toEqual([['micBtn', 'camBtn'], ['leaveMatchBtn', 'arenaBtn'], ['keysBtn']]);
  });
  it('in a match admin and build rights add nothing (the slim bar is the same)', () => {
    expect(barButtons(ctx({ inMatch: true, isAdmin: true, canBuild: true }))).toEqual(barButtons(ctx({ inMatch: true })));
  });
  it('Leave match shows only in a match; Arena is on the full bar for everyone', () => {
    expect(flat(ctx())).not.toContain('leaveMatchBtn');
    expect(flat(ctx({ isHost: true }))).toContain('arenaBtn');
    expect(flat(ctx())).toContain('arenaBtn');
  });
  it('is a new array each call (callers may keep it)', () => {
    expect(barButtons(ctx())).not.toBe(barButtons(ctx()));
  });
});

// ---- The slim match bar in the page (src/main.ts, src/arena/panel.ts, src/style.css, index.html) ----
describe('the slim match bar wiring', () => {
  const root = path.resolve(__dirname, '../..');
  const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
  const main = read('src/main.ts');
  const css = read('src/style.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const html = read('index.html');

  it('shows exactly the buttons barButtons names and hides the rest and any empty group, each write only on change', () => {
    expect(main).toMatch(/barButtons\(ctx\)\.flat\(\)/);
    expect(main).toMatch(/if \(key === barKey && !force\) return;/);
    expect(main).toMatch(/el\.hidden !== hide/);
    expect(main).toMatch(/#bar \.grp/);
  });
  it('sets body[data-match] from arena.inMatch() when it changes, and a watcher (not in the match) keeps the full bar', () => {
    expect(main).toMatch(/toggleAttribute\('data-match', inMatch\)/);
    expect(main).toMatch(/const inMatch = arena\.inMatch\(\);[\s\S]{0,200}isHost/);
  });
  it('runs when the match changes, when the welcome tells your rights and when building rights change', () => {
    expect(main).toMatch(/function refreshArenaLocks\(\) \{[\s\S]{0,300}applyBar\(\)/);
    expect(main).toMatch(/onWelcome\(\);\s*applyBar\(true\)/);
    expect(main).toMatch(/case 'building':[\s\S]{0,200}applyBar\(\)/);
    expect(main).not.toMatch(/buildBtn\.hidden = /);
  });
  it('closes a side panel whose button the slim bar took away', () => {
    expect(main).toMatch(/hudPanels\.close\(orphan\)/);
  });
  it('asks sideWithoutOpener which one, so build mode is never closed by the bar (it has its own exit and its own notice)', () => {
    expect(main).toMatch(/sideWithoutOpener\(hudPanels\.sideOwner\(\), \(id\) => \$\(id\)\.hidden\)/);
  });
  it('building going off tells the builder before the bar changes, and a match closes build mode through its own exit', () => {
    const at = main.indexOf("case 'building':");
    const body = main.slice(at, main.indexOf('break;', at));
    expect(body.indexOf('builder.buildingOff()')).toBeGreaterThan(-1);
    expect(body.indexOf('builder.buildingOff()')).toBeLessThan(body.indexOf('applyBar()'));
    // toggleBuild() refuses while arena.inMatch() (it only says "Not during a match"), so the match leaves build mode through the builder's own exit.
    expect(main).toMatch(/if \(locked && builder\.active\) builder\.exit\(\)/);
    const locks = main.slice(main.indexOf('function refreshArenaLocks'), main.indexOf('/** What is drawn for a shot'));
    expect(locks).not.toContain('toggleBuild');
    expect(locks.indexOf('builder.exit()')).toBeGreaterThan(-1);
    expect(locks.indexOf('builder.exit()')).toBeLessThan(locks.indexOf('applyBar()'));
  });
  it('Leave match uses the arena panel\'s own leave path, and the panel exposes it', () => {
    expect(main).toMatch(/leaveMatchBtn[\s\S]{0,120}arenaPanel\.leave\(\)/);
    expect(read('src/arena/panel.ts')).toMatch(/leave\(\) \{\s*this\.op\('leave'\);/);
  });
  it('Leave match is a filled red button with a white label that stays whole', () => {
    expect(css).toMatch(/#bar button#leaveMatchBtn \{[^}]*background: var\(--red-fill\)[^}]*color: #fff/);
    expect(html).toMatch(/id="leaveMatchBtn"[^>]*hidden/);
  });
});

describe('sideWithoutOpener (a plain panel whose button the bar took away is closed; the held panels have their own exits)', () => {
  const gone = (...ids: string[]) => (id: string) => ids.includes(id);
  it('names a plain panel whose opener is hidden, and none whose opener shows', () => {
    expect(sideWithoutOpener('arena', gone('arenaBtn'))).toBe('arena');
    expect(sideWithoutOpener('admin', gone('adminBtn'))).toBe('admin');
    expect(sideWithoutOpener('arena', gone('adminBtn'))).toBeNull();
    expect(sideWithoutOpener(null, gone('arenaBtn'))).toBeNull();
  });
  it('leaves build mode and Customize desk alone: building going off ends build mode through builder.buildingOff, which says why', () => {
    expect(sideWithoutOpener('builder', gone('buildBtn'))).toBeNull();
    expect(sideWithoutOpener('deskLook', gone('buildBtn'))).toBeNull();
  });
});
