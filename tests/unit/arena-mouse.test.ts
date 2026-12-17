import { describe, expect, it } from 'vitest';
import { ArenaClient } from '../../src/arena/client';
import { MatchMouse, type MouseMove } from '../../src/arena/mouse';
import type { Phase } from '../../shared/protocol';

const summary = (phase: Phase, alive = ['me', 'foe'], round = 1) => ({
  t: 'arena' as const,
  match: { phase, round, host: 'me', wins: { blue: 0, orange: 0 }, endsIn: 1000, teams: { me: 'blue' as const, foe: 'orange' as const }, alive },
});

/** An arena client whose every update goes through the rules, as the page does it, with a browser that always gives the mouse. */
function page() {
  const mouse = new MatchMouse();
  const p = { held: false, freed: 0, taken: 0, updates: 0 };
  const move = (m: MouseMove) => {
    if (m === 'free') [p.held, p.freed] = [false, p.freed + 1];
    if (m === 'take') [p.held, p.taken] = [true, p.taken + 1];
    if (m === 'take') mouse.onHeld();
  };
  const arena: ArenaClient = new ArenaClient({
    send: () => {},
    myId: () => 'me',
    posOf: () => undefined,
    onChange: () => {
      p.updates++;
      move(mouse.onPhase(arena.inMatch() ? arena.phase : null));
    },
    onSound: () => {},
    onJoined: () => {},
  });
  return {
    p, arena,
    you: (event?: { kind: 'hit' | 'tagged' | 'tag' | 'bought'; by?: string }) => arena.onYou({ t: 'arenaYou', health: 82, armour: 0, money: 1000, gear: 'stapler', ...(event ? { event } : {}) }),
    click: () => {
      p.held = true;
      mouse.onHeld();
    },
    esc: () => void (p.held = false), // the browser lets go by itself
    begin: () => mouse.onBegin(),
    openShop: () => move(mouse.onShopOpen(p.held)),
    closeShop: () => move(mouse.onShopClose()),
  };
}

describe('the mouse in a match', () => {
  it('keeps looking around through shots, hits, a tag, the score, the end of a round and the next rounds', () => {
    const { p, arena, you } = page();
    arena.onArena(summary('lobby'));
    arena.onArena(summary('buy'));
    expect(p).toMatchObject({ held: true, freed: 1, taken: 1 });
    p.updates = 0;
    for (const round of [1, 2, 3]) {
      arena.onArena(summary('play', ['me', 'foe'], round));
      for (let i = 0; i < 20; i++) {
        arena.fire(0);
        you(); // the server answers every shot, also a miss
      }
      you({ kind: 'hit', by: 'foe' });
      you({ kind: 'tag' });
      you({ kind: 'tagged', by: 'foe' });
      arena.onBoard({ t: 'arenaBoard', rows: [] });
      arena.onArena(summary('roundEnd', ['me'], round));
      arena.onArena(summary('buy', ['me', 'foe'], round + 1));
    }
    expect(p.updates).toBe(81);
    expect(p).toMatchObject({ held: true, freed: 1, taken: 1 });
  });

  it('is free in the lobby and when the match is over, and left alone after it', () => {
    const { p, arena } = page();
    arena.onArena(summary('lobby'));
    arena.onArena(summary('lobby'));
    expect(p).toMatchObject({ held: false, freed: 1 });
    for (const phase of ['buy', 'play', 'roundEnd', 'matchEnd'] as const) arena.onArena(summary(phase));
    expect(p).toMatchObject({ held: false, freed: 2, taken: 1 });
    arena.onArena(summary('lobby')); // the host reset the match: Begin again
    arena.onArena(summary('buy'));
    expect(p.held).toBe(true);
    arena.onArena({ t: 'arena', match: null });
    expect(p).toMatchObject({ freed: 3, taken: 2 });
  });

  it('comes back when the shop closes, by a key or because the round began, and only then', () => {
    const { p, arena, you, openShop, closeShop } = page();
    arena.onArena(summary('lobby'));
    arena.onArena(summary('buy'));
    openShop();
    you({ kind: 'bought' });
    expect(p.held).toBe(false);
    closeShop();
    expect(p.held).toBe(true);
    openShop();
    arena.onArena(summary('play'));
    closeShop();
    expect(p.held).toBe(true);
  });

  it('is never taken back from someone who pressed Esc', () => {
    const { p, arena, esc, openShop, closeShop } = page();
    arena.onArena(summary('lobby'));
    arena.onArena(summary('buy'));
    esc();
    openShop();
    closeShop();
    for (const phase of ['play', 'roundEnd', 'buy', 'play'] as const) arena.onArena(summary(phase));
    expect(p).toMatchObject({ held: false, taken: 1 });
  });

  it('comes back for a host who walked around the lobby, pressed Esc and then Begin, but not for a player who only pressed Esc', () => {
    for (const host of [true, false]) {
      const { p, arena, click, esc, begin } = page();
      arena.onArena(summary('lobby'));
      click();
      esc();
      if (host) begin();
      arena.onArena(summary('buy'));
      expect(p.held).toBe(host);
    }
  });

  it('is not taken when the shop closes because the match stopped', () => {
    const { p, arena, openShop, closeShop } = page();
    arena.onArena(summary('lobby'));
    arena.onArena(summary('buy'));
    openShop();
    arena.onArena({ t: 'arena', match: null });
    closeShop();
    expect(p.held).toBe(false);
  });
});
