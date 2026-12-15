// A small Pointing session for the board's unit tests: Ana (p1, host), Ben (p2) and Cara (p3), all inside and listed.
import { TIMINGS, applyOp, createSession, presence, type PointingSession, type SessionOp } from '../../shared/pointing';
import { type PointingView, viewOf } from '../../shared/pointing-view';

export const SID = '0f8fad5b-d9cb-469f-a165-70867728950e';
export const ana = { member: 'm-ana', isAdmin: false, name: 'Ana' };
export const ben = { member: 'm-ben', isAdmin: false, name: 'Ben' };
export const cara = { member: 'm-cara', isAdmin: false, name: 'Cara' };

export function lobby(): PointingSession {
  const s = createSession({ id: SID, roomId: 'r', roomName: 'Room', member: 'm-ana', name: 'Ana', guest: false, now: 0 }).s!;
  const inside = new Map([
    ['m-ana', { name: 'Ana', guest: false, since: 0 }],
    ['m-ben', { name: 'Ben', guest: false, since: 0 }],
    ['m-cara', { name: 'Cara', guest: false, since: 0 }],
  ]);
  return presence(s, inside, TIMINGS.JOIN_DWELL_MS).s;
}

export const apply = (s: PointingSession, who: typeof ana, op: SessionOp, now = 100): PointingSession => applyOp(s, who, op, now).s;

/** Three tickets in the queue (A-1 on top), nobody turned on but Ben and Cara, not started. */
export function withTickets(s: PointingSession = lobby()): PointingSession {
  return ['A-1', 'A-2', 'A-3'].reduce((acc, k) => apply(acc, ana, { op: 'addTask', key: k, title: `Title ${k}` }), s);
}

/** Started: Ben holds the turn and A-1 sits in the first column (Start places the top ticket). */
export function started(): PointingSession {
  return apply(withTickets(), ana, { op: 'start' }, 200);
}

export const view = (s: PointingSession): PointingView => viewOf(s);

/** The id the server minted for the ticket with this key. */
export const idOf = (s: PointingSession, key: string): string => s.tasks.find((t) => t.key === key)!.id;
