import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compileDefault, setWorld } from '../../shared/map';
import { TIMINGS } from '../../shared/pointing';
import { newMemberId, type TestClient } from './helpers';
import {
  LOBBY, ROOM2, advance, board, bootPointing, connect, enterRoom, queueOf, refusals, sleep, tickRoom, until, view, type Booted,
} from './pointing-helpers';

// Sessions survive a restart; empty rooms end them; reports and unreadable files go after 12 h; newer files are kept.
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
async function join(name: string, memberId: string | null = newMemberId()) {
  const c = await connect(b.server.port, name, memberId);
  clients.push(c);
  return c;
}
async function restart() {
  clients.forEach((c) => c.close());
  clients = [];
  await b.server.close();
  b = await bootPointing({ dataDir: b.dataDir, pointingClock: b.clock });
}
const fileOf = (id: string) => path.join(b.dataDir, 'pointing', `${id}.json`);
const past = (c: TestClient) => c.all('pointingPast').at(-1)?.past;

/** Ana hosts; `others` are listed in order. */
async function session(ids: string[]) {
  b = await bootPointing();
  const A = await join('Ana', ids[0]);
  await tickRoom(b.server.port, A);
  await enterRoom(A);
  op(A, { op: 'new' });
  await until(() => board(A)?.me === 'p1', 'the session');
  const out = [A];
  for (const [i, id] of ids.slice(1).entries()) {
    const c = await join(['Ben', 'Cy'][i], id);
    await enterRoom(c, ROOM2);
    await advance(b, TIMINGS.JOIN_DWELL_MS);
    await until(() => board(c)?.me === `p${i + 2}`, 'listed');
    out.push(c);
  }
  return out;
}

describe('restart', () => {
  it('brings a live session back with the same board, host, original host and turn; no turn passes early; the original host gets host back', async () => {
    const ids = [newMemberId(), newMemberId(), newMemberId()];
    const [A, B] = await session(ids);
    op(A, { op: 'samples' });
    op(A, { op: 'start' });
    await until(() => view(B)?.head.turn === 'p2', 'Ben’s turn');
    const top = queueOf(view(B))[0].id;
    op(B, { op: 'move', task: top, to: { gap: 1 } });
    op(B, { op: 'comment', task: top, text: 'kept' });
    await until(() => B.all('pointingComment').length === 1, 'the comment');
    A.at(LOBBY.x, LOBBY.y);
    await until(() => view(B)?.participants[0].away === true, 'Ana out');
    await advance(b, TIMINGS.HOST_AWAY_MS);
    await until(() => view(B)?.head.host === 'p2', 'Ben stands in');
    const before = view(B)!;
    await restart();
    const C = await join('Cy', ids[2]);
    await enterRoom(C);
    expect(board(C)!.me).toBe('p3');
    const after = view(C)!;
    expect(after.tasks).toEqual(before.tasks);
    expect(after.columns).toEqual(before.columns);
    expect(after.head).toMatchObject({ id: before.head.id, host: 'p2', hostHome: 'p1', turn: 'p2' });
    await advance(b, TIMINGS.AWAY_TURN_MS - 100);
    expect(view(C)!.head.turn).toBe('p2');
    await advance(b, 100);
    await until(() => view(C)?.head.turn === 'p3', 'the turn to pass 10 s after the restart');
    op(C, { op: 'detail', task: top });
    await until(() => C.all('pointingDetail').length === 1, 'the detail');
    expect(C.all('pointingDetail')[0].comments.map((c) => c.text)).toEqual(['kept']);
    const A2 = await join('Ana', ids[0]);
    await enterRoom(A2, ROOM2);
    await advance(b, TIMINGS.JOIN_DWELL_MS);
    await until(() => view(C)?.head.host === 'p1', 'Ana host again');
  });

  it('keeps turn-time totals across a restart; the turn running at the crash adds nothing', async () => {
    const ids = [newMemberId(), newMemberId(), newMemberId()];
    const [A, B, C] = await session(ids);
    op(A, { op: 'samples' });
    op(A, { op: 'start' });
    await until(() => view(B)?.head.turn === 'p2', 'Ben’s turn');
    await advance(b, 6_000);
    op(B, { op: 'endTurn' });
    await until(() => view(C)?.head.turn === 'p3', 'Cy’s turn');
    expect(view(C)!.participants.find((p) => p.pid === 'p2')?.turnMs).toBe(6_000);
    await advance(b, 20_000); // Cy's turn runs 20 s, then the server stops
    await restart();
    const C2 = await join('Cy', ids[2]);
    await enterRoom(C2, ROOM2);
    await until(() => view(C2)?.participants.find((p) => p.pid === 'p3')?.away === false, 'Cy back');
    const back = view(C2)!;
    expect(back.head.turn).toBe('p3');
    expect(back.head.turnSince).toBe(b.clock.now); // a fresh segment from her return
    expect(back.participants.find((p) => p.pid === 'p2')?.turnMs).toBe(6_000);
    expect(back.participants.find((p) => p.pid === 'p3')).not.toHaveProperty('turnMs');
    const B2 = await join('Ben', ids[1]);
    await enterRoom(B2);
    await until(() => view(C2)?.participants.find((p) => p.pid === 'p2')?.away === false, 'Ben back');
    await advance(b, 3_000);
    op(C2, { op: 'endTurn' }); // to Ben (with Cy alone the turn would stay hers)
    await until(() => view(C2)?.participants.find((p) => p.pid === 'p3')?.turnMs !== undefined, 'Cy’s turn time');
    expect(view(C2)!.participants.find((p) => p.pid === 'p3')?.turnMs).toBe(3_000);
    expect(view(C2)!.participants.find((p) => p.pid === 'p2')?.turnMs).toBe(6_000);
  });

  it('ends a started session 15 min after a restart nobody comes back from, keeps the report 12 h, then deletes it', async () => {
    const [A] = await session([newMemberId()]);
    op(A, { op: 'skipPerson', p: 'p1', skipped: false });
    op(A, { op: 'start' });
    await until(() => view(A)?.head.startedAt !== undefined, 'started');
    const id = view(A)!.head.id;
    await restart();
    await advance(b, TIMINGS.IDLE_END_MS - 1000);
    expect(JSON.parse(fs.readFileSync(fileOf(id), 'utf8')).endedAt).toBeUndefined();
    await advance(b, 1000);
    // The save is debounced (about half a second).
    await until(() => fs.existsSync(fileOf(id)) && JSON.parse(fs.readFileSync(fileOf(id), 'utf8')).endedAt !== undefined, 'the session to end');
    await advance(b, TIMINGS.RETENTION_MS);
    await until(() => !fs.existsSync(fileOf(id)), 'the report to be deleted');
  });

  it('drops a never-started session with its file 15 min after a restart nobody comes back from', async () => {
    const [A] = await session([]);
    const id = view(A)!.head.id;
    await restart();
    expect(fs.existsSync(fileOf(id))).toBe(true);
    await advance(b, TIMINGS.IDLE_END_MS);
    await until(() => !fs.existsSync(fileOf(id)), 'the file to go');
  });

  it('lists an ended session in past after a restart, and deletes it on a restart past its 12 h', async () => {
    const ids = [newMemberId()];
    const [A] = await session(ids);
    op(A, { op: 'skipPerson', p: 'p1', skipped: false });
    op(A, { op: 'start' });
    await until(() => view(A)?.head.startedAt !== undefined, 'started');
    const id = view(A)!.head.id;
    op(A, { op: 'end' });
    await until(() => A.all('pointingReport').length === 1, 'the report');
    await restart();
    const A2 = await join('Ana', ids[0]);
    await enterRoom(A2);
    expect(past(A2)?.map((p) => p.id)).toEqual([id]);
    b.clock.advance(TIMINGS.RETENTION_MS + 60_000);
    await restart();
    expect(fs.existsSync(fileOf(id))).toBe(false);
    const A3 = await join('Ana', ids[0]);
    await enterRoom(A3);
    expect(past(A3)).toEqual([]);
  });
});

describe('guests across a restart', () => {
  // Guest ids are counted from 1 again after a restart, so a saved guest must never match a new guest.
  it('a new guest after a restart is not taken for a guest of an ended session: no past, report refused', async () => {
    const [A] = await session([newMemberId()]);
    const G = await join('Gus', null);
    await enterRoom(G, ROOM2);
    await advance(b, TIMINGS.JOIN_DWELL_MS);
    await until(() => board(G)?.me === 'p2', 'Gus listed');
    op(A, { op: 'skipPerson', p: 'p1', skipped: false });
    op(A, { op: 'start' });
    await until(() => view(A)?.head.startedAt !== undefined, 'started');
    const id = view(A)!.head.id;
    op(A, { op: 'end' });
    await until(() => G.all('pointingReport').length === 1, 'Gus gets the report');
    await restart();
    const S = await join('Stranger', null);
    await enterRoom(S);
    await until(() => past(S) !== undefined, 'the past list');
    expect(past(S)).toEqual([]);
    op(S, { op: 'report', id });
    await until(() => refusals(S).includes('no-report'), 'the refusal');
    expect(S.all('pointingReport')).toEqual([]);
  });

  it('a new guest after a restart joins a live session as a new person, after the short stay', async () => {
    await session([newMemberId()]);
    const G = await join('Gus', null);
    await enterRoom(G, ROOM2);
    await advance(b, TIMINGS.JOIN_DWELL_MS);
    await until(() => board(G)?.me === 'p2', 'Gus listed');
    await restart();
    const S = await join('Stranger', null);
    await enterRoom(S);
    expect(board(S)!.me).toBeNull();
    await advance(b, TIMINGS.JOIN_DWELL_MS);
    await until(() => board(S)?.me === 'p3', 'Stranger listed as a new person');
    expect(view(S)!.participants.find((p) => p.pid === 'p3')?.name).toBe('Stranger');
    expect(view(S)!.participants.filter((p) => p.name === 'Stranger').map((p) => p.pid)).toEqual(['p3']);
  });
});

describe('files on start', () => {
  it('leaves a newer-version file untouched and starts; deletes a moved-aside file older than 12 h', async () => {
    b = await bootPointing();
    const dir = path.join(b.dataDir, 'pointing');
    const newer = path.join(dir, '00000000-0000-4000-8000-000000000001.json');
    const text = JSON.stringify({ v: 2, id: '00000000-0000-4000-8000-000000000001', roomId: 'meet-b', something: 'new' });
    fs.writeFileSync(newer, text);
    const oldAside = path.join(dir, `00000000-0000-4000-8000-000000000002.unreadable-${b.clock.now - 13 * 3600_000}.json`);
    const newAside = path.join(dir, `00000000-0000-4000-8000-000000000003.unreadable-${b.clock.now}.json`);
    fs.writeFileSync(oldAside, 'x');
    fs.writeFileSync(newAside, 'y');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await restart();
    warn.mockRestore();
    expect(fs.readFileSync(newer, 'utf8')).toBe(text);
    expect(fs.existsSync(oldAside)).toBe(false);
    expect(fs.existsSync(newAside)).toBe(true);
    const A = await join('Ana');
    expect(A.id).not.toBe('');
  });
});

describe('damaged files on start', () => {
  it('starts with a damaged file of every kind beside a real session: those are moved aside, the real one is back', async () => {
    const [A] = await session([newMemberId()]);
    const G = await join('Gus', null);
    await enterRoom(G, ROOM2);
    await advance(b, TIMINGS.JOIN_DWELL_MS);
    await until(() => board(G)?.me === 'p2', 'Gus listed');
    op(A, { op: 'samples' });
    op(A, { op: 'newTag', name: 'Mine', color: 'pink' });
    op(A, { op: 'start' });
    await until(() => view(A)?.head.startedAt !== undefined, 'started');
    op(A, { op: 'comment', task: queueOf(view(A))[0].id, text: 'kept' });
    await until(() => A.all('pointingComment').length === 1, 'the comment');
    clients.forEach((c) => c.close());
    clients = [];
    await b.server.close();

    const id = fs.readdirSync(path.join(b.dataDir, 'pointing')).find((f) => f.endsWith('.json'))!.slice(0, -'.json'.length);
    const real = JSON.parse(fs.readFileSync(fileOf(id), 'utf8'));
    const lists = ['participants', 'tasks', 'comments', 'columns', 'tags'];
    for (const list of lists) expect(real[list].length, list).toBeGreaterThan(0);
    const damaged = lists.map((list, i) => {
      const badId = `00000000-0000-4000-8000-00000000000${i}`;
      // Newer than the real one, which would lose its room to them if they were loaded.
      fs.writeFileSync(fileOf(badId), JSON.stringify({ ...real, id: badId, createdAt: real.createdAt + 1 + i, [list]: [...real[list], null] }));
      return badId;
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    b = await bootPointing({ dataDir: b.dataDir, pointingClock: b.clock });
    const lines = warn.mock.calls.map((c) => String(c[0]));
    warn.mockRestore();

    const names = fs.readdirSync(path.join(b.dataDir, 'pointing'));
    for (const badId of damaged) {
      expect(fs.existsSync(fileOf(badId))).toBe(false);
      expect(names).toContain(`${badId}.unreadable-${b.clock.now}.json`);
      expect(lines.some((l) => l.includes(`Ignoring unreadable pointing session ${badId}.json`))).toBe(true);
    }
    const C = await join('Cy');
    await enterRoom(C);
    const back = view(C)!;
    expect(back.head.id).toBe(id);
    expect(back.tasks).toHaveLength(real.tasks.length);
    expect(back.columns).toHaveLength(real.columns.length);
    expect(back.tags.map((t) => t.name)).toContain('Mine');
    expect(back.participants.map((p) => p.name)).toEqual(expect.arrayContaining(['Ana', 'Gus']));
  });
});

describe('an empty room', () => {
  it('ends a started session after 15 min empty with its report kept, and drops a never-started one', async () => {
    const ids = [newMemberId()];
    const [A] = await session(ids);
    op(A, { op: 'skipPerson', p: 'p1', skipped: false });
    op(A, { op: 'start' });
    await until(() => view(A)?.head.startedAt !== undefined, 'started');
    A.at(LOBBY.x, LOBBY.y);
    await until(() => A.all('pointing').at(-1)?.room === null, 'Ana out');
    await advance(b, TIMINGS.IDLE_END_MS);
    await enterRoom(A);
    await until(() => past(A)?.length === 1, 'the report in past');
    op(A, { op: 'new' });
    await until(() => board(A)?.me === 'p1', 'a second session');
    const id2 = view(A)!.head.id;
    A.at(LOBBY.x, LOBBY.y);
    await until(() => A.all('pointing').at(-1)?.room === null, 'Ana out again');
    await advance(b, TIMINGS.IDLE_END_MS);
    await enterRoom(A);
    const s = A.all('pointing').at(-1);
    expect(s && s.room !== null && s.session).toBeNull();
    expect(past(A)?.map((p) => p.id)).not.toContain(id2);
    await sleep(50);
    expect(fs.existsSync(fileOf(id2))).toBe(false);
  });
});
