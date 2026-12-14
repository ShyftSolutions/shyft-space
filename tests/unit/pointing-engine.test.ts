import { describe, expect, it } from 'vitest';
import { PointingEngine } from '../../server/pointing';
import { TIMINGS } from '../../shared/pointing';
import type { ServerMsg } from '../../shared/protocol';

// The engine with fake deps: no sockets, a clock the test moves. Connection ids `a1`, `b1`… belong to members `ana`, `ben`…

interface Sent {
  to: string;
  msg: ServerMsg;
}

function setup(o: { guests?: string[]; admins?: string[]; arena?: string[] } = {}) {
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
