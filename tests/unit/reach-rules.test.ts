import { describe, expect, it } from 'vitest';
import type { NotifyKind } from '../../shared/protocol';
import { DEFAULT_PREFS, type ReachPrefs } from '../../src/reach-prefs';
import {
  CHIME_GAP_MS,
  CHIME_ONLY_WHEN_AWAY,
  ChimeLimiter,
  REACH_POLICY,
  addMissed,
  chimeAllowed,
  decide,
  expiredText,
  missedEntry,
  missedLine,
  reachTag,
  reachText,
  ringBackTarget,
  statusGate,
  stillMissed,
  titleFor,
  type DecideInput,
  type MissedEntry,
} from '../../src/reach-rules';

const KINDS: NotifyKind[] = ['knock', 'knockResult', 'ring', 'ringResult', 'wave', 'deskInvite', 'deskReset', 'deskRemoved', 'awayInfo', 'error'];

const base = (over: Partial<DecideInput> = {}): DecideInput => ({
  kind: 'ring',
  myStatus: 'available',
  inFront: false,
  prefs: DEFAULT_PREFS,
  permission: 'granted',
  now: 100_000,
  lastChimeAt: undefined,
  ...over,
});

describe('policy table', () => {
  it('has a row for every notify kind', () => {
    expect(Object.keys(REACH_POLICY).sort()).toEqual([...KINDS].sort());
  });

  it('rings, knocks and invites: os + chime + badge', () => {
    for (const k of ['ring', 'knock', 'deskInvite'] as const) {
      expect(REACH_POLICY[k]).toMatchObject({ os: true, chime: true, badge: true, sticky: false });
    }
  });

  it('waves and results: os + badge, no chime', () => {
    for (const k of ['wave', 'knockResult', 'ringResult'] as const) {
      expect(REACH_POLICY[k]).toMatchObject({ os: true, chime: false, badge: true, sticky: false });
    }
  });

  it('everything else is silent', () => {
    for (const k of ['deskReset', 'deskRemoved', 'awayInfo', 'error'] as const) {
      expect(REACH_POLICY[k]).toMatchObject({ os: false, chime: false, badge: false });
    }
  });

  it('mirrors the in-page notice lifetimes', () => {
    expect(REACH_POLICY.ring.noticeMs).toBe(30_000);
    expect(REACH_POLICY.deskInvite.noticeMs).toBe(30_000);
    expect(REACH_POLICY.knock.noticeMs).toBe(60_000);
    expect(REACH_POLICY.wave.noticeMs).toBe(8_000);
    expect(REACH_POLICY.error.noticeMs).toBe(4_000);
  });

  it('chimes only while away', () => {
    expect(CHIME_ONLY_WHEN_AWAY).toBe(true);
  });
});

describe('statusGate', () => {
  it('Do Not Disturb silences os and chime', () => {
    expect(statusGate('dnd')).toEqual({ os: false, chime: false });
  });
  it('every other status gets the full treatment', () => {
    for (const id of ['available', 'busy', 'meeting', 'focus', 'lunch', 'coffee', 'away', 'out'] as const) {
      expect(statusGate(id)).toEqual({ os: true, chime: true });
    }
  });
});

describe('decide', () => {
  it('a hidden ring with everything on gets os, chime and badge', () => {
    expect(decide(base())).toEqual({ os: true, chime: true, badge: true });
  });

  it('in front gives nothing', () => {
    expect(decide(base({ inFront: true }))).toEqual({ os: false, chime: false, badge: false });
  });

  it('Do Not Disturb is badge only', () => {
    expect(decide(base({ myStatus: 'dnd' }))).toEqual({ os: false, chime: false, badge: true });
  });

  it('denied, default and unsupported permission still chime and badge', () => {
    for (const permission of ['denied', 'default', 'unsupported'] as const) {
      expect(decide(base({ permission }))).toEqual({ os: false, chime: true, badge: true });
    }
  });

  it('prefs switch os and chime off independently', () => {
    const p = (o: Partial<ReachPrefs>): ReachPrefs => ({ ...DEFAULT_PREFS, ...o });
    expect(decide(base({ prefs: p({ notify: false }) }))).toEqual({ os: false, chime: true, badge: true });
    expect(decide(base({ prefs: p({ sound: false }) }))).toEqual({ os: true, chime: false, badge: true });
    expect(decide(base({ prefs: p({ volume: 0 }) }))).toEqual({ os: true, chime: false, badge: true });
  });

  it('waves get os and badge but no chime', () => {
    expect(decide(base({ kind: 'wave' }))).toEqual({ os: true, chime: false, badge: true });
  });

  it('silent kinds get nothing', () => {
    for (const kind of ['deskReset', 'deskRemoved', 'awayInfo', 'error'] as const) {
      expect(decide(base({ kind }))).toEqual({ os: false, chime: false, badge: false });
    }
  });

  it('every kind row follows the table when hidden', () => {
    for (const kind of KINDS) {
      const r = decide(base({ kind }));
      expect(r).toEqual({ os: REACH_POLICY[kind].os, chime: REACH_POLICY[kind].chime, badge: REACH_POLICY[kind].badge });
    }
  });

  it('refuses a second chime inside the gap', () => {
    expect(decide(base({ now: 102_900, lastChimeAt: 100_000 })).chime).toBe(false);
    expect(decide(base({ now: 103_000, lastChimeAt: 100_000 })).chime).toBe(true);
  });
});

describe('chime limiter', () => {
  it('allows the first, refuses 2.9 s later, allows 3.0 s later', () => {
    expect(CHIME_GAP_MS).toBe(3000);
    expect(chimeAllowed(0, undefined)).toBe(true);
    expect(chimeAllowed(2900, 0)).toBe(false);
    expect(chimeAllowed(3000, 0)).toBe(true);
    const l = new ChimeLimiter();
    expect(l.tryChime(10_000)).toBe(true);
    expect(l.tryChime(12_900)).toBe(false);
    expect(l.tryChime(13_000)).toBe(true);
    expect(l.last).toBe(13_000);
  });
});

describe('reachTag', () => {
  it('uses the same keys as the in-page notices', () => {
    expect(reachTag({ kind: 'ring', from: 'p1' })).toBe('ring:p1');
    expect(reachTag({ kind: 'wave', from: 'p1' })).toBe('wave:p1');
    expect(reachTag({ kind: 'ringResult', from: 'p1' })).toBe('ringResult:p1');
    expect(reachTag({ kind: 'knock', memberId: 'm9' })).toBe('knock:m9');
    expect(reachTag({ kind: 'knockResult', areaId: 'boardroom' })).toBe('knockResult:boardroom');
    expect(reachTag({ kind: 'deskInvite', deskId: 'd3' })).toBe('invite:d3');
  });
  it('falls back to the kind when the id is missing', () => {
    expect(reachTag({ kind: 'ring' })).toBe('ring:');
    expect(reachTag({ kind: 'knock' })).toBe('knock:');
  });
});

describe('reachText', () => {
  const o = { roomName: 'Boardroom', hideNames: false };
  it('words each kind', () => {
    expect(reachText({ kind: 'ring', text: 'Ana' }, o)).toBe('Ana is ringing you');
    expect(reachText({ kind: 'knock', text: 'Ana', areaId: 'b' }, o)).toBe('Ana is knocking at Boardroom');
    expect(reachText({ kind: 'knock', text: 'Ana' }, { hideNames: false })).toBe('Ana is knocking at the room');
    expect(reachText({ kind: 'deskInvite', text: 'Ana' }, o)).toBe('Ana invited you to their desk');
    expect(reachText({ kind: 'wave', text: 'Ana' }, o)).toBe('Ana waved to you');
    expect(reachText({ kind: 'wave', text: 'Ana', reply: true }, o)).toBe('Ana waved back to you');
    expect(reachText({ kind: 'knockResult', ok: true }, o)).toBe('You were let in');
    expect(reachText({ kind: 'knockResult', ok: false }, o)).toBe('Your knock was declined');
    expect(reachText({ kind: 'ringResult', ok: true }, { ...o, fromName: 'Ana' })).toBe('Ana is on the way');
    expect(reachText({ kind: 'ringResult', ok: false }, { ...o, fromName: 'Ana' })).toBe('Ana is not coming over');
  });
  it('a ring result without a known name', () => {
    expect(reachText({ kind: 'ringResult', ok: true }, o)).toBe('They are on their way');
    expect(reachText({ kind: 'ringResult', ok: false }, o)).toBe('They are not coming over');
  });
  it('says Someone without a name, and with hideNames, but keeps room names', () => {
    expect(reachText({ kind: 'ring' }, o)).toBe('Someone is ringing you');
    const h = { roomName: 'Boardroom', hideNames: true };
    expect(reachText({ kind: 'ring', text: 'Ana' }, h)).toBe('Someone is ringing you');
    expect(reachText({ kind: 'knock', text: 'Ana' }, h)).toBe('Someone is knocking at Boardroom');
    expect(reachText({ kind: 'deskInvite', text: 'Ana' }, h)).toBe('Someone invited you to their desk');
    expect(reachText({ kind: 'wave', text: 'Ana' }, h)).toBe('Someone waved to you');
    expect(reachText({ kind: 'ringResult', ok: true }, { ...h, fromName: 'Ana' })).toBe('Someone is on the way');
  });
  it('clamps to 80 characters', () => {
    const long = reachText({ kind: 'ring', text: 'A'.repeat(200) }, o);
    expect(long.length).toBeLessThanOrEqual(80);
  });
  it('is empty text for kinds it does not cover', () => {
    expect(reachText({ kind: 'deskReset' }, o)).toBe('');
  });
});

/** The server's four "ring answer" sentences (server/app.ts, the `ringResult` replies) and the accept, names shown and hidden. */
describe('ring answers, as the desktop notice and the "while you were away" line', () => {
  const now = 1_000_000;
  const shown = { hideNames: false, fromName: 'Ana' };
  const hidden = { hideNames: true, fromName: 'Ana' };
  const line = (msg: Parameters<typeof missedEntry>[0], o: typeof shown) => missedLine([missedEntry(msg, o, now)], now);
  const sentences = [
    'Ana is not coming over.',
    'Ana is in a match.',
    'There is no room beside you.',
    'Ana cannot get in where you are.',
  ];

  it('accepted', () => {
    const msg = { kind: 'ringResult', from: 'p1', ok: true } as const;
    expect(reachText(msg, shown)).toBe('Ana is on the way');
    expect(line(msg, shown)).toBe('While you were away: Ana accepted your ring');
    expect(reachText(msg, hidden)).toBe('Someone is on the way');
    expect(line(msg, hidden)).toBe('While you were away: Someone accepted your ring');
  });

  it.each(sentences)('failed with the server sentence %j: shown as it is, without its last full stop', (text) => {
    const msg = { kind: 'ringResult', from: 'p1', ok: false, text } as const;
    const expected = text.replace(/\.$/, '');
    expect(reachText(msg, shown)).toBe(expected);
    expect(line(msg, shown)).toBe(`While you were away: ${expected}`);
  });

  it.each(sentences)('failed with %j and names hidden: nothing of the sentence is shown', (text) => {
    const msg = { kind: 'ringResult', from: 'p1', ok: false, text } as const;
    expect(reachText(msg, hidden)).toBe('Your ring was not answered');
    expect(line(msg, hidden)).toBe('While you were away: Your ring was not answered');
    expect(missedEntry(msg, hidden, now).name).not.toContain('Ana');
    expect(JSON.stringify(missedEntry(msg, hidden, now))).not.toContain('Ana');
  });

  it('failed without a sentence', () => {
    const msg = { kind: 'ringResult', from: 'p1', ok: false } as const;
    expect(reachText(msg, shown)).toBe('Ana is not coming over');
    expect(line(msg, shown)).toBe('While you were away: Ana is not coming over');
    expect(reachText(msg, { hideNames: false })).toBe('They are not coming over');
  });

  it('never takes the name from the sentence', () => {
    expect(reachText({ kind: 'ringResult', ok: true, text: 'Ben is in a match.' }, shown)).toBe('Ana is on the way');
  });
});

describe('expiredText', () => {
  it('uses the past tense', () => {
    const o = { roomName: 'Boardroom', hideNames: false };
    expect(expiredText({ kind: 'ring', text: 'Ana' }, o)).toBe('Ana rang you');
    expect(expiredText({ kind: 'knock', text: 'Ana' }, o)).toBe('Ana knocked at Boardroom');
    expect(expiredText({ kind: 'deskInvite', text: 'Ana' }, o)).toBe('Ana invited you to their desk');
    expect(expiredText({ kind: 'ring', text: 'Ana' }, { ...o, hideNames: true })).toBe('Someone rang you');
    expect(expiredText({ kind: 'knock', text: 'Ana' }, { hideNames: false })).toBe('Ana knocked at the room');
  });
});

describe('titleFor', () => {
  it('is exactly the base at 0', () => {
    expect(titleFor(0, 'anything')).toBe('Shyft Office');
  });
  it('shows the count and newest text', () => {
    expect(titleFor(1, 'Ana is ringing you')).toBe('(1) Ana is ringing you · Shyft Office');
    expect(titleFor(2, 'Ana waved to you')).toBe('(2) Ana waved to you · Shyft Office');
  });
  it('caps the count display', () => {
    expect(titleFor(9, 'x')).toBe('(9) x · Shyft Office');
    expect(titleFor(10, 'x')).toBe('(9+) x · Shyft Office');
  });
  it('takes a custom base', () => {
    expect(titleFor(0, 'x', 'Base')).toBe('Base');
    expect(titleFor(1, 'x', 'Base')).toBe('(1) x · Base');
  });
});

describe('missed list', () => {
  const o = { roomName: 'Boardroom', hideNames: false };
  const entry = (msg: Parameters<typeof missedEntry>[0], at: number, opts = o) => missedEntry(msg, opts, at);

  it('builds an entry from a message', () => {
    expect(entry({ kind: 'ring', from: 'p1', text: 'Ana' }, 5)).toEqual({ tag: 'ring:p1', kind: 'ring', from: 'p1', name: 'Ana', at: 5 });
    expect(entry({ kind: 'knock', memberId: 'm', text: 'Cy', areaId: 'b' }, 5)).toMatchObject({ kind: 'knock', name: 'Cy', room: 'Boardroom' });
    expect(entry({ kind: 'ring', from: 'p1', text: 'Ana' }, 5, { ...o, hideNames: true }).name).toBe('Someone');
  });

  it('keeps one entry per tag, newest wins, at most 5', () => {
    let list: MissedEntry[] = [];
    list = addMissed(list, entry({ kind: 'ring', from: 'p1', text: 'Ana' }, 1));
    list = addMissed(list, entry({ kind: 'wave', from: 'p2', text: 'Ben' }, 2));
    list = addMissed(list, entry({ kind: 'ring', from: 'p1', text: 'Ana' }, 3));
    expect(list.map((e) => [e.tag, e.at])).toEqual([['wave:p2', 2], ['ring:p1', 3]]);
    for (let i = 0; i < 8; i++) list = addMissed(list, entry({ kind: 'wave', from: `q${i}`, text: 'N' }, 10 + i));
    expect(list).toHaveLength(5);
    expect(list[4]!.tag).toBe('wave:q7');
    expect(list[0]!.tag).toBe('wave:q3');
  });

  it('does not mutate its input', () => {
    const list = [entry({ kind: 'ring', from: 'p1', text: 'Ana' }, 1)];
    addMissed(list, entry({ kind: 'ring', from: 'p2', text: 'Ben' }, 2));
    expect(list).toHaveLength(1);
  });

  it('writes the line', () => {
    const now = 1_000_000;
    const list = [
      entry({ kind: 'ring', from: 'p1', text: 'Ana' }, now - 3 * 60_000),
      entry({ kind: 'wave', from: 'p2', text: 'Ben' }, now - 1000),
      entry({ kind: 'knock', memberId: 'm', text: 'Cy', areaId: 'b' }, now - 1000),
    ];
    expect(missedLine(list, now)).toBe('While you were away: Ana rang (3 min ago) · Ben waved · Cy knocked at Boardroom');
    expect(missedLine([entry({ kind: 'ring', from: 'p1', text: 'Ana' }, now - 20_000)], now)).toBe('While you were away: Ana rang (just now)');
    expect(missedLine([entry({ kind: 'deskInvite', deskId: 'd', text: 'Di' }, now)], now)).toBe('While you were away: Di invited you to their desk');
    expect(missedLine([], now)).toBe('');
  });

  it('picks the most recent ringer who is still online', () => {
    const list = [
      entry({ kind: 'ring', from: 'p1', text: 'Ana' }, 1),
      entry({ kind: 'ring', from: 'p2', text: 'Ben' }, 2),
      entry({ kind: 'wave', from: 'p3', text: 'Cy' }, 3),
    ];
    expect(ringBackTarget(list, () => true)).toEqual({ from: 'p2', name: 'Ben' });
    expect(ringBackTarget(list, (id) => id === 'p1')).toEqual({ from: 'p1', name: 'Ana' });
    expect(ringBackTarget(list, () => false)).toBeUndefined();
    expect(ringBackTarget([], () => true)).toBeUndefined();
  });
});

describe('stillMissed', () => {
  const ring = (at: number): MissedEntry => ({ tag: 'ring:p1', kind: 'ring', from: 'p1', name: 'Ana', at });
  const knock = (at: number): MissedEntry => ({ tag: 'knock:m', kind: 'knock', name: 'Cy', at });
  it('a ring past its life is missed even though its notice is still shown', () => {
    expect(stillMissed(ring(0), 50_000, () => true)).toBe(true);
  });
  it('a fresh ring whose notice is shown is not missed', () => {
    expect(stillMissed(ring(40_000), 50_000, () => true)).toBe(false);
  });
  it('a knock 50 s old with its notice shown is not missed', () => {
    expect(stillMissed(knock(0), 50_000, () => true)).toBe(false);
  });
  it('any entry whose notice is gone is missed', () => {
    expect(stillMissed(ring(40_000), 50_000, () => false)).toBe(true);
    expect(stillMissed(knock(49_000), 50_000, () => false)).toBe(true);
  });
  it('asks about the entry tag', () => {
    const seen: string[] = [];
    stillMissed(ring(40_000), 50_000, (k) => (seen.push(k), true));
    expect(seen).toEqual(['ring:p1']);
  });
});
