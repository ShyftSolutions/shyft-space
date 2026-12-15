import { describe, expect, it, vi } from 'vitest';
import { ArenaClient } from '../../src/arena/client';
import type { ServerMsg } from '../../shared/protocol';

type ArenaMsg = Extract<ServerMsg, { t: 'arena' }>;
const match = (teams: Record<string, 'blue' | 'orange'>): ArenaMsg['match'] => ({
  phase: 'lobby', round: 0, wins: { blue: 0, orange: 0 }, endsIn: 60000, host: 'x', teams, alive: Object.keys(teams),
});

function setup() {
  const send = vi.fn();
  const onJoined = vi.fn();
  const arena = new ArenaClient({ send, myId: () => 'me', posOf: () => undefined, onChange: () => {}, onSound: () => {}, onJoined });
  return { arena, send, onJoined };
}

describe('ArenaClient: when we count as joined', () => {
  it('does nothing on its own side when Start or Join is only sent or refused', () => {
    const { arena, onJoined } = setup();
    arena.onArena({ t: 'arena', match: null });
    arena.onArena({ t: 'arena', match: match({ x: 'blue' }) }); // a match runs, we are not in it
    expect(arena.inMatch()).toBe(false);
    expect(onJoined).not.toHaveBeenCalled();
  });

  it('calls onJoined once, when the summary first lists us as a player', () => {
    const { arena, onJoined } = setup();
    arena.onArena({ t: 'arena', match: match({ x: 'blue' }) });
    arena.onArena({ t: 'arena', match: match({ x: 'blue', me: 'orange' }) });
    expect(onJoined).toHaveBeenCalledTimes(1);
    arena.onArena({ t: 'arena', match: match({ x: 'blue', me: 'orange', y: 'blue' }) });
    expect(onJoined).toHaveBeenCalledTimes(1);
  });

  it('calls it again for a later match, after we left', () => {
    const { arena, onJoined } = setup();
    arena.onArena({ t: 'arena', match: match({ me: 'blue' }) });
    arena.onArena({ t: 'arena', match: null });
    arena.onArena({ t: 'arena', match: match({ me: 'blue' }) });
    expect(onJoined).toHaveBeenCalledTimes(2);
  });
});
