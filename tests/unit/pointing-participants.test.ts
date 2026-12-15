import { describe, expect, it } from 'vitest';
import { TIMINGS, presence, tick } from '../../shared/pointing';
import { lobby, started, view, withTickets } from './pointing-board-fixture';
import { personRows, type PersonRow } from '../../src/pointing/participants';

const rows = (v: ReturnType<typeof view>, me: string | null = 'p1'): PersonRow[] => personRows(v, me);
const by = (r: PersonRow[], name: string) => r.find((x) => x.name === name)!;

describe('personRows', () => {
  it('lists people in join order with their state before Start', () => {
    const r = rows(view(withTickets()));
    expect(r.map((x) => x.name)).toEqual(['Ana', 'Ben', 'Cara']);
    expect(by(r, 'Ana')).toMatchObject({ host: true, status: 'skipped', mine: true, note: null }); // the creator starts skipped
    expect(by(r, 'Ben').status).toBe('waiting');
    expect(r.some((x) => x.pointing)).toBe(false);
  });

  it('after Start the turn holder is "pointing" and the rest are active', () => {
    const r = rows(view(started()), 'p2');
    expect(by(r, 'Ben')).toMatchObject({ pointing: true, status: 'active', mine: true });
    expect(by(r, 'Cara')).toMatchObject({ pointing: false, status: 'active', mine: false });
    expect(by(r, 'Ana').status).toBe('skipped');
  });

  it('someone out of the room is away (greyed), even if they were skipped too', () => {
    let s = started();
    s = presence(s, new Map([['m-ben', { name: 'Ben', guest: false, since: 0 }], ['m-cara', { name: 'Cara', guest: false, since: 0 }]]), 300).s;
    const r = rows(view(s));
    expect(by(r, 'Ana').status).toBe('away');
  });

  it('a stand-in host and the away original host are told apart', () => {
    let s = started();
    // Ana (host) leaves for longer than the host delay: Ben holds the turn and becomes host.
    const inside = new Map([['m-ben', { name: 'Ben', guest: false, since: 0 }], ['m-cara', { name: 'Cara', guest: false, since: 0 }]]);
    s = presence(s, inside, 300).s;
    const later = 300 + TIMINGS.HOST_AWAY_MS + 1_000;
    s = tick(presence(s, inside, later).s, later).s;
    const v = view(s);
    expect(v.head.host).toBe('p2');
    expect(v.head.hostHome).toBe('p1');
    const r = rows(v, 'p2');
    expect(by(r, 'Ben')).toMatchObject({ host: true, note: 'standing in' });
    expect(by(r, 'Ana')).toMatchObject({ host: false, note: 'host (away)' });
  });

  it('two people with one name keep the server\'s "Sam (2)"; guests cannot be made host', () => {
    const v = view(lobby());
    v.participants.push({ pid: 'p9', name: 'Ben (2)', guest: true, skipped: false, away: false });
    const r = rows(v);
    expect(by(r, 'Ben (2)')).toMatchObject({ guest: true, canHost: false });
    expect(by(r, 'Ben').canHost).toBe(true);
    expect(by(r, 'Ana').canHost).toBe(false); // already host
  });

  it('carries the player id for the avatar head (never a member id)', () => {
    const v = view(lobby());
    v.participants[1].player = 'player-7';
    expect(by(rows(v), 'Ben').player).toBe('player-7');
    expect(by(rows(v), 'Cara').player).toBeUndefined();
  });
});

describe('turn time on the people rows', () => {
  it('shows nothing before Start, even with a saved total', () => {
    const v = view(lobby());
    v.participants[1].turnMs = 5_000;
    expect(by(rows(v), 'Ben').turnMs).toBeNull();
  });

  it('after Start every row carries its saved total (0 when none) and the holder is the one that counts up', () => {
    const v = view(started());
    v.participants.find((p) => p.pid === 'p3')!.turnMs = 30_000;
    const r = rows(v);
    expect(by(r, 'Cara').turnMs).toBe(30_000);
    expect(by(r, 'Ben').turnMs).toBe(0);
    expect(by(r, 'Ben').pointing).toBe(true);
  });
});
