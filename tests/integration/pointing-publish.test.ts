import { afterEach, describe, expect, it, vi } from 'vitest';
import { compileDefault, setWorld } from '../../shared/map';
import { TIMINGS } from '../../shared/pointing';
import { UNTICKED_NOTE } from '../../server/pointing';
import { newMemberId, type TestClient } from './helpers';
import {
  POINTING_ROOM, ROOM, ROOM2, advance, board, bootPointing, connect, enterRoom, notes, publish, snap, tick, tickRoom, until,
  view, type Booted,
} from './pointing-helpers';

// What a publish does to a Pointing Room: unticking ends the session (report kept), Jam + Pointing is refused, and a room
// that shrinks away from someone makes them away.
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
async function started() {
  b = await bootPointing();
  const [A, B] = [await connect(b.server.port, 'Ana', newMemberId()), await connect(b.server.port, 'Ben', newMemberId())];
  clients.push(A, B);
  await tickRoom(b.server.port, A);
  await enterRoom(A, ROOM);
  await enterRoom(B, ROOM2);
  op(A, { op: 'new' });
  await advance(b, TIMINGS.JOIN_DWELL_MS);
  await until(() => board(B)?.me === 'p2', 'Ben listed');
  op(A, { op: 'samples' });
  op(A, { op: 'start' });
  await until(() => view(B)?.head.turn === 'p2', 'started');
  return [A, B];
}

describe('publishing and Pointing Rooms', () => {
  it('unticking the room mid-session sends the report, the note and room:null; the report is in past once ticked again', async () => {
    const [A, B] = await started();
    const id = view(A)!.head.id;
    expect((await publish(b.server.port, A, tick(POINTING_ROOM, false))).status).toBe(200);
    for (const c of [A, B]) {
      await until(() => snap(c)?.room === null, 'room:null');
      expect(notes(c)).toEqual([UNTICKED_NOTE]);
      expect(c.all('pointingReport').map((m) => m.report.id)).toEqual([id]);
    }
    expect((await publish(b.server.port, A)).status).toBe(200);
    await until(() => (A.all('pointingPast').at(-1)?.past ?? []).some((p) => p.id === id), 'the report in past');
    const s = snap(A);
    expect(s && s.room !== null && s.session).toBeNull();
  });

  it('refuses a layout with a room that is both a Jam Room and a Pointing Room', async () => {
    b = await bootPointing();
    const A = await connect(b.server.port, 'Ana', newMemberId());
    clients.push(A);
    const r = await publish(b.server.port, A, (l) => Object.assign(l.rooms.find((x) => x.id === 'kitchen')!, { pointing: true }));
    expect(r.status).toBe(422);
    expect(r.body.problems.map((p: { code: string }) => p.code)).toContain('jam-and-pointing');
  });

  it('makes a participant away when the room is redrawn so they stand outside it', async () => {
    const [A, B] = await started();
    const r = await publish(b.server.port, A, (l) => {
      tick(POINTING_ROOM)(l);
      l.rooms.find((x) => x.id === POINTING_ROOM)!.rects = [[27, 1, 38, 4]];
    });
    expect(r.status).toBe(200);
    await until(() => view(A)?.participants.find((p) => p.pid === 'p2')?.away === true, 'Ben away');
    await until(() => snap(B)?.room === null, 'Ben told he is outside');
  });
});
