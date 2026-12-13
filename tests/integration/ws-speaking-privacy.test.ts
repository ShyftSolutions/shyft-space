import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RunningServer } from '../../server/app';
import { connectClient, newMemberId, startTestServer, type TestClient } from './helpers';

// Who is talking stays private: the server never passes `speaking` on to anyone, and a message that only says
// "talking" or "stopped talking" sends no presence at all. Mic and camera indicators stay public.
// Meeting Room A is x 1-12, y 1-8 (a private area). The desk pod seats below are ambient neighbours.
const IN_A = { x: 2.5, y: 2.5 };
const IN_A_FAR = { x: 11.5, y: 7.5 };
const FLOOR = { x: 30.5, y: 19.5 };
const SEAT = { x: 6.5, y: 12.5 };
const NEIGHBOUR_SEAT = { x: 10.5, y: 15.5 };

let server: RunningServer;
let clients: TestClient[] = [];

const join = async (name: string, at: { x: number; y: number }) => {
  const c = await connectClient(server.port, name, { memberId: newMemberId() });
  c.at(at.x, at.y);
  clients.push(c);
  return c;
};

/** Talks, then stops, with the mic already on; returns the presence messages each watcher got about `a` meanwhile. */
const talkAndWatch = async (a: TestClient, watchers: TestClient[]) => {
  a.send({ t: 'media', mic: true, cam: false });
  for (const w of watchers) await w.next('presence', (m) => m.id === a.id && m.mic === true);
  const seen = watchers.map((w) => w.quiet('presence', 400));
  a.send({ t: 'media', mic: true, cam: false, speaking: true });
  a.send({ t: 'media', mic: true, cam: false, speaking: false });
  a.send({ t: 'media', mic: true, cam: false, speaking: true });
  return (await Promise.all(seen)).map((list) => list.filter((m) => m.id === a.id));
};

beforeEach(async () => {
  server = await startTestServer();
});
afterEach(async () => {
  clients.forEach((c) => c.close());
  clients = [];
  await server.close();
});

describe('who is talking never leaves the speaker', () => {
  it('reaches neither a roommate nor someone outside a private room', async () => {
    const a = await join('A', IN_A);
    const b = await join('B', IN_A_FAR);
    const c = await join('C', FLOOR);
    await a.untilLinks((l) => l.some((x) => x.peer === b.id));
    const [toB, toC] = await talkAndWatch(a, [b, c]);
    expect(toB).toEqual([]);
    expect(toC).toEqual([]);
    for (const w of [b, c]) expect(w.all('presence').some((m) => m.id === a.id && 'speaking' in m)).toBe(false);
  });

  it('reaches no pod neighbour who overhears the desk', async () => {
    const a = await join('A', SEAT);
    const b = await join('B', NEIGHBOUR_SEAT);
    const c = await join('C', FLOOR);
    await a.untilLinks((l) => l.some((x) => x.peer === b.id && x.kind === 'ambient'));
    const [toB, toC] = await talkAndWatch(a, [b, c]);
    expect(toB).toEqual([]);
    expect(toC).toEqual([]);
    for (const w of [b, c]) expect(w.all('presence').some((m) => m.id === a.id && 'speaking' in m)).toBe(false);
  });

  it('still tells everyone when the mic or camera is turned on or off', async () => {
    const a = await join('A', IN_A);
    const b = await join('B', IN_A_FAR);
    const c = await join('C', FLOOR);
    await a.untilLinks((l) => l.some((x) => x.peer === b.id));
    a.send({ t: 'media', mic: true, cam: false });
    for (const w of [b, c]) expect(await w.next('presence', (m) => m.id === a.id && m.mic === true)).toMatchObject({ mic: true, cam: false });
    a.send({ t: 'media', mic: true, cam: true });
    for (const w of [b, c]) expect(await w.next('presence', (m) => m.id === a.id && m.cam === true)).toMatchObject({ mic: true, cam: true });
    a.send({ t: 'media', mic: false, cam: true });
    for (const w of [b, c]) expect(await w.next('presence', (m) => m.id === a.id && m.mic === false)).toMatchObject({ mic: false, cam: true });
  });
});
