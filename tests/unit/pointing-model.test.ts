import { describe, expect, it } from 'vitest';
import { REFUSAL_TEXT, TIMINGS, applyOp, createSession, presence, type PointingSession, type SessionOp } from '../../shared/pointing';
import { type PointingView, viewOf } from '../../shared/pointing-view';
import { boardModel, type BoardModelInput, type ControlId } from '../../src/pointing/model';

const SID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const ana = { member: 'm-ana', isAdmin: false, name: 'Ana' };
const ben = { member: 'm-ben', isAdmin: false, name: 'Ben' };

/** Ana (p1, host), Ben (p2) and Cara (p3), all inside long enough to be listed. */
function session(): PointingSession {
  let s = createSession({ id: SID, roomId: 'r', roomName: 'Room', member: 'm-ana', name: 'Ana', guest: false, now: 0 }).s!;
  const inside = new Map([
    ['m-ana', { name: 'Ana', guest: false, since: 0 }],
    ['m-ben', { name: 'Ben', guest: false, since: 0 }],
    ['m-cara', { name: 'Cara', guest: false, since: 0 }],
  ]);
  s = presence(s, inside, TIMINGS.JOIN_DWELL_MS).s;
  // Nobody is turned on yet: the creator starts skipped, and so do Ben and Cara here.
  for (const p of ['p2', 'p3']) s = applyOp(s, ana, { op: 'skipPerson', p, skipped: true }, 50).s;
  return s;
}
const apply = (s: PointingSession, who: typeof ana, op: SessionOp) => applyOp(s, who, op, 100).s;
const withTasks = (s: PointingSession) => ['A-1', 'A-2'].reduce((acc, k) => apply(acc, ana, { op: 'addTask', key: k, title: k }), s);

const input = (view: PointingView | null, me: string | null, over: Partial<BoardModelInput> = {}): BoardModelInput => ({
  view, me, guest: false, admin: false, catchingUp: false, endedHere: null, ...over,
});
const on = (m: ReturnType<typeof boardModel>): ControlId[] => [...m.controls].sort();

const EVERYONE_LISTED: ControlId[] = ['addTask'];
const HOST_LIVE: ControlId[] = ['addTask', 'deleteTag', 'deleteTask', 'import', 'makeHost', 'samples', 'skipPerson', 'stack'];

describe('boardModel banner, controls and cue', () => {
  it('not listed yet: read-only, with the shared words and no controls', () => {
    const m = boardModel(input(viewOf(withTasks(session())), null));
    expect(m.banner).toEqual({ kind: 'not-listed', text: REFUSAL_TEXT['not-listed'] });
    expect(on(m)).toEqual([]);
  });

  it('no session: a member can start one, a guest cannot', () => {
    const member = boardModel(input(null, null));
    expect(member.banner.kind).toBe('no-session');
    expect(on(member)).toEqual(['new']);
    expect(member.cue).toBe('No session yet');
    const guest = boardModel(input(null, null, { guest: true }));
    expect(guest.banner.kind).toBe('no-session');
    expect(on(guest)).toEqual([]);
  });

  it('before Start, host with nobody turned on: told to turn someone on, Start hidden', () => {
    const m = boardModel(input(viewOf(session()), 'p1'));
    expect(m.banner).toEqual({ kind: 'turn-on-someone', text: 'Turn at least one person on to start' });
    expect(on(m)).toEqual(['addTask', 'deleteTag', 'deleteTask', 'discard', 'import', 'makeHost', 'samples', 'skipPerson', 'stack']);
    expect(m.cue).toBe('Waiting to start');
  });

  it('before Start, host with someone turned on: ready to press Start', () => {
    const s = apply(session(), ana, { op: 'skipPerson', p: 'p2', skipped: false });
    const m = boardModel(input(viewOf(s), 'p1'));
    expect(m.banner).toEqual({ kind: 'ready', text: 'Ready — press Start' });
    expect(on(m)).toContain('start');
    expect(on(m)).toContain('discard');
    expect(on(m)).not.toContain('end');
  });

  it('before Start, someone else waits for the host and gets no host button', () => {
    const s = apply(session(), ana, { op: 'skipPerson', p: 'p2', skipped: false });
    const m = boardModel(input(viewOf(s), 'p2'));
    expect(m.banner).toEqual({ kind: 'waiting', text: 'Waiting for the host to start' });
    expect(on(m)).toEqual(EVERYONE_LISTED);
  });

  it('an office admin who is not host gets Discard before Start, nothing else of the host\'s', () => {
    const s = apply(session(), ana, { op: 'skipPerson', p: 'p2', skipped: false });
    const m = boardModel(input(viewOf(s), 'p3', { admin: true }));
    expect(on(m)).toEqual(['addTask', 'discard']);
  });

  describe('after Start (Ben holds the turn)', () => {
    const live = () => {
      let s = withTasks(session());
      s = apply(s, ana, { op: 'skipPerson', p: 'p2', skipped: false });
      return apply(s, ana, { op: 'start' });
    };

    it('your turn', () => {
      const v = viewOf(live());
      expect(v.head.turn).toBe('p2');
      const m = boardModel(input(v, 'p2'));
      expect(m.banner).toEqual({ kind: 'mine', text: 'Your turn — drop the top ticket into a column.' });
      expect(on(m)).toEqual(['addTask', 'endTurn']);
      expect(m.cue).toBe('You are pointing');
    });

    it('someone else\'s turn, seen by the host: skip turn, end, and the host set', () => {
      const m = boardModel(input(viewOf(live()), 'p1'));
      expect(m.banner).toEqual({ kind: 'theirs', text: 'Ben is pointing.' });
      expect(on(m)).toEqual([...HOST_LIVE, 'end', 'skipTop', 'skipTurn'].sort());
      expect(m.cue).toBe('Ben is pointing');
    });

    it('someone else\'s turn, seen by a third person: only what everyone listed may do', () => {
      const m = boardModel(input(viewOf(live()), 'p3'));
      expect(m.banner.kind).toBe('theirs');
      expect(on(m)).toEqual(EVERYONE_LISTED);
    });

    it('an office admin who is not host gets End and nothing else', () => {
      const m = boardModel(input(viewOf(live()), 'p3', { admin: true }));
      expect(on(m)).toEqual(['addTask', 'end']);
    });

    it('a host who also holds the turn gets End turn and no Skip turn', () => {
      let s = apply(live(), ana, { op: 'skipPerson', p: 'p1', skipped: false });
      s = apply(s, ben, { op: 'endTurn' });
      const v = viewOf(s);
      expect(v.head.turn).toBe('p1');
      const m = boardModel(input(v, 'p1'));
      expect(m.banner.kind).toBe('mine');
      expect(on(m)).toContain('endTurn');
      expect(on(m)).not.toContain('skipTurn');
      expect(on(m)).toContain('end');
    });

    it('everyone turned off', () => {
      const s = apply(live(), ana, { op: 'skipPerson', p: 'p2', skipped: true });
      const v = viewOf(s);
      expect(v.head.turn).toBeNull();
      const m = boardModel(input(v, 'p1'));
      expect(m.banner).toEqual({ kind: 'all-off', text: 'All participants are turned off — turn one back on to continue' });
      expect(on(m)).not.toContain('skipTurn');
      expect(on(m)).not.toContain('endTurn');
    });

    it('open floor: nothing left in the queue', () => {
      let s = live();
      for (const t of s.tasks.filter((x) => x.column === null)) s = apply(s, ana, { op: 'deleteTask', task: t.id });
      const v = viewOf(s);
      const m = boardModel(input(v, 'p3'));
      expect(m.banner).toEqual({ kind: 'open-floor', text: 'Open floor — anyone can adjust placements' });
      expect(on(boardModel(input(v, 'p1')))).not.toContain('skipTop'); // nothing to skip
    });

    it('a host sees Skip top ticket while the queue has a top ticket', () => {
      const m = boardModel(input(viewOf(live()), 'p1'));
      expect(on(m)).toContain('skipTop');
    });
  });

  describe('ended', () => {
    it('ended here without results (never listed): Session ended once, New session for a member, none for a guest', () => {
      const member = boardModel(input(null, null, { endedHere: 'in-room' }));
      expect(member.banner).toEqual({ kind: 'ended', text: 'Session ended' });
      expect(on(member)).toEqual(['new']);
      expect(member.cue).toBe('Ended');
      expect(on(boardModel(input(null, null, { endedHere: 'in-room', guest: true })))).toEqual([]);
    });

    it('ended here with results: the banner says Session ended, the cue says Results, and New session moves into the results', () => {
      const m = boardModel(input(null, null, { endedHere: 'in-room', resultsShown: true }));
      expect(m.banner).toEqual({ kind: 'ended', text: 'Session ended' });
      expect(m.cue).toBe('Results');
      expect(on(m)).toEqual([]);
    });

    it('"Session ended" is the banner only, in every ended state', () => {
      for (const over of [{ endedHere: 'in-room' as const }, { endedHere: 'in-room' as const, resultsShown: true }, { endedHere: 'left' as const }]) {
        expect(boardModel(input(null, null, over)).cue).not.toBe('Session ended');
      }
    });

    it('left with the summary (room unticked): read-only, no New session', () => {
      const m = boardModel(input(null, null, { endedHere: 'left' }));
      expect(m.banner.kind).toBe('ended');
      expect(on(m)).toEqual([]);
    });
  });

  it('catching up: controls off, Catching up… shown', () => {
    const m = boardModel(input(viewOf(withTasks(session())), 'p1', { catchingUp: true }));
    expect(m.banner).toEqual({ kind: 'catching-up', text: 'Catching up…' });
    expect(on(m)).toEqual([]);
    expect(m.cue).toBe('Catching up…');
  });

  it('a guest listed in a session can take part but never starts or hosts one', () => {
    const m = boardModel(input(viewOf(session()), 'p2', { guest: true }));
    expect(on(m)).toEqual(EVERYONE_LISTED);
  });
});
