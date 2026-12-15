import { describe, expect, it } from 'vitest';
import {
  CONNECTING_TEXT_AFTER_MS,
  CallTimings,
  callTileState,
  formatAll,
  formatLink,
  routeKind,
  voiceBytes,
  type LinkTiming,
  type TileCallInput,
} from '../../src/call-timings';

function input(over: Partial<TileCallInput> = {}): TileCallInput {
  return {
    connectedOnce: false,
    lost: false,
    micOn: true,
    heard: false,
    wasLive: false,
    dropped: false,
    since: 0,
    now: 0,
    ...over,
  };
}

describe('callTileState', () => {
  it('uses 400 ms as the wait before the text shows', () => {
    expect(CONNECTING_TEXT_AFTER_MS).toBe(400);
  });

  it('a fresh link that is not connected: no text before 400 ms, text at 400, textAt = 400', () => {
    const a = callTileState(input({ now: 0 }));
    expect(a).toEqual({ connecting: true, showText: false, textAt: 400 });
    expect(callTileState(input({ now: 399 }))).toEqual({ connecting: true, showText: false, textAt: 400 });
    expect(callTileState(input({ now: 400 }))).toEqual({ connecting: true, showText: true, textAt: null });
    expect(callTileState(input({ now: 5000 })).showText).toBe(true);
  });

  it('textAt counts from since, not from zero', () => {
    expect(callTileState(input({ since: 1000, now: 1100 }))).toEqual({
      connecting: true,
      showText: false,
      textAt: 1400,
    });
  });

  it('connected, mic on, no voice yet: still connecting', () => {
    const s = callTileState(input({ connectedOnce: true, micOn: true, heard: false, now: 100 }));
    expect(s.connecting).toBe(true);
    expect(s.showText).toBe(false);
    expect(callTileState(input({ connectedOnce: true, micOn: true, heard: false, now: 450 })).showText).toBe(true);
  });

  it('connected and heard: live', () => {
    expect(callTileState(input({ connectedOnce: true, heard: true, now: 900 }))).toEqual({
      connecting: false,
      showText: false,
      textAt: null,
    });
  });

  it('connected, mic off, not heard: live (a silent sender sends no packets)', () => {
    expect(callTileState(input({ connectedOnce: true, micOn: false, heard: false, now: 900 })).connecting).toBe(false);
  });

  it('was live before, mic turned on later, not heard: stays live', () => {
    const s = callTileState(input({ connectedOnce: true, wasLive: true, micOn: true, heard: false, now: 5000 }));
    expect(s).toEqual({ connecting: false, showText: false, textAt: null });
  });

  it('lost: connecting with the text at once', () => {
    const s = callTileState(input({ lost: true, connectedOnce: true, heard: true, wasLive: true, since: 0, now: 10 }));
    expect(s).toEqual({ connecting: true, showText: true, textAt: null });
  });

  it('dropped and rebuilt but not connected yet: text at once', () => {
    const s = callTileState(input({ dropped: true, wasLive: true, connectedOnce: false, since: 100, now: 110 }));
    expect(s).toEqual({ connecting: true, showText: true, textAt: null });
  });

  it('a follow rebuild of a live call: connecting, no text for the first 200 ms, textAt = rebuild + 400', () => {
    const s = callTileState(input({ wasLive: true, connectedOnce: false, heard: true, since: 5000, now: 5200 }));
    expect(s).toEqual({ connecting: true, showText: false, textAt: 5400 });
    expect(callTileState(input({ wasLive: true, connectedOnce: false, heard: true, since: 5000, now: 5400 })).showText).toBe(
      true,
    );
  });
});

const UP = { connectedOnce: true, lost: false };
const DOWN = { connectedOnce: false, lost: false };

describe('CallTimings recorder', () => {
  it('link starts a record at the given time with nothing else set', () => {
    const t = new CallTimings();
    t.link('a', 1000);
    const [r] = t.list();
    expect(r).toMatchObject({ id: 'a', linkedAt: 1000, rebuilds: 0, wasLive: false, dropped: false, since: 1000 });
    expect(r.path).toBeUndefined();
    expect(r.ended).toBeUndefined();
    expect(r.route).toBeNull();
  });

  it('first value wins per step', () => {
    const t = new CallTimings();
    t.link('a', 0);
    t.step('a', 'path', 100);
    t.step('a', 'path', 900);
    t.step('a', 'up', 200);
    t.step('a', 'up', 800);
    t.step('a', 'sound', 300);
    t.step('a', 'sound', 700);
    const [r] = t.list();
    expect(r.path).toBe(100);
    expect(r.up).toBe(200);
    expect(r.sound).toBe(300);
  });

  it('step on an unknown person does nothing', () => {
    const t = new CallTimings();
    expect(t.step('nobody', 'path', 5)).toBeNull();
    expect(t.list()).toEqual([]);
  });

  it('link twice keeps the first record', () => {
    const t = new CallTimings();
    t.link('a', 0);
    t.step('a', 'path', 50);
    t.link('a', 500);
    expect(t.list()).toHaveLength(1);
    expect(t.list()[0].linkedAt).toBe(0);
    expect(t.list()[0].path).toBe(50);
  });

  it('rebuilt keeps linkedAt and counts', () => {
    const t = new CallTimings();
    t.link('a', 100);
    t.rebuilt('a', 600);
    t.rebuilt('a', 900);
    const [r] = t.list();
    expect(r.linkedAt).toBe(100);
    expect(r.rebuilds).toBe(2);
    // never live, so the connecting spell still starts at the link
    expect(r.since).toBe(100);
  });

  it('rebuilt restarts the 400 ms clock only for a call that was live and is not dropped', () => {
    const t = new CallTimings();
    t.link('a', 0);
    t.step('a', 'sound', 300);
    t.tile('a', UP, true, 350); // live
    t.rebuilt('a', 5000);
    expect(t.list()[0].since).toBe(5000);
    expect(t.tile('a', DOWN, true, 5200)).toEqual({ connecting: true, showText: false, textAt: 5400 });
    expect(t.tile('a', DOWN, true, 5400).showText).toBe(true);
  });

  it('tile latches live and wasLive, and live keeps the first time', () => {
    const t = new CallTimings();
    t.link('a', 0);
    expect(t.tile('a', UP, true, 100).connecting).toBe(true);
    expect(t.list()[0].live).toBeUndefined();
    t.step('a', 'sound', 200);
    expect(t.tile('a', UP, true, 250).connecting).toBe(false);
    expect(t.list()[0]).toMatchObject({ live: 250, wasLive: true });
    t.tile('a', UP, true, 900);
    expect(t.list()[0].live).toBe(250);
    // the other side turned the mic off then on again: still live
    expect(t.tile('a', UP, true, 1000).connecting).toBe(false);
  });

  it('a person with the mic off is live as soon as the connection is up', () => {
    const t = new CallTimings();
    t.link('a', 0);
    expect(t.tile('a', DOWN, false, 50).connecting).toBe(true);
    expect(t.tile('a', UP, false, 120).connecting).toBe(false);
    expect(t.list()[0].live).toBe(120);
  });

  it('lost latches dropped; the rebuilt connection keeps the text at once; live again clears dropped', () => {
    const t = new CallTimings();
    t.link('a', 0);
    t.step('a', 'sound', 100);
    t.tile('a', UP, true, 150);
    const lost = t.tile('a', { connectedOnce: true, lost: true }, true, 6000);
    expect(lost).toEqual({ connecting: true, showText: true, textAt: null });
    expect(t.list()[0].dropped).toBe(true);
    t.rebuilt('a', 6010);
    // dropped: the clock is not restarted
    expect(t.list()[0].since).toBe(0);
    expect(t.tile('a', DOWN, true, 6020)).toEqual({ connecting: true, showText: true, textAt: null });
    // up again: live with no new wait for voice
    expect(t.tile('a', UP, true, 7000).connecting).toBe(false);
    expect(t.list()[0].dropped).toBe(false);
  });

  it('tile for a person with no record says not connecting (no text)', () => {
    const t = new CallTimings();
    expect(t.tile('ghost', DOWN, true, 0)).toEqual({ connecting: false, showText: false, textAt: null });
    expect(t.list()).toEqual([]);
  });

  it('is due once when live and picture are both set (picture last)', () => {
    const t = new CallTimings();
    t.link('a', 0);
    t.step('a', 'sound', 100);
    t.tile('a', UP, true, 110);
    const due = t.step('a', 'picture', 200);
    expect(due).not.toBeNull();
    expect(due?.id).toBe('a');
    expect(t.step('a', 'picture', 300)).toBeNull();
    expect(t.unlink('a', 400)).toBeNull(); // already reported
  });

  it('is due once when live and picture are both set (live last): takeDue after tile', () => {
    const t = new CallTimings();
    t.link('a', 0);
    expect(t.step('a', 'picture', 80)).toBeNull();
    t.step('a', 'sound', 100);
    t.tile('a', UP, true, 110);
    expect(t.takeDue('a')?.id).toBe('a');
    expect(t.takeDue('a')).toBeNull();
    expect(t.unlink('a', 400)).toBeNull();
  });

  it('is not due while only one of live and picture is set', () => {
    const t = new CallTimings();
    t.link('a', 0);
    t.step('a', 'sound', 100);
    t.tile('a', UP, true, 110);
    expect(t.takeDue('a')).toBeNull();
  });

  it('unlink returns the record when it was not yet due, marks it ended, and only once', () => {
    const t = new CallTimings();
    t.link('a', 100);
    t.step('a', 'path', 150);
    const due = t.unlink('a', 900);
    expect(due).toMatchObject({ id: 'a', linkedAt: 100, path: 150, ended: 900 });
    expect(t.unlink('a', 950)).toBeNull();
    expect(t.list()[0].ended).toBe(900);
  });

  it('unlink of an unknown person gives null', () => {
    expect(new CallTimings().unlink('x', 1)).toBeNull();
  });

  it('steps after unlink are ignored', () => {
    const t = new CallTimings();
    t.link('a', 0);
    t.unlink('a', 10);
    expect(t.step('a', 'path', 20)).toBeNull();
    expect(t.list()[0].path).toBeUndefined();
  });

  it('linking again after an unlink starts a fresh record; the ended one stays in the list', () => {
    const t = new CallTimings();
    t.link('a', 0);
    t.unlink('a', 10);
    t.link('a', 50);
    const l = t.list();
    expect(l).toHaveLength(2);
    expect(l[0]).toMatchObject({ linkedAt: 50 });
    expect(l[0].ended).toBeUndefined();
    expect(l[1]).toMatchObject({ linkedAt: 0, ended: 10 });
  });

  it('list is newest first and capped at 10, ended ones kept', () => {
    const t = new CallTimings();
    for (let i = 0; i < 14; i++) {
      t.link('p' + i, i * 10);
      if (i % 2 === 0) t.unlink('p' + i, i * 10 + 5);
    }
    const l = t.list();
    expect(l).toHaveLength(10);
    expect(l.map((r) => r.id)).toEqual(['p13', 'p12', 'p11', 'p10', 'p9', 'p8', 'p7', 'p6', 'p5', 'p4']);
    expect(l[1].ended).toBe(125);
    expect(l[0].ended).toBeUndefined();
  });

  it('route is stored on the record', () => {
    const t = new CallTimings();
    t.link('a', 0);
    t.route('a', 'relayed');
    expect(t.list()[0].route).toBe('relayed');
  });

  it('mic gives ready minus asked, and null before it is set', () => {
    const t = new CallTimings();
    expect(t.micReadyMs()).toBeNull();
    t.mic(1000, 1230);
    expect(t.micReadyMs()).toBe(230);
  });

  it('clear forgets everything', () => {
    const t = new CallTimings();
    t.link('a', 0);
    t.mic(0, 5);
    t.clear();
    expect(t.list()).toEqual([]);
    expect(t.micReadyMs()).toBeNull();
    expect(t.step('a', 'path', 1)).toBeNull();
  });
});

describe('voiceBytes', () => {
  const rtp = (bytesReceived: unknown, type = 'inbound-rtp'): Record<string, unknown> => ({ id: 'x', type, bytesReceived });

  it('is 0 for no reports', () => {
    expect(voiceBytes([])).toBe(0);
  });

  it('is 0 when no inbound-rtp report is there', () => {
    expect(voiceBytes([rtp(900, 'outbound-rtp'), rtp(900, 'transport'), { id: 'c', type: 'codec' }])).toBe(0);
  });

  it('is the received bytes of an inbound-rtp report', () => {
    expect(voiceBytes([rtp(0)])).toBe(0);
    expect(voiceBytes([rtp(1234)])).toBe(1234);
  });

  it('is the largest among several inbound-rtp reports', () => {
    expect(voiceBytes([rtp(10), rtp(500), rtp(40), rtp(9999, 'outbound-rtp')])).toBe(500);
  });

  it('ignores a value that is not a finite number', () => {
    expect(voiceBytes([rtp(undefined), rtp('12'), rtp(NaN), rtp(Infinity), rtp(-5), rtp(null)])).toBe(0);
    expect(voiceBytes([rtp(NaN), rtp(70)])).toBe(70);
  });

  it('reads any iterable, such as a stats map\'s values', () => {
    const m = new Map<string, Record<string, unknown>>([['a', rtp(33)]]);
    expect(voiceBytes(m.values())).toBe(33);
  });
});

describe('CallTimings.awaitsVoice and hasLive', () => {
  const up = { connectedOnce: true, lost: false };

  it('awaits voice for an active link with no voice step that has not been live', () => {
    const t = new CallTimings();
    expect(t.awaitsVoice('a')).toBe(false); // no record
    t.link('a', 0);
    expect(t.awaitsVoice('a')).toBe(true);
    expect(t.hasLive('a')).toBe(false);
  });

  it('stops awaiting once the voice step is set', () => {
    const t = new CallTimings();
    t.link('a', 0);
    t.step('a', 'sound', 10);
    expect(t.awaitsVoice('a')).toBe(false);
  });

  it('stops awaiting once the tile has been live (their mic off), and hasLive says so', () => {
    const t = new CallTimings();
    t.link('a', 0);
    t.tile('a', up, false, 100);
    expect(t.awaitsVoice('a')).toBe(false);
    expect(t.hasLive('a')).toBe(true);
  });

  it('stops awaiting when the link ends', () => {
    const t = new CallTimings();
    t.link('a', 0);
    t.unlink('a', 5);
    expect(t.awaitsVoice('a')).toBe(false);
    expect(t.hasLive('a')).toBe(false);
  });
});

describe('routeKind', () => {
  const chromium = (local: string, remote: string): Record<string, unknown>[] => [
    { id: 'T01', type: 'transport', selectedCandidatePairId: 'CP1' },
    { id: 'CP0', type: 'candidate-pair', localCandidateId: 'L9', remoteCandidateId: 'R9', nominated: false },
    { id: 'CP1', type: 'candidate-pair', localCandidateId: 'L1', remoteCandidateId: 'R1', nominated: true, state: 'succeeded' },
    { id: 'L1', type: 'local-candidate', candidateType: local },
    { id: 'R1', type: 'remote-candidate', candidateType: remote },
    { id: 'L9', type: 'local-candidate', candidateType: 'relay' },
    { id: 'R9', type: 'remote-candidate', candidateType: 'relay' },
  ];

  it('Chromium: host, srflx, prflx on both sides is direct', () => {
    expect(routeKind(chromium('host', 'host'))).toBe('direct');
    expect(routeKind(chromium('srflx', 'host'))).toBe('direct');
    expect(routeKind(chromium('prflx', 'srflx'))).toBe('direct');
  });

  it('Chromium: relay on either side is relayed (the selected pair decides, not other pairs)', () => {
    expect(routeKind(chromium('relay', 'host'))).toBe('relayed');
    expect(routeKind(chromium('host', 'relay'))).toBe('relayed');
    expect(routeKind(chromium('relay', 'relay'))).toBe('relayed');
  });

  const firefox = (local: string, remote: string): Record<string, unknown>[] => [
    { id: 'CPa', type: 'candidate-pair', localCandidateId: 'La', remoteCandidateId: 'Ra', nominated: false, state: 'failed' },
    { id: 'CPb', type: 'candidate-pair', localCandidateId: 'Lb', remoteCandidateId: 'Rb', nominated: true, state: 'succeeded', selected: true },
    { id: 'La', type: 'local-candidate', candidateType: 'relay' },
    { id: 'Ra', type: 'remote-candidate', candidateType: 'relay' },
    { id: 'Lb', type: 'local-candidate', candidateType: local },
    { id: 'Rb', type: 'remote-candidate', candidateType: remote },
  ];

  it('Firefox: the nominated, succeeded, selected pair decides', () => {
    expect(routeKind(firefox('host', 'srflx'))).toBe('direct');
    expect(routeKind(firefox('host', 'relay'))).toBe('relayed');
    expect(routeKind(firefox('relay', 'host'))).toBe('relayed');
  });

  it('Firefox: a nominated, succeeded pair without selected still counts', () => {
    const reports = firefox('host', 'host').map((r) => {
      if (r.id !== 'CPb') return r;
      return { ...r, selected: undefined };
    });
    expect(routeKind(reports)).toBe('direct');
  });

  it('empty or unusable stats give unknown', () => {
    expect(routeKind([])).toBe('unknown');
    expect(routeKind([{ id: 'x', type: 'inbound-rtp' }])).toBe('unknown');
    expect(routeKind([{ id: 'T', type: 'transport', selectedCandidatePairId: 'missing' }])).toBe('unknown');
    // a pair whose candidates are not in the report
    expect(
      routeKind([
        { id: 'T', type: 'transport', selectedCandidatePairId: 'P' },
        { id: 'P', type: 'candidate-pair', localCandidateId: 'L', remoteCandidateId: 'R' },
      ]),
    ).toBe('unknown');
  });

  it('works on any iterable, not only arrays', () => {
    const m = new Map(chromium('host', 'host').map((r) => [String(r.id), r] as const));
    expect(routeKind(m.values())).toBe('direct');
  });
});

function rec(over: Partial<LinkTiming> = {}): LinkTiming {
  return {
    id: 'a',
    linkedAt: 1000,
    route: null,
    rebuilds: 0,
    wasLive: false,
    dropped: false,
    since: 1000,
    reported: false,
    ...over,
  };
}

describe('formatLink / formatAll', () => {
  it('shows each step in ms after the link, rounded', () => {
    const line = formatLink(
      rec({ path: 1120.4, up: 1250.6, sound: 1400, picture: 1520, live: 1410, route: 'direct' }),
      'Ana',
    );
    expect(line).toContain('Ana');
    expect(line).toContain('path 120 ms');
    expect(line).toContain('up 251 ms');
    expect(line).toContain('voice 400 ms');
    expect(line).toContain('picture 520 ms');
    expect(line).toContain('live 410 ms');
    expect(line).toContain('direct');
    expect(line).not.toContain('(ended)');
  });

  it('shows missing steps as a dash', () => {
    const line = formatLink(rec({ path: 1100 }), 'Ana');
    expect(line).toContain('path 100 ms');
    expect(line).toContain('up –');
    expect(line).toContain('voice –');
    expect(line).toContain('picture –');
    expect(line).toContain('live –');
    expect(line).not.toMatch(/up – ms/);
  });

  it('marks ended links and shows the rebuild count and an unknown route', () => {
    const line = formatLink(rec({ ended: 3000, rebuilds: 2, route: null }), 'Ana');
    expect(line).toContain('(ended)');
    expect(line).toContain('rebuilds 2');
    expect(line).toContain('route –');
  });

  it('formatAll has an ISO time header, the microphone line and one line per link', () => {
    const at = new Date('2026-12-13T18:00:00.000Z');
    const out = formatAll([rec({ id: 'a', path: 1100 }), rec({ id: 'b', ended: 2000 })], 230.4, (id) => id.toUpperCase(), at);
    const lines = out.split('\n');
    expect(lines[0]).toContain('2026-12-13T18:00:00.000Z');
    expect(out).toContain('Microphone ready: 230 ms');
    expect(out).toContain('A');
    expect(out).toContain('B');
    expect(lines.filter((l) => l.includes('(ended)'))).toHaveLength(1);
  });

  it('formatAll with no microphone reading and no links', () => {
    const out = formatAll([], null, (id) => id, new Date('2026-12-13T18:00:00.000Z'));
    expect(out).toContain('Microphone ready: –');
    expect(out).toContain('No calls yet');
  });
});
