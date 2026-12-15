import { describe, expect, it } from 'vitest';
import { PointingEngine } from '../../server/pointing';
import { TIMINGS, applyOp, carryLeftovers, createSession, type PointingSession } from '../../shared/pointing';
import type { ServerMsg } from '../../shared/protocol';
import type { PointingStore } from '../../server/pointing-store';

// The engine with fake deps: no sockets, a clock the test moves. Connection ids `a1`, `b1`… belong to members `ana`, `ben`…

interface Sent {
  to: string;
  msg: ServerMsg;
}

function setup(o: { guests?: string[]; admins?: string[]; arena?: string[]; store?: PointingStore } = {}) {
  const sent: Sent[] = [];
  const clock = { now: 1_000_000 };
  const rooms = new Map([['meet-b', 'Meeting Room B']]);
  let n = 0;
  const memberOf = (id: string) => ({ a: 'ana', b: 'ben', c: 'cy', d: 'dee', w: 'walt', g: 'eph-1' })[id[0]] ?? id;
  const engine = new PointingEngine({
    send: (to, msg) => sent.push({ to, msg }),
    sendText: (to, text) => sent.push({ to, msg: JSON.parse(text) }),
    nameOf: (id) => memberOf(id).replace(/^./, (c) => c.toUpperCase()),
    memberOf,
    isGuest: (id) => memberOf(id).startsWith('eph-') || !!o.guests?.includes(id),
    isAdmin: (id) => !!o.admins?.includes(id),
    inArena: (id) => !!o.arena?.includes(id),
    rooms: () => rooms,
    now: () => clock.now,
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    store: o.store ?? null,
  });
  const op = (id: string, body: Record<string, unknown>) => engine.handle(id, { t: 'pointing', ...body });
  const advance = (ms: number) => {
    clock.now += ms;
    engine.tick();
  };
  const to = (id: string) => sent.filter((s) => s.to === id).map((s) => s.msg);
  const of = <T extends ServerMsg['t']>(id: string, t: T) => to(id).filter((m) => m.t === t) as Extract<ServerMsg, { t: T }>[];
  const clear = () => sent.splice(0);
  return { engine, sent, clock, rooms, op, advance, to, of, clear };
}

/** Ana makes a session, Ben is listed after the short stay, samples loaded, started (Ben's turn). */
function started() {
  const t = setup();
  t.engine.enter('a1', 'meet-b');
  t.engine.enter('b1', 'meet-b');
  t.op('a1', { op: 'new' });
  t.advance(TIMINGS.JOIN_DWELL_MS);
  t.op('a1', { op: 'samples' });
  t.op('a1', { op: 'start' });
  return t;
}

describe('PointingEngine: who gets what', () => {
  it('never sends a room’s session message to someone outside it', () => {
    const t = started();
    t.engine.enter('w1', 'nope'); // not a Pointing Room
    expect(t.of('b1', 'pointingPatch').at(-1)?.patch.head?.turn).toBe('p2');
    t.op('b1', { op: 'move', task: 't4', to: { gap: 1 } });
    t.op('b1', { op: 'comment', task: 't4', text: 'hi' });
    t.op('b1', { op: 'detail', task: 't4' });
    expect(t.of('b1', 'pointingComment')).toHaveLength(1);
    expect(t.of('b1', 'pointingDetail')).toHaveLength(1);
    t.op('a1', { op: 'end' });
    t.advance(60_000);
    expect(t.to('w1')).toEqual([]);
    expect(t.sent.every((s) => s.to === 'a1' || s.to === 'b1')).toBe(true);
  });

  it('answers a refused op to the sender only, with its plain-words text', () => {
    const t = started();
    t.clear();
    t.op('a1', { op: 'move', task: 't4', to: { gap: 0 } });
    expect(t.sent).toEqual([{ to: 'a1', msg: { t: 'pointingRefused', code: 'not-your-turn', text: 'It is not your turn.' } }]);
    t.clear();
    t.op('w1', { op: 'addTask', key: 'X', title: 'X' });
    expect(t.sent).toEqual([{ to: 'w1', msg: expect.objectContaining({ t: 'pointingRefused', code: 'not-in-room' }) }]);
    t.clear();
    t.op('a1', { op: 'nonsense' });
    t.op('a1', { op: 'move', task: '../x', to: { gap: 0 } });
    expect(t.sent).toEqual([]);
  });

  it('sends one patch per connection inside for one move, and none to anyone else', () => {
    const t = started();
    t.engine.enter('b2', 'meet-b'); // Ben's second tab
    t.clear();
    t.op('b1', { op: 'move', task: 't4', to: { gap: 0 } });
    const patches = t.sent.filter((s) => s.msg.t === 'pointingPatch');
    expect(patches.map((s) => s.to).sort()).toEqual(['a1', 'b1', 'b2']);
    expect(new Set(patches.map((s) => JSON.stringify(s.msg))).size).toBe(1);
  });

  it('builds the board text once while a listed person crosses the door 100 times', () => {
    const t = started();
    t.engine.enter('c1', 'meet-b');
    t.advance(TIMINGS.JOIN_DWELL_MS);
    const before = t.engine.stats().boardBuilds;
    for (let i = 0; i < 100; i++) {
      t.engine.leave('c1');
      t.engine.enter('c1', 'meet-b');
    }
    expect(t.engine.stats().boardBuilds - before).toBeLessThanOrEqual(1);
    expect(t.of('c1', 'pointing').filter((m) => m.room !== null)).toHaveLength(102);
  });

  it('gives two people entering their own `me` and their own past list', () => {
    const t = started();
    t.op('a1', { op: 'end' });
    t.clear();
    t.engine.enter('c1', 'meet-b');
    t.engine.enter('a2', 'meet-b');
    const snap = (id: string) => t.of(id, 'pointing').at(-1) as Extract<ServerMsg, { t: 'pointing'; room: string }>;
    expect(snap('c1').me).toBeNull();
    expect(t.of('c1', 'pointingPast').at(-1)?.past).toEqual([]);
    expect(t.of('a2', 'pointingPast').at(-1)?.past).toHaveLength(1);
    t.op('a1', { op: 'new' });
    expect(snap('a2').me).toBe('p1');
    expect(snap('c1').me).toBeNull();
    t.advance(TIMINGS.JOIN_DWELL_MS);
    expect(snap('c1').me).toBe('p3'); // Ben, inside long enough, was listed as p2 when the session was made
  });

  it('sends one patch and one note to the room for a host pass and for a give-back', () => {
    const t = started();
    t.engine.leave('a1');
    t.clear();
    t.advance(TIMINGS.HOST_AWAY_MS);
    const kinds = (id: string) => t.to(id).map((m) => m.t);
    expect(kinds('b1')).toEqual(['pointingPatch', 'pointingNote']);
    expect(t.of('b1', 'pointingNote')[0].text).toBe('Ana left the room: Ben is host until Ana is back');
    expect(t.to('a1')).toEqual([]);
    t.engine.enter('a1', 'meet-b');
    t.clear();
    t.advance(TIMINGS.JOIN_DWELL_MS);
    expect(kinds('b1')).toEqual(['pointingPatch', 'pointingNote']);
    expect(kinds('a1')).toEqual(['pointingPatch', 'pointingNote']);
    expect(t.of('b1', 'pointingNote')[0].text).toBe('Ana is back and is host again');
  });
});

describe('PointingEngine: sessions', () => {
  it('lists the creator at once and refuses a second session or a guest host', () => {
    const t = setup();
    t.engine.enter('a1', 'meet-b');
    t.engine.enter('g1', 'meet-b');
    t.op('a1', { op: 'new' });
    const s = t.of('a1', 'pointing').at(-1);
    expect(s && s.room && s.me).toBe('p1');
    t.op('a1', { op: 'new' });
    expect(t.of('a1', 'pointingRefused').at(-1)?.code).toBe('live-session');
    t.op('b1', { op: 'addTask', key: 'X', title: 'X' }); // b1 never entered
    expect(t.of('b1', 'pointingRefused').map((m) => m.code)).toEqual(['not-in-room']);
  });

  it('refuses a guest’s new session', () => {
    const t = setup();
    t.engine.enter('g1', 'meet-b');
    t.op('g1', { op: 'new' });
    expect(t.of('g1', 'pointingRefused').at(-1)?.code).toBe('guest-host');
  });

  it('ops on a room with no session are refused no-session; sync answers a snapshot', () => {
    const t = setup();
    t.engine.enter('a1', 'meet-b');
    t.op('a1', { op: 'addTask', key: 'X', title: 'X' });
    expect(t.of('a1', 'pointingRefused').at(-1)?.code).toBe('no-session');
    t.op('a1', { op: 'sync' });
    expect(t.of('a1', 'pointing').at(-1)).toEqual({ t: 'pointing', room: 'meet-b', roomName: 'Meeting Room B', me: null, seq: 0, session: null });
  });

  it('keeps arena players out', () => {
    const t = setup({ arena: ['a1'] });
    expect(t.engine.enter('a1', 'meet-b')).toBe(false);
    expect(t.sent).toEqual([]);
  });

  it('ends a session on End: report to those who may open it, then an empty board and the past list', () => {
    const t = started();
    t.engine.enter('c1', 'meet-b'); // inside, not listed yet
    t.clear();
    t.op('a1', { op: 'end' });
    expect(t.to('a1').map((m) => m.t)).toEqual(['pointingReport', 'pointing', 'pointingPast']);
    expect(t.to('c1').map((m) => m.t)).toEqual(['pointing', 'pointingPast']);
    expect(t.of('c1', 'pointingPast')[0].past).toEqual([]);
  });

  it('marks the room empty when the last person leaves, and ends a started session after 15 min', () => {
    const t = started();
    t.engine.leave('a1');
    t.engine.leave('b1');
    t.advance(TIMINGS.IDLE_END_MS - 1);
    expect(t.engine.stats().sessions).toBe(1);
    t.advance(1);
    expect(t.engine.stats().sessions).toBe(0);
    t.engine.enter('a1', 'meet-b');
    expect(t.of('a1', 'pointingPast').at(-1)?.past).toHaveLength(1);
  });

  it('drops a never-started session when its room stays empty 15 min', () => {
    const t = setup();
    t.engine.enter('a1', 'meet-b');
    t.op('a1', { op: 'new' });
    t.engine.leave('a1');
    t.advance(TIMINGS.IDLE_END_MS);
    t.engine.enter('a1', 'meet-b');
    expect(t.of('a1', 'pointingPast').at(-1)?.past).toEqual([]);
    expect(t.engine.stats().sessions).toBe(0);
  });

  it('discards a never-started session: file removed, an empty board then the note to everyone inside, no report', () => {
    const removed: string[] = [];
    const store = { save() {}, remove: (id: string) => removed.push(id), sweep() {}, close() {} } as unknown as PointingStore;
    const t = setup({ store });
    t.engine.enter('a1', 'meet-b');
    t.engine.enter('b1', 'meet-b');
    t.op('a1', { op: 'new' });
    t.advance(TIMINGS.JOIN_DWELL_MS);
    t.op('a1', { op: 'samples' });
    t.clear();
    t.op('b1', { op: 'discard' });
    expect(t.sent).toEqual([{ to: 'b1', msg: expect.objectContaining({ t: 'pointingRefused', code: 'not-host' }) }]);
    t.clear();
    t.op('a1', { op: 'discard' });
    expect(removed).toEqual(['00000000-0000-4000-8000-000000000001']);
    for (const id of ['a1', 'b1']) {
      expect(t.to(id).map((m) => m.t)).toEqual(['pointing', 'pointingNote']);
      expect(t.of(id, 'pointing')[0]).toMatchObject({ room: 'meet-b', me: null, session: null });
      expect(t.of(id, 'pointingNote')[0].text).toBe('Ana discarded the session');
    }
    expect(t.engine.stats().sessions).toBe(0);
    expect(t.engine.importRows('a1', [{ key: 'I-1', title: 'One' }])).toEqual({ refused: 'no-session' });
    t.engine.leave('a1');
    t.engine.enter('a1', 'meet-b');
    expect(t.of('a1', 'pointingPast').at(-1)?.past).toEqual([]);
    t.clear();
    t.op('a1', { op: 'new' });
    expect(t.of('a1', 'pointing').at(-1)).toMatchObject({ me: 'p1', session: expect.anything() });
  });

  it('refuses discard after Start and changes nothing', () => {
    const t = started();
    t.clear();
    t.op('a1', { op: 'discard' });
    expect(t.sent).toEqual([{ to: 'a1', msg: expect.objectContaining({ t: 'pointingRefused', code: 'already-started' }) }]);
    expect(t.engine.stats().sessions).toBe(1);
  });

  it('sends details with the extra fields to the asker only', () => {
    const t = started();
    t.clear();
    t.op('b1', { op: 'detail', task: 't4' });
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]).toMatchObject({ to: 'b1', msg: { t: 'pointingDetail', task: 't4', extra: { estimate: '', project: '', assignee: '' } } });
  });

  it('imports rows for the host inside, answering the counts', () => {
    const t = started();
    expect(t.engine.importRows('a1', [{ key: 'I-1', title: 'One' }, { key: '', title: '' }])).toEqual({ added: 1, skipped: 1, truncated: 0 });
    expect(t.engine.importRows('b1', [{ key: 'I-1', title: 'One' }])).toEqual({ refused: 'not-host' });
    expect(t.engine.importRows('w1', [{ key: 'I-1', title: 'One' }])).toEqual({ refused: 'not-in-room' });
  });

  it('report edits go to everyone inside who may open the report, with a fresh past list', () => {
    const t = started();
    t.op('a1', { op: 'end' });
    const id = t.of('a1', 'pointingReport')[0].report.id;
    t.engine.enter('c1', 'meet-b');
    t.clear();
    t.op('a1', { op: 'scale', session: id, scale: 'linear' });
    expect(t.to('a1').map((m) => m.t)).toEqual(['pointingReport', 'pointingPast']);
    expect(t.to('b1').map((m) => m.t)).toEqual(['pointingReport', 'pointingPast']);
    expect(t.to('c1')).toEqual([]);
    t.op('b1', { op: 'scale', session: id, scale: 'tshirt' });
    expect(t.of('b1', 'pointingRefused').at(-1)?.code).toBe('not-host');
    t.op('c1', { op: 'report', id });
    expect(t.of('c1', 'pointingRefused').at(-1)?.code).toBe('no-report');
    t.op('b1', { op: 'report', id });
    expect(t.of('b1', 'pointingReport').at(-1)?.report.scale).toBe('linear');
  });

  it('an unticked room ends its session, keeps the report and sends report, note and room:null', () => {
    const t = started();
    t.clear();
    t.rooms.delete('meet-b');
    t.engine.roomsChanged();
    expect(t.to('b1').map((m) => m.t)).toEqual(['pointingReport', 'pointingNote', 'pointing']);
    expect(t.of('b1', 'pointing')[0]).toEqual({ t: 'pointing', room: null });
    expect(t.engine.roomOf('b1')).toBeNull();
    t.rooms.set('meet-b', 'Meeting Room B');
    t.engine.enter('b1', 'meet-b');
    expect(t.of('b1', 'pointingPast').at(-1)?.past).toHaveLength(1);
  });

  it('a renamed room shows its new name', () => {
    const t = started();
    t.rooms.set('meet-b', 'Sizing');
    t.engine.roomsChanged();
    const s = t.of('b1', 'pointing').at(-1);
    expect(s && s.room && s.roomName).toBe('Sizing');
    expect(s && s.room && s.session?.head.roomName).toBe('Sizing');
  });

  it('purges reports 12 h after End', () => {
    const t = started();
    t.op('a1', { op: 'end' });
    const id = t.of('a1', 'pointingReport')[0]?.report.id ?? '';
    t.clear();
    t.advance(TIMINGS.RETENTION_MS);
    expect(t.of('a1', 'pointingPast').at(-1)?.past).toEqual([]);
    t.op('a1', { op: 'scale', session: id, scale: 'linear' });
    t.op('a1', { op: 'report', id });
    expect(t.of('a1', 'pointingRefused').map((m) => m.code)).toEqual(['report-expired', 'report-expired']);
  });
});

describe('PointingEngine: turn time', () => {
  /** `started()` with a store that keeps the last saved copy of each session. */
  function timed() {
    const saved = new Map<string, PointingSession>();
    const store = {
      save: (s: PointingSession) => saved.set(s.id, structuredClone(s)),
      remove() {},
      sweep() {},
      close() {},
    } as unknown as PointingStore;
    const t = setup({ store });
    t.engine.enter('a1', 'meet-b');
    t.engine.enter('b1', 'meet-b');
    t.engine.enter('c1', 'meet-b');
    t.op('a1', { op: 'new' });
    t.advance(TIMINGS.JOIN_DWELL_MS);
    t.op('a1', { op: 'samples' });
    t.op('a1', { op: 'start' });
    const last = () => [...saved.values()].at(-1)!;
    const turnMs = (pid: string) => last().participants.find((p) => p.pid === pid)?.turnMs ?? 0;
    return { ...t, saved, last, turnMs };
  }

  it('Ben holds 30 s and ends his turn: 30000 in the patch both people get; no patch while the turn just runs', () => {
    const t = timed();
    const startedAt = t.clock.now;
    expect(t.of('b1', 'pointingPatch').at(-1)?.patch.head?.turnSince).toBe(startedAt);
    t.clear();
    for (let i = 0; i < 29; i++) t.advance(1_000);
    expect(t.sent).toEqual([]);
    t.clock.now += 1_000;
    t.op('b1', { op: 'endTurn' });
    for (const id of ['a1', 'b1', 'c1']) {
      const patch = t.of(id, 'pointingPatch').at(-1)!.patch;
      expect(patch.participants?.find((p) => p.pid === 'p2')?.turnMs).toBe(30_000);
      expect(patch.head?.turnSince).toBe(t.clock.now);
      expect(patch.head?.turn).toBe('p3');
    }
    expect(t.turnMs('p2')).toBe(30_000);
  });

  it('the holder walking out stops the clock at once', () => {
    const t = timed();
    t.clock.now += 4_000;
    t.engine.leave('b1');
    expect(t.turnMs('p2')).toBe(4_000);
    expect(t.last()).not.toHaveProperty('turnSince');
    t.advance(TIMINGS.AWAY_TURN_MS);
    expect(t.turnMs('p2')).toBe(4_000);
    expect(t.last().turn).toBe('p3');
    expect(t.last().turnSince).toBe(t.clock.now);
  });

  it('End adds the open segment to the saved session', () => {
    const t = timed();
    t.clock.now += 12_000;
    t.op('a1', { op: 'end' });
    expect(t.last().endedAt).toBe(t.clock.now);
    expect(t.turnMs('p2')).toBe(12_000);
    expect(t.last()).not.toHaveProperty('turnSince');
  });

  it('an untick adds the open segment to the saved session', () => {
    const t = timed();
    t.clock.now += 9_000;
    t.rooms.delete('meet-b');
    t.engine.roomsChanged();
    expect(t.last().endedAt).toBe(t.clock.now);
    expect(t.turnMs('p2')).toBe(9_000);
    expect(t.last()).not.toHaveProperty('turnSince');
  });

  it('an import that refills an empty queue starts the holder’s clock again', () => {
    const t = setup();
    t.engine.enter('a1', 'meet-b');
    t.engine.enter('b1', 'meet-b');
    t.op('a1', { op: 'new' });
    t.advance(TIMINGS.JOIN_DWELL_MS);
    t.op('a1', { op: 'addTask', key: 'K-1', title: 'One' });
    t.op('a1', { op: 'start' }); // the only ticket is placed: open floor at once
    expect(t.of('b1', 'pointingPatch').at(-1)?.patch.head).not.toHaveProperty('turnSince');
    t.clock.now += 5_000;
    expect(t.engine.importRows('a1', [{ key: 'N-1', title: 'New' }])).toEqual({ added: 1, skipped: 0, truncated: 0 });
    expect(t.of('b1', 'pointingPatch').at(-1)?.patch.head?.turnSince).toBe(t.clock.now);
  });
});

describe('PointingEngine: a new session with the tickets left', () => {
  const rows = [1, 2, 3, 4, 5].map((n) => ({
    key: `K-${n}`,
    title: `Ticket ${n}`,
    description: `About ${n}`,
    issueType: 'Story',
    status: 'To Do',
    priority: n % 2 ? 'High' : 'Low',
    extra: { estimate: `${n}h`, project: 'Web', assignee: 'Dee' },
  }));

  /** Ana hosts in Meeting Room B with Ben listed and Walt inside unlisted; 5 tickets, Start places the first, End. */
  function ended(o: { room?: string } = {}) {
    const saves: PointingSession[] = [];
    const store = { save: (s: PointingSession) => saves.push(structuredClone(s)), remove() {}, sweep() {}, close() {} } as unknown as PointingStore;
    const t = setup({ store });
    t.rooms.set('meet-a', 'Meeting Room A');
    const room = o.room ?? 'meet-b';
    t.engine.enter('a1', room);
    t.engine.enter('b1', room);
    t.op('a1', { op: 'new' });
    t.advance(TIMINGS.JOIN_DWELL_MS);
    t.engine.importRows('a1', rows);
    t.op('a1', { op: 'start' });
    const first = saves.at(-1)!;
    const left = first.tasks.filter((x) => x.column === null);
    t.op('a1', { op: 'tag', task: left[0].id, tag: 'blocked' });
    t.op('b1', { op: 'comment', task: left[1].id, text: 'later' });
    t.op('a1', { op: 'jira', url: 'https://acme.atlassian.net' });
    t.op('a1', { op: 'newTag', name: 'Spike', color: 'blue', task: left[2].id });
    t.op('a1', { op: 'end' });
    const report = t.of('a1', 'pointingReport').at(-1)!.report;
    t.engine.enter('w1', room);
    const last = () => saves.at(-1)!;
    const refusals = (id: string) => t.of(id, 'pointingRefused').map((m) => m.code);
    return { ...t, saves, last, report, endedSession: saves.find((x) => x.id === report.id && x.endedAt !== undefined)!, refusals };
  }

  it('puts the 4 tickets left, in order, into the new session with new ids and their text and tags, nothing placed', () => {
    const t = ended();
    expect(t.report.queue.map((q) => q.key)).toEqual(['K-2', 'K-3', 'K-4', 'K-5']);
    const before = JSON.stringify(t.engine['ended'].get(t.report.id));
    t.op('a1', { op: 'new', carry: t.report.id });
    const s = t.last();
    expect(s.id).not.toBe(t.report.id);
    expect(s.endedAt).toBeUndefined();
    expect(s.startedAt).toBeUndefined();
    expect(s.tasks.map((x) => x.key)).toEqual(['K-2', 'K-3', 'K-4', 'K-5']);
    const oldIds = new Set(t.endedSession.tasks.map((x) => x.id));
    for (const [i, x] of s.tasks.entries()) {
      const was = rows[i + 1];
      expect(oldIds.has(x.id)).toBe(false);
      expect(x).toMatchObject({
        key: was.key, title: was.title, description: was.description, issueType: 'Story', status: 'To Do',
        priority: was.priority, extra: was.extra, column: null, order: i,
      });
      expect('by' in x || 'at' in x).toBe(false);
    }
    // The Jira address and the tags come along: each ticket keeps its own tag, a custom one with its name and colour.
    expect(s.jiraBase).toBe('https://acme.atlassian.net');
    expect(s.tags).toEqual(t.endedSession.tags);
    const spike = t.endedSession.tags.find((g) => !g.builtin)!;
    expect(spike).toMatchObject({ name: 'Spike', color: 'blue' });
    expect(s.tasks.map((x) => x.tag)).toEqual(['blocked', 'ready-for-dev', spike.id, 'ready-for-dev']);
    expect(new Set(s.tasks.map((x) => x.id)).size).toBe(4);
    expect(s.comments).toEqual([]);
    expect(s.columns).toEqual([]);
    // The ended session and its report stay as they were.
    expect(JSON.stringify(t.engine['ended'].get(t.report.id))).toBe(before);
    t.op('a1', { op: 'report', id: t.report.id });
    expect(t.of('a1', 'pointingReport').at(-1)!.report).toEqual(t.report);
    // Everyone inside sees the new board with the 4 tickets.
    const snap = t.of('w1', 'pointing').at(-1) as Extract<ServerMsg, { t: 'pointing'; room: string }>;
    expect(snap.session?.tasks.map((x) => x.key)).toEqual(['K-2', 'K-3', 'K-4', 'K-5']);
    expect(t.refusals('a1')).toEqual([]);
  });

  it('refuses Ben (listed, not host) with not-host and Walt (never listed) with no-report; nothing is made', () => {
    const t = ended();
    const n = t.saves.length;
    t.op('b1', { op: 'new', carry: t.report.id });
    t.op('w1', { op: 'new', carry: t.report.id });
    expect(t.refusals('b1')).toEqual(['not-host']);
    expect(t.refusals('w1')).toEqual(['no-report']);
    expect(t.saves.length).toBe(n);
  });

  it('refuses while a session is live', () => {
    const t = ended();
    t.op('b1', { op: 'new' });
    t.op('a1', { op: 'new', carry: t.report.id });
    expect(t.refusals('a1')).toEqual(['live-session']);
  });

  it('refuses after 12 h with report-expired', () => {
    const t = ended();
    t.advance(TIMINGS.RETENTION_MS);
    t.op('a1', { op: 'new', carry: t.report.id });
    expect(t.refusals('a1')).toEqual(['report-expired']);
    expect(t.last().id).toBe(t.report.id);
  });

  it('refuses another room’s session and an unknown id with no-report', () => {
    const t = ended({ room: 'meet-a' });
    t.engine.enter('a1', 'meet-b');
    t.op('a1', { op: 'new', carry: t.report.id });
    t.op('a1', { op: 'new', carry: '00000000-0000-4000-8000-00000000ffff' });
    expect(t.refusals('a1')).toEqual(['no-report', 'no-report']);
  });

  it('carries only from the room’s newest ended session: an older one opened from the past list is no-report', () => {
    const t = ended();
    t.op('a1', { op: 'new' });
    t.op('a1', { op: 'addTask', key: 'Z-1', title: 'Zed' });
    t.op('a1', { op: 'addTask', key: 'Z-2', title: 'Zed two' });
    t.op('a1', { op: 'start' });
    t.advance(1000);
    t.op('a1', { op: 'end' });
    const newer = t.of('a1', 'pointingReport').at(-1)!.report;
    expect(newer.id).not.toBe(t.report.id);
    t.op('a1', { op: 'new', carry: t.report.id });
    expect(t.refusals('a1')).toEqual(['no-report']);
    t.op('a1', { op: 'new', carry: newer.id });
    expect(t.refusals('a1')).toEqual(['no-report']);
    expect(t.last().tasks.map((x) => x.key)).toEqual(['Z-2']);
  });

  it('lets the original host carry after a stand-in ended it', () => {
    const t = ended();
    const e = t.engine['ended'].get(t.report.id)!;
    e.s = { ...e.s, host: 'p2' }; // Ben stood in at End; Ana is still the original host
    t.op('a1', { op: 'new', carry: t.report.id });
    expect(t.refusals('a1')).toEqual([]);
    expect(t.last().tasks).toHaveLength(4);
  });
});

describe('carryLeftovers (pure)', () => {
  it('copies the Jira address, the tag list and each ticket’s tag, mints ids past from.next and changes neither input', () => {
    const ana = { member: 'm-ana', isAdmin: false };
    const mk = () => createSession({ id: '00000000-0000-4000-8000-000000000001', roomId: 'meet-b', roomName: 'B', member: 'm-ana', name: 'Ana', guest: false, now: 0 }).s!;
    let from = mk();
    for (const [key, title] of [['K-1', 'One'], ['K-2', 'Two'], ['K-3', 'Three']]) from = applyOp(from, ana, { op: 'addTask', key, title }, 0).s;
    const [a, b, c] = from.tasks;
    from = applyOp(from, ana, { op: 'jira', url: 'https://acme.atlassian.net' }, 0).s;
    from = applyOp(from, ana, { op: 'newTag', name: 'Spike', color: 'blue', task: a.id }, 0).s;
    from = applyOp(from, ana, { op: 'newTag', name: 'Gone', color: 'red', task: b.id }, 0).s;
    const gone = from.tags.find((g) => g.name === 'Gone')!;
    from = applyOp(from, ana, { op: 'deleteTag', tag: gone.id }, 0).s; // b is left with no tag
    from = applyOp(from, ana, { op: 'comment', task: c.id, text: 'hi' }, 0).s;
    const fresh = mk();
    const fromBefore = JSON.stringify(from);
    const freshBefore = JSON.stringify(fresh);

    const n = carryLeftovers(fresh, from);

    expect(JSON.stringify(from)).toBe(fromBefore);
    expect(JSON.stringify(fresh)).toBe(freshBefore);
    expect(n.jiraBase).toBe('https://acme.atlassian.net');
    expect(n.tags).toEqual(from.tags);
    expect(n.tags).not.toBe(from.tags);
    expect(n.tags[n.tags.length - 1]).not.toBe(from.tags[from.tags.length - 1]);
    const spike = from.tags.find((g) => g.name === 'Spike')!;
    expect(n.tasks.map((t) => t.tag)).toEqual([spike.id, undefined, 'ready-for-dev']);
    expect('tag' in n.tasks[1]).toBe(false);
    expect(n.tasks.every((t) => t.column === null)).toBe(true);
    expect(n.comments).toEqual([]);
    const used = new Set([...from.tasks.map((t) => t.id), ...from.tags.map((g) => g.id)]);
    expect(n.tasks.some((t) => used.has(t.id))).toBe(false);
    expect(n.next).toBeGreaterThan(from.next);
  });
});
