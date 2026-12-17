import { describe, expect, it } from 'vitest';
import { ArenaClient } from '../../src/arena/client';
import { freesMouse, type MyPhase } from '../../src/arena/mouse';
import type { Phase } from '../../shared/protocol';

const summary = (phase: Phase, alive = ['me', 'foe']) => ({
  t: 'arena' as const,
  match: { phase, round: 1, host: 'me', wins: { blue: 0, orange: 0 }, endsIn: 1000, teams: { me: 'blue' as const, foe: 'orange' as const }, alive },
});

/** An arena client whose every change goes through the rule, as the page does it; counts how often the mouse is freed. */
function page() {
  let before: MyPhase = null;
  const p = { freed: 0, changes: 0 };
  const arena: ArenaClient = new ArenaClient({
    send: () => {},
    myId: () => 'me',
    posOf: () => undefined,
    onChange: () => {
      p.changes++;
      const now = arena.inMatch() ? arena.phase : null;
      if (freesMouse(before, now)) p.freed++;
      before = now;
    },
    onSound: () => {},
    onJoined: () => {},
  });
  const you = (event?: { kind: 'hit' | 'tagged' | 'tag' | 'bought'; by?: string }) => arena.onYou({ t: 'arenaYou', health: 82, armour: 0, money: 1000, gear: 'stapler', ...(event ? { event } : {}) });
  return { p, arena, you };
}

describe('the mouse in a match', () => {
  it('stays with looking around through shots, hits, a tag, the score and the end of a round', () => {
    const { p, arena, you } = page();
    arena.onArena(summary('buy'));
    arena.onArena(summary('play'));
    p.freed = 0;
    p.changes = 0;
    for (let i = 0; i < 20; i++) {
      arena.fire(0);
      you(); // the server answers every shot, also a miss
    }
    you({ kind: 'hit', by: 'foe' });
    you({ kind: 'tag' });
    you({ kind: 'tagged', by: 'foe' });
    arena.onBoard({ t: 'arenaBoard', rows: [] });
    arena.onArena(summary('play', ['me']));
    arena.onArena(summary('roundEnd', ['me']));
    expect(p.changes).toBe(26);
    expect(p.freed).toBe(0);
  });

  it('is freed once on entering a match, and once for each buy phase', () => {
    const { p, arena, you } = page();
    arena.onArena(summary('lobby'));
    arena.onArena(summary('lobby'));
    expect(p.freed).toBe(1);
    arena.onArena(summary('buy'));
    you({ kind: 'bought' });
    arena.onArena(summary('play'));
    expect(p.freed).toBe(2);
    arena.onArena(summary('roundEnd'));
    arena.onArena(summary('buy'));
    expect(p.freed).toBe(3);
  });

  it('is freed when the match is over, and left alone outside a match', () => {
    expect(freesMouse('roundEnd', 'matchEnd')).toBe(true);
    expect(freesMouse('matchEnd', 'matchEnd')).toBe(false);
    expect(freesMouse('play', null)).toBe(false);
    expect(freesMouse(null, null)).toBe(false);
    expect(freesMouse(null, 'play')).toBe(true); // joined a match that is being played
  });
});
