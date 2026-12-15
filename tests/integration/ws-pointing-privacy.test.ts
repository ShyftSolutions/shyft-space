import { afterEach, describe, expect, it, vi } from 'vitest';
import { compileDefault, setWorld } from '../../shared/map';
import { TIMINGS } from '../../shared/pointing';
import { api, newMemberId, type TestClient } from './helpers';
import {
  LOBBY, MEET_A, ROOM2, advance, board, bootPointing, connect, enterRoom, pointingText, pointingTraffic, queueOf, refusals,
  sleep, snap, tickRoom, until, view, type Booted,
} from './pointing-helpers';

// Constitution III: only connections inside a Pointing Room hear about its session, and no member id ever leaves the server.
vi.setConfig({ testTimeout: 30_000 });

let b: Booted;
let clients: TestClient[] = [];
afterEach(async () => {
  clients.forEach((c) => c.close());
  clients = [];
  await b?.server.close();
  setWorld(compileDefault());
});

const op = (c: TestClient, body: Record<string, unknown>) => c.send({ t: 'pointing', ...body } as never);

describe('Pointing Room privacy', () => {
  it('sends nothing to people in the lobby or another private room, through a whole session; a leaver gets one room:null', async () => {
    b = await bootPointing();
    const ids = { A: newMemberId(), B: newMemberId(), W: newMemberId(), P: newMemberId() };
    const [A, B, W, P] = await Promise.all([
      connect(b.server.port, 'Ana', ids.A), connect(b.server.port, 'Ben', ids.B), connect(b.server.port, 'Walt', ids.W), connect(b.server.port, 'Pia', ids.P),
    ]);
    clients.push(A, B, W, P);
    await tickRoom(b.server.port, A);
    W.at(LOBBY.x, LOBBY.y);
    P.at(MEET_A.x, MEET_A.y);
    await enterRoom(A);
    await enterRoom(B, ROOM2);
    op(A, { op: 'new' });
    await until(() => board(A)?.me === 'p1', 'the session');
    await advance(b, TIMINGS.JOIN_DWELL_MS);
    await until(() => board(B)?.me === 'p2', 'Ben listed');
    const imported = await api(b.server.port, A, 'POST', '/api/pointing/import', { rows: [{ key: 'P-1', title: 'Private one', description: 'secret' }, { key: 'P-2', title: 'Private two' }] });
    expect(imported).toMatchObject({ status: 200, body: { added: 2, skipped: 0, truncated: 0 } });
    op(A, { op: 'start' });
    await until(() => view(B)?.head.turn === 'p2', 'Ben’s turn');
    expect(view(A)?.head.turnSince).toBe(b.clock.now);
    await advance(b, 7_000); // Ben's turn runs 7 s before he places the last ticket
    const t2 = queueOf(view(B))[0].id;
    op(B, { op: 'move', task: t2, to: { gap: 1 } });
    await until(() => view(A)?.participants.find((p) => p.pid === 'p2')?.turnMs === 7_000, 'Ben’s turn time inside');
    op(B, { op: 'newTag', name: 'Spike', color: 'blue', task: t2 });
    op(B, { op: 'comment', task: t2, text: 'only for the room' });
    op(B, { op: 'detail', task: t2 });
    await until(() => B.all('pointingDetail').length === 1 && A.all('pointingComment').length === 1, 'detail and comment');
    expect(A.all('pointingDetail')).toEqual([]); // details go to the asker only
    // Outsiders asking get a refusal and no data.
    op(W, { op: 'detail', task: t2 });
    op(P, { op: 'report', id: view(A)!.head.id });
    await until(() => refusals(W).length === 1 && refusals(P).length === 1, 'the outsiders’ refusals');
    expect([...refusals(W), ...refusals(P)]).toEqual(['not-in-room', 'not-in-room']);
    op(A, { op: 'end' });
    await until(() => A.all('pointingReport').length === 1, 'the report');
    const reportId = A.all('pointingReport')[0].report.id;
    op(B, { op: 'report', id: reportId });
    await until(() => B.all('pointingReport').length === 2, 'Ben’s report');
    // Ana leaves: exactly one room:null, and nothing after it while Ben carries on.
    A.at(LOBBY.x, LOBBY.y);
    await until(() => snap(A)?.room === null, 'Ana told she left');
    const after = pointingTraffic(A);
    op(B, { op: 'new' });
    op(B, { op: 'samples' });
    op(B, { op: 'sync' });
    await sleep(150);
    expect(pointingTraffic(A)).toBe(after);
    expect(A.all('pointing').filter((m) => m.room === null)).toHaveLength(1);
    expect(W.log().filter((m) => m.t.startsWith('pointing') && m.t !== 'pointingRefused')).toEqual([]);
    expect(P.log().filter((m) => m.t.startsWith('pointing') && m.t !== 'pointingRefused')).toEqual([]);
    // Turn time travels only inside the room: people inside saw it, no frame an outsider got carries it.
    expect(pointingText(A)).toContain('"turnMs":7000');
    expect(pointingText(A)).toContain('"turnSince":');
    for (const c of [W, P]) {
      const all = c.log().map((m) => JSON.stringify(m)).join('\n');
      expect(all).not.toContain('turnMs');
      expect(all).not.toContain('turnSince');
    }
    // No pointing frame anyone received carries a member id: not another's, not their own (the list of who just
    // joined, kept on the server, holds member ids and is never sent).
    for (const c of [A, B, W, P]) for (const id of Object.values(ids)) expect(pointingText(c)).not.toContain(id);
  });

  it('refuses a report to someone inside who did not take part', async () => {
    b = await bootPointing();
    const [A, C] = [await connect(b.server.port, 'Ana'), await connect(b.server.port, 'Cy')];
    clients.push(A, C);
    await tickRoom(b.server.port, A);
    await enterRoom(A);
    op(A, { op: 'new' });
    op(A, { op: 'addTask', key: 'K-1', title: 'One' });
    op(A, { op: 'skipPerson', p: 'p1', skipped: false });
    op(A, { op: 'start' });
    await until(() => view(A)?.head.startedAt !== undefined, 'started');
    op(A, { op: 'end' });
    await until(() => A.all('pointingReport').length === 1, 'the report');
    const id = A.all('pointingReport')[0].report.id;
    await enterRoom(C, ROOM2);
    await advance(b, TIMINGS.JOIN_DWELL_MS);
    expect(C.all('pointingPast').at(-1)?.past).toEqual([]);
    op(C, { op: 'report', id });
    await until(() => refusals(C).includes('no-report'), 'the refusal');
    expect(C.all('pointingReport')).toEqual([]);
  });
});
