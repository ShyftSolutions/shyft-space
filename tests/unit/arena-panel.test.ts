import { describe, expect, it } from 'vitest';
import { MAX_PLAYERS, MIN_PLAYERS } from '../../shared/arena';
import { ARENA_OFF_TEXT, QUAKE_BUTTON, QUAKE_NOTE, arenaPanelPlan, nextEnabled, type ArenaPanelInput } from '../../src/arena/panel-plan';

const SCORE = 'Blue 1 – 0 Orange';
const lobby = { phase: 'lobby' as const, host: 'me', round: 0, score: SCORE };
const base = (over: Partial<ArenaPanelInput> = {}): ArenaPanelInput => ({
  enabled: true, match: null, inMatch: false, isHost: false, playerCount: 0, maxPlayers: MAX_PLAYERS, minPlayers: MIN_PLAYERS, ...over,
});
const ops = (p: ReturnType<typeof arenaPanelPlan>) => p.buttons.map((b) => b.op);

describe('arenaPanelPlan', () => {
  it('off with no match: one line, no buttons, no banner Join', () => {
    const p = arenaPanelPlan(base({ enabled: false }));
    expect(p.notes).toEqual([ARENA_OFF_TEXT]);
    expect(ARENA_OFF_TEXT).toBe('An admin has switched the Arena off.');
    expect(p.buttons).toEqual([]);
    expect(p.bannerJoin).toBe(false);
    expect(p.showTeams).toBe(false);
  });

  it('on with no match: the intro and a primary Start match', () => {
    const p = arenaPanelPlan(base());
    expect(p.notes).toHaveLength(1);
    expect(p.buttons).toEqual([{ label: 'Start match', op: 'start', primary: true }]);
    expect(p.bannerJoin).toBe(false);
  });

  it('on, a match runs, not in it: Join and a banner Join', () => {
    const p = arenaPanelPlan(base({ match: { ...lobby, host: 'x' }, playerCount: 3 }));
    expect(p.notes[0]).toContain(SCORE);
    expect(p.buttons).toEqual([{ label: 'Join', op: 'join', primary: true }]);
    expect(p.bannerJoin).toBe(true);
    expect(p.showTeams).toBe(false);
  });

  it('on, the match is full: a note and no Join anywhere', () => {
    const p = arenaPanelPlan(base({ match: { ...lobby, host: 'x' }, playerCount: MAX_PLAYERS }));
    expect(p.notes).toContain('The match is full.');
    expect(p.buttons).toEqual([]);
    expect(p.bannerJoin).toBe(false);
  });

  it('off while a match is still shown to a watcher: the off line and the score, no Join', () => {
    const p = arenaPanelPlan(base({ enabled: false, match: { ...lobby, host: 'x' }, playerCount: 3 }));
    expect(p.notes).toEqual([ARENA_OFF_TEXT, SCORE + ' · waiting to begin']);
    expect(p.buttons).toEqual([]);
    expect(p.bannerJoin).toBe(false);
  });

  it('in a match as host in the lobby: Begin disabled under the minimum, Reset disabled, Stop, Leave, teams', () => {
    const p = arenaPanelPlan(base({ match: lobby, inMatch: true, isHost: true, playerCount: MIN_PLAYERS - 1 }));
    expect(ops(p)).toEqual(['begin', 'reset', 'stop', 'leave']);
    expect(p.buttons[0]).toMatchObject({ label: 'Begin', primary: true, disabled: true, title: `Needs ${MIN_PLAYERS} or more players` });
    expect(p.buttons[1]).toMatchObject({ op: 'reset', disabled: true, ask: 'Reset the match to round 1?' });
    expect(p.buttons[2]).toMatchObject({ op: 'stop', ask: 'Stop the match for everyone?' });
    expect(p.showTeams).toBe(true);
    expect(p.notes).toEqual([SCORE + ' · waiting to begin']);
  });

  it('in a match as host with enough players: Begin enabled; mid-match has no Begin and Reset enabled', () => {
    const ready = arenaPanelPlan(base({ match: lobby, inMatch: true, isHost: true, playerCount: MIN_PLAYERS }));
    expect(ready.buttons[0]).toMatchObject({ op: 'begin', disabled: false, title: '' });
    const live = arenaPanelPlan(base({ match: { phase: 'play', host: 'me', round: 2, score: SCORE }, inMatch: true, isHost: true, playerCount: 4 }));
    expect(ops(live)).toEqual(['reset', 'stop', 'leave']);
    expect(live.buttons[0].disabled).toBe(false);
    expect(live.notes).toEqual([SCORE + ' · round 2']);
  });

  it('in a match as a guest: only Leave', () => {
    const p = arenaPanelPlan(base({ match: { ...lobby, host: 'x' }, inMatch: true, playerCount: 3 }));
    expect(ops(p)).toEqual(['leave']);
    expect(p.showTeams).toBe(true);
  });

  it('off while in a match (transient): the usual controls stay, nothing offers start or join', () => {
    const p = arenaPanelPlan(base({ enabled: false, match: lobby, inMatch: true, isHost: true, playerCount: 3 }));
    expect(ops(p)).toEqual(['begin', 'reset', 'stop', 'leave']);
    expect(p.showTeams).toBe(true);
    expect(p.bannerJoin).toBe(false);
  });

  it('never offers start or join while off, whatever the match', () => {
    for (const match of [null, lobby, { ...lobby, host: 'x' }]) {
      for (const inMatch of [false, true]) {
        for (const playerCount of [0, 1, 3, MAX_PLAYERS]) {
          const p = arenaPanelPlan(base({ enabled: false, match, inMatch, isHost: inMatch, playerCount }));
          expect(ops(p)).not.toContain('start');
          expect(ops(p)).not.toContain('join');
          expect(p.bannerJoin).toBe(false);
        }
      }
    }
  });
});

describe('nextEnabled', () => {
  it('keeps true when the message says nothing', () => {
    expect(nextEnabled(nextEnabled(true, {}), {})).toBe(true);
  });
  it('keeps false when the message says nothing (disconnect reset, old server)', () => {
    expect(nextEnabled(nextEnabled(false, {}), {})).toBe(false);
  });
  it('takes the value when the message carries one', () => {
    expect(nextEnabled(false, { enabled: true })).toBe(true);
    expect(nextEnabled(true, { enabled: false })).toBe(false);
  });
});

describe('the Quake part of the panel', () => {
  const quake = { head: 'Quake', note: QUAKE_NOTE, button: QUAKE_BUTTON };

  it('has the words it should', () => {
    expect(QUAKE_NOTE).toBe('The classic shooter, on your own. Free levels from LibreQuake. Your call goes on while you play.');
    expect(QUAKE_BUTTON).toBe('Play alone');
  });

  it('is not there unless Quake is set up', () => {
    expect(arenaPanelPlan(base()).quake).toBeNull();
    expect(arenaPanelPlan(base({ quakeInstalled: false })).quake).toBeNull();
  });

  it('is there when set up: with no match, with one running, and with the Arena switched off', () => {
    expect(arenaPanelPlan(base({ quakeInstalled: true })).quake).toEqual(quake);
    expect(arenaPanelPlan(base({ quakeInstalled: true, match: { ...lobby, host: 'x' }, playerCount: 3 })).quake).toEqual(quake);
    const off = arenaPanelPlan(base({ quakeInstalled: true, enabled: false }));
    expect(off.quake).toEqual(quake);
    expect(off.notes).toEqual([ARENA_OFF_TEXT]);
  });

  it('is not there while you are in a match', () => {
    expect(arenaPanelPlan(base({ quakeInstalled: true, match: lobby, inMatch: true, isHost: true, playerCount: 4 })).quake).toBeNull();
  });

  it('leaves the match part as it was', () => {
    const { quake: _q, ...withQuake } = arenaPanelPlan(base({ quakeInstalled: true }));
    const { quake: _n, ...without } = arenaPanelPlan(base());
    expect(withQuake).toEqual(without);
  });
});
