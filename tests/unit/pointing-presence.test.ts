import { describe, expect, it } from 'vitest';
import {
  type Actor,
  type PointingSession,
  type Presence,
  type SessionOp,
  TIMINGS,
  applyOp,
  createSession,
  presence,
  restored,
  tick,
} from '../../shared/pointing';

const SID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const NAMES: Record<string, string> = { ana: 'Ana', ben: 'Ben', cy: 'Cy', dee: 'Dee', gil: 'Gil' };

/** A room with a fake clock: who is inside since when, and the session it drives through presence() and tick(). */
class Room {
  now = 0;
  inside = new Map<string, Presence>();
  s: PointingSession;
  notes: string[] = [];
  listed: string[] = [];
  ended = false;
  dropped = false;

  constructor(host = 'ana') {
    this.enter(host);
    this.s = createSession({ id: SID, roomId: 'r', roomName: 'Room', member: host, name: NAMES[host], guest: false, now: 0 }).s!;
  }

  enter(member: string, guest = false): void {
    this.inside.set(member, { name: NAMES[member] ?? member, guest, since: this.now });
    this.sync();
  }

  leave(member: string): void {
    this.inside.delete(member);
    this.sync();
  }

  sync(): void {
    if (!this.s) return;
    const r = presence(this.s, this.inside, this.now);
    this.s = r.s;
    this.notes.push(...r.notes);
    this.listed.push(...r.listed);
  }

  /** Moves the clock on in 100 ms steps, running presence() and tick() like the server's timer. */
  wait(ms: number): void {
    const end = this.now + ms;
    while (this.now < end) {
      this.now = Math.min(end, this.now + 100);
      this.sync();
      const t = tick(this.s, this.now);
      this.s = t.s;
      this.notes.push(...t.notes);
      if (t.end) this.ended = true;
      if (t.drop) this.dropped = true;
    }
  }

  op(member: string, op: SessionOp) {
    const actor: Actor = { member, isAdmin: false };
    const r = applyOp(this.s, actor, op, this.now);
    if (!r.refused) this.s = r.s;
    return r;
  }

  pid(member: string): string {
    return this.s.participants.find((p) => p.member === member)!.pid;
  }

  has(member: string): boolean {
    return this.s.participants.some((p) => p.member === member);
  }
}

/** Ana hosts; Ben, Cy and Dee are listed in that order; one ticket waits; started (Ben's turn). */
function started(): Room {
  const r = new Room();
  for (const m of ['ben', 'cy', 'dee']) {
    r.enter(m);
    r.wait(TIMINGS.JOIN_DWELL_MS);
  }
  r.op('ana', { op: 'addTask', key: 'K1', title: 'One' });
  r.op('ana', { op: 'addTask', key: 'K2', title: 'Two' });
  expect(r.op('ana', { op: 'start' }).refused).toBeUndefined();
  return r;
}

describe('joining', () => {
  it('a passer-by inside for 2.9 s is not listed; at 3 s they are, and reported as just listed', () => {
    const r = new Room();
    r.enter('ben');
    r.wait(2900);
    expect(r.has('ben')).toBe(false);
    r.wait(100);
    expect(r.has('ben')).toBe(true);
    expect(r.listed).toEqual(['ben']);
    expect(r.s.participants.find((p) => p.member === 'ben')).toMatchObject({ name: 'Ben', skipped: false, joinedAt: 3000 });
  });

  it('before Start a passer-by who leaves drops off the list', () => {
    const r = new Room();
    r.enter('ben');
    r.wait(3000);
    r.leave('ben');
    expect(r.has('ben')).toBe(false);
  });

  it('after Start someone who leaves keeps their place, greyed', () => {
    const r = started();
    r.leave('cy');
    expect(r.s.participants.find((p) => p.member === 'cy')?.awaySince).toBe(r.now);
  });

  it('names follow the office name', () => {
    const r = started();
    r.inside.set('ben', { name: 'Benjamin', guest: false, since: 0 });
    r.sync();
    expect(r.s.participants.find((p) => p.member === 'ben')?.name).toBe('Benjamin');
  });

  it('nothing changes when nothing happened (the same object comes back)', () => {
    const r = started();
    const before = r.s;
    expect(presence(before, r.inside, r.now + 1).s).toBe(before);
    expect(tick(before, r.now + 1).s).toBe(before);
  });
});

describe('turns while away', () => {
  it('passes the turn at 10 s, not at 9.9 s, and the person returns to their old place', () => {
    const r = started();
    const [ben, cy] = [r.pid('ben'), r.pid('cy')];
    expect(r.s.turn).toBe(ben);
    r.leave('ben');
    r.wait(9900);
    expect(r.s.turn).toBe(ben);
    r.wait(100);
    expect(r.s.turn).toBe(cy);
    r.enter('ben');
    expect(r.s.participants.find((p) => p.member === 'ben')?.awaySince).toBeUndefined();
    r.op('cy', { op: 'endTurn' });
    expect(r.s.turn).toBe(r.pid('dee'));
    r.op('dee', { op: 'endTurn' });
    expect(r.s.turn).toBe(ben);
  });

  it('a listed person who was away is present again at once (no wait)', () => {
    const r = started();
    r.leave('cy');
    r.wait(60_000);
    r.enter('cy');
    expect(r.s.participants.find((p) => p.member === 'cy')?.awaySince).toBeUndefined();
  });

  it('with everyone gone the turn clears, and comes back to the first who returns', () => {
    const r = started();
    for (const m of ['ana', 'ben', 'cy', 'dee']) r.leave(m);
    r.wait(10_000);
    expect(r.s.turn).toBeNull();
    r.enter('dee');
    expect(r.s.turn).toBe(r.pid('dee'));
  });
});

describe('host while away', () => {
  it('host away 119 s is still host; at 120 s host goes to the turn holder, not the earliest joiner', () => {
    const r = started();
    r.op('ben', { op: 'endTurn' }); // Cy's turn; Ben joined first.
    r.leave('ana');
    r.wait(119_000);
    expect(r.s.host).toBe('p1');
    r.wait(1000);
    expect(r.s.host).toBe(r.pid('cy'));
    expect(r.s.hostHome).toBe('p1');
    expect(r.notes).toContain('Ana left the room: Cy is host until Ana is back');
  });

  it('turn holder a guest: the next non-guest in turn order; a guest never becomes host', () => {
    const r = new Room();
    r.enter('ben');
    r.enter('gil', true);
    r.wait(TIMINGS.JOIN_DWELL_MS);
    r.enter('dee');
    r.wait(TIMINGS.JOIN_DWELL_MS);
    r.op('ana', { op: 'addTask', key: 'K1', title: 'One' });
    r.op('ana', { op: 'addTask', key: 'K2', title: 'Two' });
    r.op('ana', { op: 'start' });
    r.op('ben', { op: 'endTurn' });
    expect(r.s.turn).toBe(r.pid('gil'));
    r.leave('ana');
    r.wait(TIMINGS.HOST_AWAY_MS);
    expect(r.s.host).toBe(r.pid('dee'));

    const g = new Room();
    g.enter('gil', true);
    g.wait(TIMINGS.JOIN_DWELL_MS);
    g.leave('ana');
    g.wait(TIMINGS.HOST_AWAY_MS + 5000);
    expect(g.s.host).toBe('p1');
  });

  it('before Start: the first in the rotation; the creator stays listed and gets host back on return', () => {
    const r = new Room();
    for (const m of ['ben', 'cy']) {
      r.enter(m);
      r.wait(TIMINGS.JOIN_DWELL_MS);
    }
    r.leave('ana');
    r.wait(TIMINGS.HOST_AWAY_MS);
    expect(r.s.host).toBe(r.pid('ben'));
    expect(r.has('ana')).toBe(true);
    r.enter('ana');
    r.wait(TIMINGS.JOIN_DWELL_MS);
    expect(r.s.host).toBe('p1');
  });

  it('the original returns: host after 3 s inside, not at 2.9 s; the stand-in is refused afterwards', () => {
    const r = started();
    r.leave('ana');
    r.wait(TIMINGS.HOST_AWAY_MS);
    const ben = r.pid('ben');
    expect(r.s.host).toBe(ben);
    r.enter('ana');
    r.wait(2900);
    expect(r.s.host).toBe(ben);
    r.wait(100);
    expect(r.s.host).toBe('p1');
    expect(r.notes).toContain('Ana is back and is host again');
    expect(r.op('ben', { op: 'stack', on: false }).refused).toBe('not-host');
  });

  it('a stand-in hands host to Cy; the original returns and is host again', () => {
    const r = started();
    r.leave('ana');
    r.wait(TIMINGS.HOST_AWAY_MS);
    expect(r.op('ben', { op: 'host', to: r.pid('cy') }).refused).toBeUndefined();
    expect(r.s.host).toBe(r.pid('cy'));
    r.enter('ana');
    r.wait(TIMINGS.JOIN_DWELL_MS);
    expect(r.s.host).toBe('p1');
  });

  it('a stand-in who leaves for 2 min is replaced the same way', () => {
    const r = started();
    r.leave('ana');
    r.wait(TIMINGS.HOST_AWAY_MS);
    expect(r.s.host).toBe(r.pid('ben'));
    r.leave('ben');
    r.wait(TIMINGS.HOST_AWAY_MS);
    expect(r.s.host).toBe(r.pid('cy'));
    expect(r.notes).toContain('Ben left the room: Cy is host until Ana is back');
  });

  it('the original hands host to Ben on purpose, leaves 3 min and returns: Ben stays host', () => {
    const r = started();
    r.op('ana', { op: 'host', to: r.pid('ben') });
    r.leave('ana');
    r.wait(180_000);
    r.enter('ana');
    r.wait(TIMINGS.JOIN_DWELL_MS + 1000);
    expect(r.s.host).toBe(r.pid('ben'));
    expect(r.s.hostHome).toBe(r.pid('ben'));
  });

  it('notes never carry a member id', () => {
    const r = started();
    r.leave('ana');
    r.wait(TIMINGS.HOST_AWAY_MS);
    r.enter('ana');
    r.wait(TIMINGS.JOIN_DWELL_MS);
    for (const n of r.notes) for (const m of ['ana', 'ben', 'cy', 'dee']) expect(n).not.toContain(m);
  });
});

describe('the empty room', () => {
  it('ends a started session after 15 min empty and keeps it', () => {
    const r = started();
    for (const m of ['ana', 'ben', 'cy', 'dee']) r.leave(m);
    expect(r.s.emptySince).toBe(r.now);
    r.wait(TIMINGS.IDLE_END_MS - 100);
    expect(r.ended).toBe(false);
    r.wait(100);
    expect(r.ended).toBe(true);
    expect(r.s.endedAt).toBe(r.now);
  });

  it('drops a never-started session after 15 min empty', () => {
    const r = new Room();
    r.leave('ana');
    r.wait(TIMINGS.IDLE_END_MS);
    expect(r.dropped).toBe(true);
  });

  it('someone coming back clears the empty clock', () => {
    const r = started();
    for (const m of ['ana', 'ben', 'cy', 'dee']) r.leave(m);
    r.wait(60_000);
    r.enter('cy');
    expect(r.s.emptySince).toBeUndefined();
    r.wait(TIMINGS.IDLE_END_MS);
    expect(r.ended).toBe(false);
  });

  it('after End nothing passes or comes back', () => {
    const r = started();
    r.op('ana', { op: 'end' });
    const frozen = r.s;
    r.leave('ben');
    r.leave('ana');
    r.wait(TIMINGS.HOST_AWAY_MS + 1000);
    expect(r.s).toBe(frozen);
  });
});

describe('restored', () => {
  it('marks everyone away since load time and starts the empty clock again', () => {
    const r = started();
    const s = restored(r.s, 500_000);
    expect(s.participants.every((p) => p.awaySince === 500_000)).toBe(true);
    expect(s.emptySince).toBe(500_000);
    expect(tick(s, 500_000 + 1000).s.turn).toBe(r.s.turn);
  });

  it('a restored session nobody returns to ends at 15 min (started) or is dropped (never started)', () => {
    const live = restored(started().s, 1_000_000);
    expect(tick(live, 1_000_000 + TIMINGS.IDLE_END_MS - 1).end).toBeUndefined();
    const t = tick(live, 1_000_000 + TIMINGS.IDLE_END_MS);
    expect(t.end).toBe(true);
    expect(t.s.endedAt).toBe(1_000_000 + TIMINGS.IDLE_END_MS);

    const idle = restored(new Room().s, 1_000_000);
    expect(tick(idle, 1_000_000 + TIMINGS.IDLE_END_MS).drop).toBe(true);
  });

  it('leaves an ended session alone', () => {
    const r = started();
    r.op('ana', { op: 'end' });
    expect(restored(r.s, 9)).toBe(r.s);
  });
});
