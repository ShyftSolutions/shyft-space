import { describe, expect, it } from 'vitest';
import { LinkEngine } from '../../server/links';
import type { PlayerState, ServerMsg } from '../../shared/protocol';

// Row 19 of the lobby (x 14-25) is open floor with nothing on it.
const Y = 19.5;
const player = (id: string, x: number, y = Y) => ({ id, x, y, status: { kind: 'available' } }) as PlayerState;

/** An engine with the production wait on a clock the test moves, and the link sets each player was sent. */
function engine(players: PlayerState[], opts: { dwellMs?: number } = { dwellMs: 500 }) {
  const clock = { t: 0 };
  const sent: { to: string; peers: string[] }[] = [];
  const e = new LinkEngine(
    () => players,
    (to, msg: ServerMsg) => {
      if (msg.t === 'links') sent.push({ to, peers: msg.links.map((l) => l.peer) });
    },
    { ...opts, now: () => clock.t },
  );
  /** Runs one recompute at time `t`, and returns the link sets sent by it. */
  const at = (t: number) => {
    clock.t = t;
    const from = sent.length;
    e.update();
    return sent.slice(from);
  };
  return { e, at, players };
}

describe('the link engine waits before a new pair links', () => {
  it('sends nothing for half a second, then one link set to each', () => {
    const { at } = engine([player('a', 15.5), player('b', 17.5)]);
    for (const t of [0, 200, 400]) expect(at(t), `at ${t}`).toEqual([]);
    expect(at(600)).toEqual([{ to: 'a', peers: ['b'] }, { to: 'b', peers: ['a'] }]);
  });

  it('starts the wait again when one steps a tile closer', () => {
    const { at, players } = engine([player('a', 15.5), player('b', 18)]);
    at(0);
    at(200);
    players[1] = player('b', 16.9);
    expect(at(400)).toEqual([]);
    expect(at(600)).toEqual([]);
    expect(at(899)).toEqual([]);
    expect(at(900)).toHaveLength(2);
  });

  it('unlinks at once: one walking 4.5 tiles away is gone on the next recompute', () => {
    const { at, players } = engine([player('a', 15.5), player('b', 17.5)]);
    at(0);
    at(600);
    players[1] = player('b', 20);
    expect(at(600)).toEqual([{ to: 'a', peers: [] }, { to: 'b', peers: [] }]);
  });

  it('links at once a pair that was in one conversation less than 2 s ago, and makes it wait after that', () => {
    const { e, at, players } = engine([player('a', 15.5), player('b', 17.5)]);
    at(0);
    at(500);
    at(900); // last recompute still together
    players[1] = player('b', 20);
    at(1000);
    expect(e.hasLink('a', 'b')).toBe(false);
    players[1] = player('b', 17.5);
    expect(at(2500)).toHaveLength(2);
    // Apart again, and back after more than 2 s.
    players[1] = player('b', 20);
    at(2600);
    players[1] = player('b', 17.5);
    expect(at(4700)).toEqual([]);
    expect(at(5200)).toHaveLength(2);
  });

  it('forgets a departed player within one recompute (same id back: the wait starts again)', () => {
    const players = [player('a', 15.5), player('b', 17.5)];
    const { e, at } = engine(players);
    at(0);
    at(500);
    expect(at(600)).toEqual([]);
    // b leaves (a is told), and is back 0.3 s later: no carry-over, a new wait.
    players.pop();
    e.remove('b');
    at(700);
    players.push(player('b', 17.5));
    expect(at(1000)).toEqual([]);
    expect(at(1499)).toEqual([]);
    expect(at(1500)).toHaveLength(2);
  });

  it('forgets a waiting pair when one leaves during the wait', () => {
    const players = [player('a', 15.5), player('b', 17.5)];
    const { at } = engine(players);
    at(0);
    players.pop();
    at(300);
    players.push(player('b', 17.5));
    expect(at(400)).toEqual([]);
    expect(at(600)).toEqual([]);
    expect(at(900)).toHaveLength(2);
  });

  it('links at once without a wait set (as before)', () => {
    const { at } = engine([player('a', 15.5), player('b', 17.5)], {});
    expect(at(0)).toHaveLength(2);
  });
});
