import { beforeEach, describe, expect, it } from 'vitest';
import { TIMINGS, applyOp, createSession, presence, type PointingSession } from '../../shared/pointing';
import { type PointingPatch, type PointingView, viewOf } from '../../shared/pointing-view';
import type { PointingReport } from '../../shared/pointing-report';
import type { PointingClientMsg, PointingServerMsg } from '../../shared/protocol';
import { boardModel } from '../../src/pointing/model';
import { recentList } from '../../src/pointing/recent';
import { resultsPlan } from '../../src/pointing/results';
import { PENDING_MS, PointingClient, REPORT_BURST_MS, SYNC_RETRY_MS, type ChangeKind } from '../../src/pointing/client';

const SID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const OTHER_SID = '1f8fad5b-d9cb-469f-a165-70867728950e';

/** A started session: Ana hosts, Ben is in the rotation, three tickets wait in the queue. */
function started(): PointingSession {
  let s = createSession({ id: SID, roomId: 'r', roomName: 'Room', member: 'm-ana', name: 'Ana', guest: false, now: 0 }).s!;
  const inside = new Map([
    ['m-ana', { name: 'Ana', guest: false, since: 0 }],
    ['m-ben', { name: 'Ben', guest: false, since: 0 }],
  ]);
  s = presence(s, inside, TIMINGS.JOIN_DWELL_MS).s;
  const ana = { member: 'm-ana', isAdmin: false, name: 'Ana' };
  for (const k of ['A-1', 'A-2', 'A-3']) s = applyOp(s, ana, { op: 'addTask', key: k, title: `Task ${k}` }, 10).s;
  return applyOp(s, ana, { op: 'start' }, 20).s;
}

const report = (id: string): PointingReport =>
  ({ id, roomName: 'Room', createdAt: 0, endedAt: 5, deleteAt: 99, scale: 'fibonacci', stats: {}, columns: [], tasks: [] }) as unknown as PointingReport;

interface Rig {
  client: PointingClient;
  sent: PointingClientMsg[];
  changes: ChangeKind[];
  clock: { t: number };
  view: PointingView;
  snapshot(seq?: number, session?: PointingView | null, me?: string | null, room?: string): void;
}

function rig(): Rig {
  const sent: PointingClientMsg[] = [];
  const changes: ChangeKind[] = [];
  const clock = { t: 1_000_000 };
  const client = new PointingClient({ send: (m) => sent.push(m), now: () => clock.t });
  client.onChange = (k) => changes.push(k);
  const view = viewOf(started());
  const r: Rig = {
    client, sent, changes, clock, view,
    snapshot(seq = 1, session = view, me = 'p2', room = 'r') {
      client.onMessage({ t: 'pointing', room, roomName: 'Snapshot Room', me, seq, session });
    },
  };
  return r;
}

const patchMsg = (seq: number, patch: PointingPatch): PointingServerMsg => ({ t: 'pointingPatch', seq, patch });

describe('PointingClient snapshots and patches', () => {
  let r: Rig;
  beforeEach(() => {
    r = rig();
  });

  it('a snapshot sets the room, its own room name (not the head\'s), me, seq and the view', () => {
    r.snapshot(4);
    expect(r.client.room).toBe('r');
    expect(r.client.roomName).toBe('Snapshot Room');
    expect(r.client.me).toBe('p2');
    expect(r.client.seq).toBe(4);
    expect(r.client.view).toEqual(r.view);
    expect(r.changes).toEqual(['board']);
  });

  it('me comes from the latest snapshot (null until listed, then a pid)', () => {
    r.snapshot(1, r.view, null);
    expect(r.client.me).toBeNull();
    r.snapshot(1, r.view, 'p2');
    expect(r.client.me).toBe('p2');
  });

  it('a patch with seq + 1 is applied', () => {
    r.snapshot(1);
    const turn = r.view.head.turn;
    r.client.onMessage(patchMsg(2, { head: { ...r.view.head, turn: turn === 'p2' ? 'p1' : 'p2' } }));
    expect(r.client.seq).toBe(2);
    expect(r.client.view!.head.turn).not.toBe(turn);
    expect(r.changes.at(-1)).toBe('board');
    expect(r.sent).toEqual([]);
  });

  it('a seq gap sends one sync, ignores patches until a snapshot, and shows "Catching up"', () => {
    r.snapshot(1);
    r.client.onMessage(patchMsg(3, { head: { ...r.view.head, stackMode: false } }));
    expect(r.sent).toEqual([{ t: 'pointing', op: 'sync' }]);
    expect(r.client.catchingUp).toBe(true);
    // The patch that fits the old seq is not applied while waiting.
    r.client.onMessage(patchMsg(2, { head: { ...r.view.head, stackMode: false } }));
    expect(r.client.view!.head.stackMode).toBe(true);
    expect(r.sent).toHaveLength(1);
    r.snapshot(5);
    expect(r.client.catchingUp).toBe(false);
    expect(r.client.seq).toBe(5);
    r.client.onMessage(patchMsg(6, { head: { ...r.view.head, stackMode: false } }));
    expect(r.client.view!.head.stackMode).toBe(false);
  });

  it('sends no second sync within 10 s, even after a snapshot and a new gap', () => {
    r.snapshot(1);
    r.client.onMessage(patchMsg(9, {}));
    expect(r.sent).toHaveLength(1);
    r.clock.t += 1000;
    r.snapshot(9);
    r.clock.t += 1000;
    r.client.onMessage(patchMsg(20, {}));
    expect(r.sent).toHaveLength(1);
    expect(r.client.catchingUp).toBe(true);
    r.clock.t += SYNC_RETRY_MS - 2000;
    r.client.tick();
    expect(r.sent).toHaveLength(2); // the retry covers it
  });

  it('keeps asking every 10 s until a snapshot comes (the first sync may have been dropped by the limit)', () => {
    r.snapshot(1);
    r.client.onMessage(patchMsg(7, {}));
    expect(r.sent).toHaveLength(1);
    r.clock.t += SYNC_RETRY_MS - 1;
    r.client.tick();
    expect(r.sent).toHaveLength(1);
    r.clock.t += 1;
    r.client.tick();
    expect(r.sent).toHaveLength(2);
    r.clock.t += SYNC_RETRY_MS;
    r.client.tick();
    expect(r.sent).toHaveLength(3);
    r.snapshot(7);
    r.clock.t += SYNC_RETRY_MS * 3;
    r.client.tick();
    expect(r.sent).toHaveLength(3);
  });

  it('a patch before any snapshot is ignored without a sync', () => {
    r.client.onMessage(patchMsg(1, {}));
    expect(r.sent).toEqual([]);
    expect(r.client.view).toBeNull();
  });

  it('a snapshot without a session (none yet) clears the view and keeps the room', () => {
    r.snapshot(0, null, null);
    expect(r.client.room).toBe('r');
    expect(r.client.view).toBeNull();
  });

  it('reset() forgets everything (lost connection) and reports it', () => {
    r.snapshot(1);
    r.client.reset();
    expect(r.client.room).toBeNull();
    expect(r.client.view).toBeNull();
    expect(r.client.me).toBeNull();
    expect(r.client.catchingUp).toBe(false);
    expect(r.changes.at(-1)).toBe('left');
  });

  it('act() sends one pointing message for the op', () => {
    r.client.act({ op: 'end' });
    expect(r.sent).toEqual([{ t: 'pointing', op: 'end' }]);
  });
});

describe('PointingClient pending drops (E1)', () => {
  let r: Rig;
  const task = () => r.view.tasks.find((t) => t.column !== null)!.id;
  beforeEach(() => {
    r = rig();
    r.snapshot(1);
  });

  it('is pending for 3 s, then clears by itself', () => {
    r.client.markPending('t1', r.clock.t);
    expect(r.client.isPending('t1', r.clock.t)).toBe(true);
    expect(r.client.isPending('t2', r.clock.t)).toBe(false);
    expect(r.client.isPending('t1', r.clock.t + PENDING_MS - 1)).toBe(true);
    expect(r.client.isPending('t1', r.clock.t + PENDING_MS)).toBe(false);
  });

  it('tick() re-draws when a mark runs out, so "placing…" goes away without any message', () => {
    r.client.markPending('t1');
    r.changes.length = 0;
    r.clock.t += PENDING_MS - 1;
    r.client.tick();
    expect(r.changes).toEqual([]);
    r.clock.t += 1;
    r.client.tick();
    expect(r.changes).toEqual(['board']);
    expect(r.client.isPending('t1')).toBe(false);
  });

  it('clears on a patch that names the task in tasks', () => {
    const id = task();
    r.client.markPending(id);
    r.client.markPending('t99');
    r.client.onMessage(patchMsg(2, { tasks: [r.view.tasks.find((t) => t.id === id)!] }));
    expect(r.client.isPending(id)).toBe(false);
    expect(r.client.isPending('t99')).toBe(true); // another task's mark stays
  });

  it('clears on a patch that names the task in removed', () => {
    r.client.markPending('t1');
    r.client.onMessage(patchMsg(2, { removed: ['t1'] }));
    expect(r.client.isPending('t1')).toBe(false);
  });

  it('clears on any refusal, and the refusal text is the server\'s', () => {
    r.client.markPending('t1');
    r.client.markPending('t2');
    r.client.onMessage({ t: 'pointingRefused', code: 'not-your-turn', text: 'It is not your turn.' });
    expect(r.client.isPending('t1')).toBe(false);
    expect(r.client.isPending('t2')).toBe(false);
    expect(r.client.refusal).toMatchObject({ code: 'not-your-turn', text: 'It is not your turn.' });
    expect(r.changes).toContain('refused');
  });

  it('clears on any snapshot', () => {
    r.client.markPending('t1');
    r.snapshot(2);
    expect(r.client.isPending('t1')).toBe(false);
  });

  it('a patch that names other tasks leaves the mark alone', () => {
    r.client.markPending('t1');
    r.client.onMessage(patchMsg(2, { head: { ...r.view.head, stackMode: false } }));
    expect(r.client.isPending('t1')).toBe(true);
  });
});

describe('PointingClient room: null (E4)', () => {
  let r: Rig;
  beforeEach(() => {
    r = rig();
    r.snapshot(1);
    r.changes.length = 0;
  });

  it('a normal walk-out closes everything and says left', () => {
    r.client.onMessage({ t: 'pointing', room: null });
    expect(r.client.room).toBeNull();
    expect(r.client.view).toBeNull();
    expect(r.client.endedHere).toBeNull();
    expect(r.changes).toEqual(['left']);
  });

  it('walking out after a normal End (the report came earlier than 1 s before) closes as usual', () => {
    r.client.onMessage({ t: 'pointingReport', report: report(SID) });
    r.clock.t += REPORT_BURST_MS + 1;
    r.client.onMessage({ t: 'pointing', room: null });
    expect(r.client.endedHere).toBeNull();
    expect(r.changes.at(-1)).toBe('left');
  });

  it('the report of the live session within the second before: the ended summary stays, read-only', () => {
    r.client.onMessage({ t: 'pointingReport', report: report(SID) });
    r.client.onMessage({ t: 'pointingNote', text: 'This room is no longer a Pointing Room.' });
    r.clock.t += REPORT_BURST_MS;
    r.client.onMessage({ t: 'pointing', room: null });
    expect(r.client.room).toBeNull();
    expect(r.client.view).toBeNull();
    expect(r.client.endedHere).toBe('left');
    expect(r.client.endedReport?.id).toBe(SID);
    expect(r.client.note?.text).toBe('This room is no longer a Pointing Room.');
    expect(r.changes.at(-1)).toBe('left-with-report');
  });

  it('a report of a different session does not keep the board', () => {
    r.client.onMessage({ t: 'pointingReport', report: report(OTHER_SID) });
    r.client.onMessage({ t: 'pointing', room: null });
    expect(r.client.endedHere).toBeNull();
    expect(r.changes.at(-1)).toBe('left');
  });

  it('closeEnded() clears the kept summary; a new snapshot also replaces it', () => {
    r.client.onMessage({ t: 'pointingReport', report: report(SID) });
    r.client.onMessage({ t: 'pointing', room: null });
    r.client.closeEnded();
    expect(r.client.endedHere).toBeNull();
    expect(r.client.endedReport).toBeNull();
    r.client.onMessage({ t: 'pointingReport', report: report(SID) });
    r.client.onMessage({ t: 'pointing', room: null });
    r.snapshot(1, null, null, 'other-room');
    expect(r.client.endedHere).toBeNull();
  });

  it('a lost connection drops the kept summary too', () => {
    r.client.onMessage({ t: 'pointingReport', report: report(SID) });
    r.client.onMessage({ t: 'pointing', room: null });
    r.client.reset();
    expect(r.client.endedHere).toBeNull();
  });
});

describe('PointingClient end of a session in the room', () => {
  it('End: the report, then a snapshot without a session, shows the ended summary with New session allowed', () => {
    const r = rig();
    r.snapshot(1);
    r.client.onMessage({ t: 'pointingReport', report: report(SID) });
    r.snapshot(0, null, null);
    expect(r.client.endedHere).toBe('in-room');
    expect(r.client.endedReport?.id).toBe(SID);
  });

  it('someone who may not open the report still sees that a started session ended', () => {
    const r = rig();
    r.snapshot(1);
    r.snapshot(0, null, null);
    expect(r.client.endedHere).toBe('in-room');
    expect(r.client.endedReport).toBeNull();
  });

  it('a session that never started and vanishes (discard) is not an ended session', () => {
    const r = rig();
    const fresh = viewOf(createSession({ id: SID, roomId: 'r', roomName: 'Room', member: 'm-ana', name: 'Ana', guest: false, now: 0 }).s!);
    r.snapshot(1, fresh, 'p1');
    r.snapshot(0, null, null);
    expect(r.client.endedHere).toBeNull();
  });

  it('a new session replaces the summary', () => {
    const r = rig();
    r.snapshot(1);
    r.snapshot(0, null, null);
    r.snapshot(1, r.view, 'p2');
    expect(r.client.endedHere).toBeNull();
  });
});

describe('PointingClient walking back into a room after End', () => {
  const A = SID;
  const B = OTHER_SID;
  const line = (id: string, endedAt: number) => ({ id, endedAt, deleteAt: endedAt + 99, tasks: 3, points: 4 });
  const reports = (r: Rig) => r.sent.filter((m) => m.t === 'pointing' && m.op === 'report');

  it('no session + a past list: asks for the newest report and shows it as ended here', () => {
    const r = rig();
    r.snapshot(0, null, null);
    expect(r.client.endedHere).toBeNull();
    r.client.onMessage({ t: 'pointingPast', past: [line(A, 9), line(B, 5)] });
    expect(reports(r)).toEqual([{ t: 'pointing', op: 'report', id: A }]);
    expect(r.client.endedHere).toBe('in-room');
    expect(r.client.results).toBeNull(); // until the report arrives
    r.client.onMessage(reportMsg(A, true));
    expect(r.client.results).toMatchObject({ mode: 'ended-here', mayEdit: true });
    expect(r.client.results?.report.id).toBe(A);
  });

  it('a live session afterwards clears it', () => {
    const r = rig();
    r.snapshot(0, null, null);
    r.client.onMessage({ t: 'pointingPast', past: [line(A, 9)] });
    r.client.onMessage(reportMsg(A));
    r.snapshot(1, r.view, 'p2');
    expect(r.client.results).toBeNull();
    expect(r.client.endedHere).toBeNull();
  });

  it('a live session at entry is never covered by the past list', () => {
    const r = rig();
    r.snapshot(1);
    r.client.onMessage({ t: 'pointingPast', past: [line(A, 9)] });
    expect(reports(r)).toEqual([]);
    expect(r.client.endedHere).toBeNull();
  });

  it('an empty past list keeps "No session yet"', () => {
    const r = rig();
    r.snapshot(0, null, null);
    r.client.onMessage({ t: 'pointingPast', past: [] });
    expect(reports(r)).toEqual([]);
    expect(r.client.endedHere).toBeNull();
  });

  it('a refused report goes back to "No session yet"', () => {
    const r = rig();
    r.snapshot(0, null, null);
    r.client.onMessage({ t: 'pointingPast', past: [line(A, 9)] });
    r.client.onMessage({ t: 'pointingRefused', code: 'report-expired', text: 'gone' });
    expect(r.client.endedHere).toBeNull();
    expect(r.client.results).toBeNull();
    r.client.onMessage({ t: 'pointingPast', past: [line(A, 9)] });
    expect(reports(r)).toHaveLength(1); // once per visit
  });

  it('the list of the room I just left is not used for the room I enter', () => {
    const r = rig();
    r.snapshot(0, null, null, 'r');
    r.client.onMessage({ t: 'pointingPast', past: [line(A, 9)] });
    r.client.onMessage({ t: 'pointing', room: null });
    r.snapshot(0, null, null, 'r2');
    expect(reports(r)).toHaveLength(1); // only the first room's
    r.client.onMessage({ t: 'pointingPast', past: [] });
    expect(r.client.endedHere).toBeNull();
  });

  it('walking in straight from another pointing room with a live board still shows the results of the new room', () => {
    const r = rig();
    r.snapshot(1, r.view, 'p2', 'r1');
    r.snapshot(0, null, null, 'r2'); // no room: null in between
    r.client.onMessage({ t: 'pointingPast', past: [line(B, 5)] });
    expect(reports(r)).toEqual([{ t: 'pointing', op: 'report', id: B }]);
    r.client.onMessage(reportMsg(B));
    expect(r.client.results?.mode).toBe('ended-here');
    expect(r.client.results?.report.id).toBe(B);
  });

  it('walking in and out within a second leaves no stale results', () => {
    const r = rig();
    r.snapshot(0, null, null);
    r.client.onMessage({ t: 'pointingPast', past: [line(A, 9)] });
    r.client.onMessage(reportMsg(A));
    r.clock.t += 600;
    r.client.onMessage({ t: 'pointing', room: null });
    expect(r.changes.at(-1)).toBe('left');
    expect(r.client.endedHere).toBeNull();
  });

  it('not again after the person closed it in the same visit', () => {
    const r = rig();
    r.snapshot(0, null, null);
    r.client.onMessage({ t: 'pointingPast', past: [line(A, 9)] });
    r.client.onMessage(reportMsg(A));
    r.client.closeEnded();
    r.client.onMessage({ t: 'pointingPast', past: [line(A, 9), line(B, 5)] });
    expect(reports(r)).toHaveLength(1);
    expect(r.client.endedHere).toBeNull();
  });

  it('someone who stayed through End sees no change (no extra report asked for)', () => {
    const r = rig();
    r.snapshot(1);
    r.client.onMessage(reportMsg(A, true));
    r.snapshot(0, null, null);
    r.client.onMessage({ t: 'pointingPast', past: [line(B, 3), line(A, 9)] });
    expect(reports(r)).toEqual([]);
    expect(r.client.results?.report.id).toBe(A);
    expect(r.client.results?.mode).toBe('ended-here');
  });

  it('the board says "Session ended" with the results, "No session yet" with none', () => {
    const r = rig();
    r.snapshot(0, null, null);
    const banner = () => boardModel({ view: r.client.view, me: r.client.me, guest: false, admin: false, catchingUp: false, endedHere: r.client.endedHere, resultsShown: r.client.endedResults !== null }).banner.kind;
    r.client.onMessage({ t: 'pointingPast', past: [] });
    expect(banner()).toBe('no-session');
  });
});

describe('PointingClient other messages', () => {
  let r: Rig;
  beforeEach(() => {
    r = rig();
    r.snapshot(1);
    r.changes.length = 0;
  });

  it('stores notes and reports them', () => {
    r.client.onMessage({ t: 'pointingNote', text: 'Ana left the room: Ben is host until Ana is back' });
    expect(r.client.note?.text).toBe('Ana left the room: Ben is host until Ana is back');
    expect(r.changes).toEqual(['note']);
  });

  it('keeps the last report and reports it', () => {
    r.client.onMessage({ t: 'pointingReport', report: report(SID) });
    expect(r.client.report?.id).toBe(SID);
    expect(r.changes).toEqual(['report']);
  });

  it('stores the past list and asks for a redraw, so the board shows it', () => {
    r.client.onMessage({ t: 'pointingPast', past: [{ id: OTHER_SID, endedAt: 1, deleteAt: 2, tasks: 3, points: 4 }] });
    expect(r.client.past).toHaveLength(1);
    expect(r.changes).toEqual(['past']);
  });

  it('routes details and comments by ticket', () => {
    const extra = { estimate: '3', project: 'P', assignee: 'Sam' };
    r.client.onMessage({ t: 'pointingDetail', task: 't1', description: 'Long text', extra, comments: [] });
    expect(r.client.detail.get('t1')?.description).toBe('Long text');
    const c = { id: 'm1', task: 't1', by: 'p2', name: 'Ben', text: 'needs API', at: 5 };
    r.client.onMessage({ t: 'pointingComment', task: 't1', comment: c });
    r.client.onMessage({ t: 'pointingComment', task: 't1', comment: c }); // a repeat adds nothing
    expect(r.client.detail.get('t1')?.comments).toEqual([c]);
    expect(r.changes).toEqual(['detail', 'comment', 'comment']);
  });

  it('a comment for a ticket whose details are not open is not stored', () => {
    r.client.onMessage({ t: 'pointingComment', task: 't9', comment: { id: 'm1', task: 't9', by: 'p2', name: 'Ben', text: 'x', at: 5 } });
    expect(r.client.detail.has('t9')).toBe(false);
  });

  it('a different session clears the stored details', () => {
    const extra = { estimate: '', project: '', assignee: '' };
    r.client.onMessage({ t: 'pointingDetail', task: 't1', description: 'd', extra, comments: [] });
    r.snapshot(0, null, null);
    expect(r.client.detail.size).toBe(0);
  });
});

const reportMsg = (id: string, mayEdit?: true): PointingServerMsg => (mayEdit ? { t: 'pointingReport', report: report(id), mayEdit } : { t: 'pointingReport', report: report(id) });

describe('PointingClient results (ended here, left, past)', () => {
  let r: Rig;
  beforeEach(() => {
    r = rig();
    r.snapshot(1);
  });

  it('keeps mayEdit with the report (host only); another report without it clears it', () => {
    r.client.onMessage(reportMsg(SID, true));
    expect(r.client.mayEdit).toBe(true);
    r.client.onMessage(reportMsg(SID));
    expect(r.client.mayEdit).toBe(false);
  });

  it('End: results are "ended-here" with mayEdit; they need the report as well as the end', () => {
    r.client.onMessage(reportMsg(SID, true));
    expect(r.client.results).toBeNull(); // the session is still live
    r.snapshot(0, null, null);
    expect(r.client.results).toMatchObject({ mode: 'ended-here', mayEdit: true });
    expect(r.client.results?.report.id).toBe(SID);
  });

  it('someone who may not open the report has no results (they keep "Session ended" only)', () => {
    r.snapshot(0, null, null);
    expect(r.client.endedHere).toBe('in-room');
    expect(r.client.results).toBeNull();
  });

  it('a host edit (same id) replaces the report and its mayEdit', () => {
    r.client.onMessage(reportMsg(SID, true));
    r.snapshot(0, null, null);
    const edited = { ...report(SID), roomName: 'Edited' };
    r.client.onMessage({ t: 'pointingReport', report: edited });
    expect(r.client.results?.report.roomName).toBe('Edited');
    expect(r.client.results?.mayEdit).toBe(false);
  });

  it('after the room closed the same report is read-only: mode left, never editable', () => {
    r.client.onMessage(reportMsg(SID, true));
    r.client.onMessage({ t: 'pointing', room: null });
    expect(r.client.results).toMatchObject({ mode: 'left', mayEdit: false });
  });

  it('after End the past list arrives last: the redraw it asks for gives the carry label and Recent the ended session', () => {
    // The server sends the report, then the updated past list; the board draws from client.past on every change.
    const drawn: { label: string | null; recent: string[] }[] = [];
    r.client.onChange = () => {
      const res = r.client.results;
      const plan = res ? resultsPlan(res.report, res.mode, res.mayEdit, { live: r.client.view !== null, past: r.client.past, canNew: true, note: null }) : null;
      drawn.push({ label: plan?.newSession?.label ?? null, recent: recentList(r.client.past).map((x) => x.id) });
    };
    const withQueue = { ...report(SID), people: [], queue: [{ id: 'q1', key: 'Q-1', title: 'Left', jira: null }, { id: 'q2', key: 'Q-2', title: 'Left too', jira: null }] };
    r.client.onMessage({ t: 'pointingReport', report: withQueue, mayEdit: true });
    r.snapshot(0, null, null);
    r.client.onMessage({ t: 'pointingReport', report: withQueue, mayEdit: true });
    r.client.onMessage({ t: 'pointingPast', past: [{ id: OTHER_SID, endedAt: 1, deleteAt: 2, tasks: 3, points: 4 }, { id: SID, endedAt: 5, deleteAt: 99, tasks: 3, points: 4 }] });
    expect(drawn[drawn.length - 1]).toEqual({ label: 'New session with 2 tickets left', recent: [SID, OTHER_SID] });
  });

  describe('openPast', () => {
    beforeEach(() => {
      r.snapshot(0, null, null);
      r.sent.length = 0;
      r.changes.length = 0;
    });

    it('asks the server for that id and shows nothing until it arrives', () => {
      r.client.openPast(OTHER_SID);
      expect(r.sent).toEqual([{ t: 'pointing', op: 'report', id: OTHER_SID }]);
      expect(r.client.results).toBeNull();
    });

    it('opens only the id it asked for; mayEdit comes with it', () => {
      r.client.openPast(OTHER_SID);
      r.client.onMessage(reportMsg(OTHER_SID, true));
      expect(r.client.results).toMatchObject({ mode: 'past', mayEdit: true });
      expect(r.client.results?.report.id).toBe(OTHER_SID);
      expect(r.changes).toContain('report');
    });

    it('a report nobody asked for (not live here, not the ended one, not opened) is ignored', () => {
      r.client.onMessage(reportMsg(OTHER_SID));
      expect(r.client.results).toBeNull();
      expect(r.client.report?.id).not.toBe(OTHER_SID);
      expect(r.changes).toEqual([]);
    });

    it('C4: showing past B, a report for A arrives: B stays', () => {
      r.client.onMessage(reportMsg(SID, true)); // A, the one that ended here (a host edit)
      r.client.openPast(OTHER_SID);
      r.client.onMessage(reportMsg(OTHER_SID));
      r.client.onMessage(reportMsg(SID, true));
      expect(r.client.results?.mode).toBe('past');
      expect(r.client.results?.report.id).toBe(OTHER_SID);
    });

    it('past B over a different past C: the report for C does not replace B', () => {
      const C = '2f8fad5b-d9cb-469f-a165-70867728950e';
      r.client.openPast(OTHER_SID);
      r.client.onMessage(reportMsg(OTHER_SID));
      r.client.onMessage(reportMsg(C));
      expect(r.client.results?.report.id).toBe(OTHER_SID);
    });

    it('Close returns to the results that ended here', () => {
      r.client.openPast(OTHER_SID);
      r.client.onMessage(reportMsg(OTHER_SID));
      r.changes.length = 0;
      r.client.closePast();
      expect(r.client.results?.mode).not.toBe('past');
      expect(r.changes).toEqual(['report']);
    });

    it('a refusal of the report (gone, expired) stops the wait; other refusals do not', () => {
      r.client.openPast(OTHER_SID);
      r.client.onMessage({ t: 'pointingRefused', code: 'not-host', text: 'x' });
      r.client.onMessage(reportMsg(OTHER_SID));
      expect(r.client.results?.mode).toBe('past');
      r.client.closePast();
      r.client.openPast(OTHER_SID);
      r.client.onMessage({ t: 'pointingRefused', code: 'report-expired', text: 'x' });
      r.client.onMessage(reportMsg(OTHER_SID)); // late: nobody is waiting for it any more
      expect(r.client.results?.mode).not.toBe('past');
    });

    it('a new session beginning closes an opened past report; a re-sent snapshot of the same session does not', () => {
      r.client.openPast(OTHER_SID);
      r.client.onMessage(reportMsg(OTHER_SID));
      r.snapshot(1, r.view, 'p2');
      expect(r.client.results?.mode).not.toBe('past');
      r.client.openPast(OTHER_SID);
      r.client.onMessage(reportMsg(OTHER_SID));
      r.snapshot(2, r.view, 'p2');
      expect(r.client.results?.mode).toBe('past');
    });

    it('reset() forgets an opened past report', () => {
      r.client.openPast(OTHER_SID);
      r.client.onMessage(reportMsg(OTHER_SID));
      r.client.reset();
      expect(r.client.results).toBeNull();
    });
  });

  describe('untick (room: null) and an opened past report (C4)', () => {
    it('past B opened just before walking out: no read-only summary of B', () => {
      r.snapshot(0, null, null);
      r.client.openPast(OTHER_SID);
      r.client.onMessage(reportMsg(OTHER_SID, true));
      r.changes.length = 0;
      r.client.onMessage({ t: 'pointing', room: null });
      expect(r.client.endedHere).toBeNull();
      expect(r.client.results).toBeNull();
      expect(r.changes.at(-1)).toBe('left');
    });

    it('past B opened while A was live, then A ended by the untick: the summary is A, not B', () => {
      r.client.openPast(OTHER_SID);
      r.client.onMessage(reportMsg(OTHER_SID));
      r.client.onMessage(reportMsg(SID, true));
      r.client.onMessage({ t: 'pointing', room: null });
      expect(r.client.endedHere).toBe('left');
      expect(r.client.results?.report.id).toBe(SID);
      expect(r.client.results?.mode).toBe('left');
    });
  });
});
