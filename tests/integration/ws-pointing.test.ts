import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compileDefault, setWorld } from '../../shared/map';
import { TIMINGS } from '../../shared/pointing';
import type { TestClient } from './helpers';
import { api, newMemberId } from './helpers';
import {
  LOBBY, MEET_A, ROOM, ROOM2, advance, board, bootPointing, connect, enterRoom, notes, pointingText, publish, queueOf,
  refusals, sleep, snap, tick, tickRoom, until, view, type Booted,
} from './pointing-helpers';

// A Pointing Room session over WebSocket: the flow, walking out, host passing and coming back, arena players, tabs,
// the short stay before joining the list, and report edits. The clock is fake; the server ticks every 10 ms.
vi.setConfig({ testTimeout: 30_000 });

let b: Booted;
let clients: TestClient[] = [];
afterEach(async () => {
  clients.forEach((c) => c.close());
  clients = [];
  await b?.server.close();
  setWorld(compileDefault());
});

async function join(name: string, memberId: string | null = newMemberId()) {
  const c = await connect(b.server.port, name, memberId);
  clients.push(c);
  return c;
}
const op = (c: TestClient, body: Record<string, unknown>) => c.send({ t: 'pointing', ...body } as never);
/** Sends ops in chunks that stay under the per-second message limit. */
async function paced(c: TestClient, bodies: Record<string, unknown>[]) {
  for (let i = 0; i < bodies.length; i++) {
    if (i && i % 10 === 0) await sleep(1100);
    op(c, bodies[i]);
  }
}
const turn = (c: TestClient) => view(c)?.head.turn;
const host = (c: TestClient) => view(c)?.head.host;
const person = (c: TestClient, pid: string) => view(c)?.participants.find((p) => p.pid === pid);

/** Ana makes a session, `others` walk in and are listed after the short stay, in order. */
async function session(others: string[], memberIds: string[] = []) {
  b = await bootPointing();
  const A = await join('Ana', memberIds[0] ?? newMemberId());
  await tickRoom(b.server.port, A);
  await enterRoom(A);
  op(A, { op: 'new' });
  await until(() => board(A)?.me === 'p1', 'Ana to make the session');
  const rest: TestClient[] = [];
  for (const [i, name] of others.entries()) {
    const c = await join(name, name === 'Guest' ? null : (memberIds[i + 1] ?? newMemberId()));
    await enterRoom(c, i % 2 ? ROOM2 : ROOM);
    await advance(b, TIMINGS.JOIN_DWELL_MS);
    await until(() => board(c)?.me === `p${i + 2}`, `${name} to be listed`);
    rest.push(c);
  }
  return [A, ...rest];
}

describe('a whole session', () => {
  it('runs from new to End: turns, refusals, skips, stack off, open floor, the same report for both', async () => {
    const ids = [newMemberId(), newMemberId()];
    const [A, B] = await session(['Ben'], ids);
    const W = await join('Walt'); // stays in the Lobby
    expect(view(A)!.head).toMatchObject({ host: 'p1', hostHome: 'p1', turn: null });
    expect(person(A, 'p1')).toMatchObject({ name: 'Ana', skipped: true });
    op(A, { op: 'samples' });
    await until(() => queueOf(view(B)).length === 30, 'the samples');
    op(A, { op: 'start' });
    await until(() => turn(B) === 'p2', 'Ben’s turn');
    expect(view(B)!.columns).toHaveLength(1);
    const top = queueOf(view(B))[0].id;
    await advance(b, 10); // a later drop time than the card Start placed
    op(B, { op: 'move', task: top, to: { gap: 1 } });
    await until(() => view(A)?.tasks.find((t) => t.id === top)?.column != null, 'Ben’s move');
    expect(view(A)!.columns).toHaveLength(2);
    expect(view(A)!.head.lastPlaced).toBe(top);
    op(A, { op: 'move', task: queueOf(view(A))[0].id, to: { gap: 0 } });
    await until(() => refusals(A).includes('not-your-turn'), 'Ana refused');
    expect(refusals(B)).toEqual([]);
    op(A, { op: 'skipPerson', p: 'p1', skipped: false });
    await until(() => person(B, 'p1')?.skipped === false, 'Ana back in the rotation');
    op(B, { op: 'endTurn' });
    await until(() => turn(B) === 'p1', 'Ana’s turn');
    const skipped = queueOf(view(A))[0].id;
    op(A, { op: 'skipTask' });
    await until(() => queueOf(view(B)).at(-1)?.id === skipped, 'the top to go to the bottom');
    op(A, { op: 'stack', on: false });
    await until(() => view(B)?.head.stackMode === false, 'stack off');
    const col = view(A)!.columns[0].id;
    await paced(A, queueOf(view(A)).map((t) => ({ op: 'move', task: t.id, to: { column: col } })));
    await until(() => queueOf(view(B)).length === 0, 'the queue to empty', 8000);
    // Open floor: Ben may move although it is Ana's turn.
    const moved = view(B)!.tasks.find((t) => t.column === col)!.id;
    op(B, { op: 'move', task: moved, to: { gap: 0 } });
    await until(() => view(A)?.columns.length === 3, 'Ben’s open-floor move');
    expect(view(A)!.tasks.find((t) => t.id === moved)?.by).toBe('p2');
    op(A, { op: 'end' });
    await until(() => A.all('pointingReport').length === 1 && B.all('pointingReport').length === 1, 'both reports');
    const [ra, rb] = [A.all('pointingReport')[0], B.all('pointingReport')[0]];
    expect(ra.report).toEqual(rb.report);
    // Only the host may fix points or carry the leftovers: the flag is per person, and Ben's message has no field.
    expect(ra.mayEdit).toBe(true);
    expect('mayEdit' in rb).toBe(false);
    expect(ra.report.people.map((p) => [p.pid, p.name, p.placed])).toEqual([['p1', 'Ana', expect.any(Number)], ['p2', 'Ben', expect.any(Number)]]);
    expect(ra.report.people.find((p) => p.pid === 'p2')!.turnMs).toBeGreaterThan(0);
    expect(ra.report.stats.durationMs).toBeGreaterThan(0);
    await until(() => { const s = snap(A); return !!s && s.room !== null && s.session === null; }, 'the empty board');
    await until(() => (A.all('pointingPast').at(-1)?.past.length ?? 0) === 1, 'the past list');
    // Opening it again from the past list carries the same per-person flag.
    for (const c of [A, B]) op(c, { op: 'report', id: ra.report.id });
    await until(() => A.all('pointingReport').length === 2 && B.all('pointingReport').length === 2, 'the reopened reports');
    expect(A.all('pointingReport')[1].mayEdit).toBe(true);
    expect('mayEdit' in B.all('pointingReport')[1]).toBe(false);
    expect(W.all('pointingReport')).toEqual([]);
    expect(pointingText(W)).toBe('');
    for (const c of [A, B]) for (const id of ids) expect(pointingText(c)).not.toContain(id);
  });
});

describe('discard', () => {
  it('throws away a never-started session: both inside get an empty board and the note, the file goes, no report', async () => {
    const [A, B] = await session(['Ben']);
    const id = view(A)!.head.id;
    op(A, { op: 'samples' });
    await until(() => queueOf(view(B)).length === 30, 'the samples');
    const file = path.join(b.dataDir, 'pointing', `${id}.json`);
    await until(() => fs.existsSync(file), 'the session file');
    op(B, { op: 'discard' });
    await until(() => refusals(B).includes('not-host'), 'Ben refused');
    op(A, { op: 'discard' });
    for (const c of [A, B]) {
      await until(() => notes(c).includes('Ana discarded the session'), 'the note');
      expect(snap(c)).toMatchObject({ room: 'meet-b', me: null, session: null });
    }
    await until(() => !fs.existsSync(file), 'the file to go');
    for (const c of [A, B]) expect(c.all('pointingPast').at(-1)?.past ?? []).toEqual([]);
    expect(A.all('pointingReport')).toEqual([]);
    const late = await api(b.server.port, A, 'POST', '/api/pointing/import', { rows: [{ key: 'I-1', title: 'One' }] });
    expect(late).toEqual({ status: 409, body: { error: 'no-session' } });
    op(A, { op: 'new' });
    await until(() => board(A)?.me === 'p1' && view(A)!.head.id !== id, 'a new session straight after');
  });

  it('is refused after Start, and nothing changes', async () => {
    const [A, B] = await session(['Ben']);
    op(A, { op: 'samples' });
    await until(() => queueOf(view(B)).length === 30, 'the samples');
    op(A, { op: 'start' });
    await until(() => turn(B) === 'p2', 'Ben’s turn');
    const before = board(A)!.seq;
    op(A, { op: 'discard' });
    await until(() => refusals(A).includes('already-started'), 'the refusal');
    await sleep(50);
    expect(board(A)!.seq).toBe(before);
    expect(view(A)!.head.startedAt).toBeDefined();
  });
});

describe('walking out', () => {
  it('greys someone who walks out on their turn, passes the turn after 10 s, and keeps their place', async () => {
    const [A, B] = await session(['Ben']);
    op(A, { op: 'samples' });
    op(A, { op: 'skipPerson', p: 'p1', skipped: false });
    await until(() => person(B, 'p1')?.skipped === false, 'Ana in the rotation');
    op(A, { op: 'start' });
    await until(() => turn(A) === 'p1', 'Ana’s turn');
    op(A, { op: 'endTurn' });
    await until(() => turn(A) === 'p2', 'Ben’s turn');
    B.at(LOBBY.x, LOBBY.y);
    await until(() => person(A, 'p2')?.away === true, 'Ben greyed');
    await until(() => snap(B)?.room === null, 'Ben told he left');
    await advance(b, TIMINGS.AWAY_TURN_MS - 100);
    expect(turn(A)).toBe('p2');
    await advance(b, 100);
    await until(() => turn(A) === 'p1', 'the turn to pass');
    await enterRoom(B);
    await until(() => person(A, 'p2')?.away === false, 'Ben back');
    expect(view(A)!.participants.map((p) => p.pid)).toEqual(['p1', 'p2']);
    expect(board(B)!.me).toBe('p2');
  });
});

describe('host passing and coming back', () => {
  it('passes host to the turn holder, gives it back to the original host, skips guests, keeps a hand-over', async () => {
    const ids = [newMemberId(), newMemberId(), newMemberId()];
    const [A, C, B, G] = await session(['Cy', 'Ben', 'Guest'], ids);
    op(A, { op: 'samples' });
    await until(() => queueOf(view(A)).length === 30, 'samples');
    op(A, { op: 'start' });
    await until(() => turn(A) === 'p2', 'Cy’s turn');
    op(C, { op: 'endTurn' });
    await until(() => turn(A) === 'p3', 'Ben’s turn (not the earliest joiner)');
    A.at(LOBBY.x, LOBBY.y);
    await until(() => person(B, 'p1')?.away === true, 'Ana out');
    await advance(b, TIMINGS.HOST_AWAY_MS - 1000);
    expect(host(B)).toBe('p1');
    await advance(b, 1000);
    await until(() => host(B) === 'p3', 'Ben to stand in');
    expect(notes(C)).toContain('Ana left the room: Ben is host until Ana is back');
    expect(notes(A)).toEqual([]);
    await enterRoom(A);
    await advance(b, TIMINGS.JOIN_DWELL_MS - 100);
    expect(host(B)).toBe('p3');
    await advance(b, 100);
    await until(() => host(B) === 'p1', 'Ana host again');
    expect(notes(B)).toContain('Ana is back and is host again');
    op(B, { op: 'stack', on: false });
    await until(() => refusals(B).includes('not-host'), 'Ben refused');
    // The turn on the guest: host goes to the next non-guest in turn order (Cy).
    op(B, { op: 'endTurn' });
    await until(() => turn(A) === 'p4', 'the guest’s turn');
    A.at(LOBBY.x, LOBBY.y);
    await until(() => person(C, 'p1')?.away === true, 'Ana out again');
    await advance(b, TIMINGS.HOST_AWAY_MS);
    await until(() => host(C) === 'p2', 'Cy to stand in');
    await enterRoom(A);
    await advance(b, TIMINGS.JOIN_DWELL_MS);
    await until(() => host(C) === 'p1', 'Ana back');
    // On purpose: Ana gives host to Cy, leaves 3 min and returns: Cy stays host.
    op(A, { op: 'host', to: 'p2' });
    await until(() => view(B)?.head.hostHome === 'p2' && host(B) === 'p2', 'the hand-over');
    A.at(LOBBY.x, LOBBY.y);
    await until(() => person(C, 'p1')?.away === true, 'Ana out a third time');
    await advance(b, 180_000);
    await enterRoom(A);
    await advance(b, TIMINGS.JOIN_DWELL_MS);
    await sleep(50);
    expect(host(B)).toBe('p2');
    for (const c of [A, B, C, G]) for (const id of ids) expect(pointingText(c)).not.toContain(id);
  });

  it('refuses a guest’s new session', async () => {
    b = await bootPointing();
    const A = await join('Ana');
    await tickRoom(b.server.port, A);
    const G = await join('Guest', null);
    await enterRoom(G);
    op(G, { op: 'new' });
    await until(() => refusals(G).includes('guest-host'), 'the refusal');
  });
});

describe('who takes part', () => {
  it('leaves an Office Arena player standing in the room out, with no pointing messages', async () => {
    b = await bootPointing({ arenaTimings: { buyMs: 200, playMs: 20_000, roundEndMs: 200 }, arenaSpawns: { blue: [{ x: 15.5, y: 19.5 }], orange: [{ x: 22.5, y: 19.5 }] } });
    const [C, A] = [await join('Cy'), await join('Ana')];
    await tickRoom(b.server.port, C);
    A.send({ t: 'arena', op: 'start' });
    await until(() => A.all('arena').some((m) => m.match), 'the lobby');
    await enterRoom(C);
    op(C, { op: 'new' });
    A.at(ROOM2.x, ROOM2.y);
    await advance(b, TIMINGS.JOIN_DWELL_MS * 2);
    await sleep(60);
    expect(A.log().filter((m) => m.t.startsWith('pointing'))).toEqual([]);
    expect(view(C)!.participants.map((p) => p.name)).toEqual(['Cy']);
  });

  it('counts two tabs of one member as one participant, still present when one tab closes', async () => {
    b = await bootPointing();
    const id = newMemberId();
    const [A1, A2, B] = [await join('Ana', id), await join('Ana', id), await join('Ben')];
    await tickRoom(b.server.port, B);
    await enterRoom(A1);
    await enterRoom(A2, ROOM2);
    await enterRoom(B);
    op(A1, { op: 'new' });
    await until(() => board(A2)?.me === 'p1', 'both tabs to be p1');
    await advance(b, TIMINGS.JOIN_DWELL_MS);
    await until(() => view(A1)?.participants.length === 2, 'Ben listed');
    A1.close();
    await advance(b, 1000);
    await sleep(50);
    expect(person(B, 'p1')).toMatchObject({ away: false, name: 'Ana' });
    expect(view(B)!.participants).toHaveLength(2);
  });

  it('lists someone who walks in and stands still after the short stay, with their own `me`; before that only reading', async () => {
    const [A] = await session([]);
    const C = await join('Cy');
    await enterRoom(C);
    expect(board(C)!.me).toBeNull();
    op(C, { op: 'addTask', key: 'X-1', title: 'Too early' });
    await until(() => refusals(C).includes('not-listed'), 'the not-listed refusal');
    await advance(b, TIMINGS.JOIN_DWELL_MS - 100);
    expect(board(C)!.me).toBeNull();
    await advance(b, 100);
    await until(() => board(C)?.me === 'p2', 'Cy listed with no further move');
    expect(view(A)!.participants.map((p) => p.name)).toEqual(['Ana', 'Cy']);
  });

  it('lets someone alone in an empty room start a session at once', async () => {
    b = await bootPointing();
    const D = await join('Dee');
    await tickRoom(b.server.port, D);
    await enterRoom(D);
    op(D, { op: 'new' });
    await until(() => board(D)?.me === 'p1' && host(D) === 'p1', 'Dee listed and host');
  });
});

describe('report edits', () => {
  it('lets the stand-in change the ended report; others inside who may open it get it; not after 12 h', async () => {
    const [A, B, C] = await session(['Ben', 'Cy']);
    op(A, { op: 'samples' });
    op(A, { op: 'start' });
    await until(() => turn(B) === 'p2', 'Ben’s turn');
    A.at(LOBBY.x, LOBBY.y);
    await until(() => person(B, 'p1')?.away === true, 'Ana out');
    await advance(b, TIMINGS.HOST_AWAY_MS);
    await until(() => host(B) === 'p2', 'Ben stands in');
    op(B, { op: 'end' });
    await until(() => B.all('pointingReport').length === 1 && C.all('pointingReport').length === 1, 'the reports');
    expect(A.all('pointingReport')).toEqual([]);
    const id = B.all('pointingReport')[0].report.id;
    expect(B.all('pointingReport')[0].mayEdit).toBe(true);
    expect('mayEdit' in C.all('pointingReport')[0]).toBe(false);
    const pastB = B.all('pointingPast').length;
    op(C, { op: 'new' });
    await until(() => board(C)?.me === 'p1', 'Cy’s new session');
    op(B, { op: 'scale', session: id, scale: 'linear' });
    await until(() => B.all('pointingReport').length === 2 && C.all('pointingReport').length === 2, 'the new report');
    expect(B.all('pointingReport')[1].report).toMatchObject({ id, scale: 'linear' });
    expect(B.all('pointingReport')[1].mayEdit).toBe(true);
    expect('mayEdit' in C.all('pointingReport')[1]).toBe(false);
    expect(B.all('pointingPast').length).toBeGreaterThan(pastB);
    expect(view(C)!.head.scale).toBe('fibonacci');
    op(C, { op: 'scale', session: id, scale: 'tshirt' });
    await until(() => refusals(C).includes('not-host'), 'Cy refused');
    await advance(b, TIMINGS.RETENTION_MS);
    op(B, { op: 'scale', session: id, scale: 'powers_of_2' });
    await until(() => refusals(B).includes('report-expired'), 'the edit refused after 12 h');
  });

  it('names an expired report only to someone who could have opened it, in its own room', async () => {
    b = await bootPointing();
    const A = await join('Ana');
    expect((await publish(b.server.port, A, (l) => { tick('meet-b')(l); tick('meet-a')(l); })).status).toBe(200);
    await enterRoom(A);
    op(A, { op: 'new' });
    await until(() => board(A)?.me === 'p1', 'Ana’s session');
    const B = await join('Ben');
    await enterRoom(B);
    await advance(b, TIMINGS.JOIN_DWELL_MS);
    await until(() => board(B)?.me === 'p2', 'Ben listed');
    op(A, { op: 'samples' });
    op(A, { op: 'start' });
    await until(() => turn(B) === 'p2', 'Ben’s turn');
    op(A, { op: 'end' });
    await until(() => A.all('pointingReport').length === 1, 'the report');
    const id = A.all('pointingReport')[0].report.id;
    const O = await join('Oli');
    await enterRoom(O);
    const Q = await join('Quinn');
    await enterRoom(Q, MEET_A);
    await advance(b, TIMINGS.RETENTION_MS);
    for (const c of [A, O, Q]) op(c, { op: 'report', id });
    await until(() => [A, O, Q].every((c) => refusals(c).length === 1), 'three refusals');
    expect([A, O, Q].map((c) => refusals(c)[0])).toEqual(['report-expired', 'no-report', 'no-report']);
    for (const c of [O, Q]) op(c, { op: 'scale', session: id, scale: 'linear' });
    await until(() => [O, Q].every((c) => refusals(c).length === 2), 'the edits refused');
    expect([O, Q].map((c) => refusals(c)[1])).toEqual(['no-report', 'no-report']);
  });
});

describe('a new session with the tickets left', () => {
  it('starts from the ended session’s queue for the host; Ben is refused and nobody else sees the old ids', async () => {
    const [A, B] = await session(['Ben']);
    op(A, { op: 'samples' });
    await until(() => queueOf(view(B)).length === 30, 'the samples');
    op(A, { op: 'start' });
    await until(() => turn(B) === 'p2', 'Ben’s turn');
    const tagged = queueOf(view(B))[0].id;
    op(A, { op: 'jira', url: 'https://acme.atlassian.net' });
    op(A, { op: 'newTag', name: 'Spike', color: 'blue', task: tagged });
    await until(() => view(B)?.tags.some((g) => g.name === 'Spike') === true, 'the custom tag');
    const spike = view(B)!.tags.find((g) => g.name === 'Spike')!;
    op(A, { op: 'end' });
    await until(() => A.all('pointingReport').length === 1, 'the report');
    const { report } = A.all('pointingReport')[0];
    expect(report.queue).toHaveLength(29);
    op(B, { op: 'new', carry: report.id });
    await until(() => refusals(B).includes('not-host'), 'Ben refused');
    op(A, { op: 'new', carry: report.id });
    await until(() => board(B) !== undefined, 'the new session');
    await until(() => queueOf(view(B)).length === 29, 'the carried tickets');
    expect(queueOf(view(B)).map((t) => t.key)).toEqual(report.queue.map((q) => q.key));
    const old = new Set([...report.queue.map((q) => q.id), ...report.tasks.map((t) => t.id)]);
    expect(queueOf(view(B)).some((t) => old.has(t.id))).toBe(false);
    // The Jira address and the tags come along: the custom tag keeps its name and colour, the rest keep the default.
    expect(view(B)!.head.jiraBase).toBe('https://acme.atlassian.net');
    expect(view(B)!.tags.find((g) => g.id === spike.id)).toEqual(spike);
    const carried = queueOf(view(B));
    expect(carried[0].tag).toBe(spike.id);
    expect(carried.slice(1).every((t) => t.tag === 'ready-for-dev')).toBe(true);
    op(A, { op: 'new', carry: report.id });
    await until(() => refusals(A).includes('live-session'), 'a second carry refused');
  });
});

describe('limits', () => {
  // A report is the largest frame the room sends, so opening one counts against the snapshot limit (6 a minute).
  it('counts opening a report against the same limit as asking for a snapshot', async () => {
    const [A] = await session([]);
    for (let i = 0; i < 6; i++) op(A, { op: 'sync' });
    await sleep(50);
    expect(refusals(A)).not.toContain('rate');
    op(A, { op: 'report', id: '00000000-0000-4000-8000-000000000001' });
    await until(() => refusals(A).includes('rate'), 'the report refused as too many');
    expect(refusals(A)).not.toContain('no-report');
  });
});
