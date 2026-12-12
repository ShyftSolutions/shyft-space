import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunningServer } from '../../server/app';
import { LinkEngine } from '../../server/links';
import { OfficeState } from '../../server/office';
import { connectClient, startTestServer, type TestClient } from './helpers';

// Link recomputes for moves within the same place are batched (at most one per 50 ms window, the default). A move across
// the edge of a private room or a desk is not: it recomputes at once, so call setup never crosses that edge on old links.
// The periodic tick is pushed out of the way, so only the move handling decides when links are recomputed.

let server: RunningServer;
let clients: TestClient[] = [];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const uuid = () => crypto.randomUUID();

const join = async (name: string, at: { x: number; y: number }, extra: Record<string, unknown> = {}) => {
  const c = await connectClient(server.port, name, extra);
  c.at(at.x, at.y);
  clients.push(c);
  return c;
};

/** Three people pacing in the lobby, so recomputes keep running while the test acts. */
async function busyLobby(): Promise<() => void> {
  const movers = await Promise.all([0, 1, 2].map((i) => join(`M${i}`, { x: 30.5 + i * 4, y: 19.5 })));
  let step = 0;
  const timer = setInterval(() => {
    step++;
    movers.forEach((m, i) => m.at(30.5 + i * 4 + (step % 2) * 0.25, 19.5));
  }, 5);
  return () => clearInterval(timer);
}

afterEach(async () => {
  vi.restoreAllMocks();
  clients.forEach((c) => c.close());
  clients = [];
  await server?.close();
});

describe('a step into a private place recomputes links at once', () => {
  it('sends no call setup across a meeting room wall in the same instant someone walks in', async () => {
    server = await startTestServer({ tickMs: 60_000 });
    // Meeting Room A is x 1-12, y 1-8; (6, 9) is its doorway, outside. A and C talk in the open just below it.
    const a = await join('A', { x: 6.5, y: 9.5 });
    const c = await join('C', { x: 6.5, y: 10.5 });
    await a.untilLinks((l) => l.some((x) => x.peer === c.id));
    const stop = await busyLobby();
    try {
      for (let i = 0; i < 10; i++) {
        a.at(6.4, 9.5); // same place: starts a window
        a.at(6.6, 9.5); // same place: inside the window, batched
        a.at(6.5, 7.5); // into the room
        a.send({ t: 'rtc', to: c.id, data: { sdp: `in${i}` } });
        await wait(30);
        a.at(6.5, 9.5); // back out
        await a.untilLinks((l) => l.some((x) => x.peer === c.id));
        await wait(20);
      }
    } finally {
      stop();
    }
    await wait(200);
    expect(c.all('rtc')).toHaveLength(0);
  }, 20_000);

  it('sends no call setup across the edge of a locked desk in the same instant a guest steps in', async () => {
    server = await startTestServer({ tickMs: 60_000 });
    // desk-5-13: chair (6,12), the floor behind it (6,11). (8, 11..12) belongs to the next desk, in an ambient pod.
    const DESK = 'desk-5-13';
    const idA = uuid();
    const idB = uuid();
    const a = await join('A', { x: 6.5, y: 12.5 }, { memberId: idA });
    const b = await join('B', { x: 8.5, y: 11.5 }, { memberId: idB });
    const c = await join('C', { x: 8.5, y: 12.5 }, { memberId: uuid() });
    a.send({ t: 'desk', op: 'claim', deskId: DESK });
    await a.next('office', (m) => m.desks.some((d) => d.id === DESK && d.owner?.memberId === idA));
    a.send({ t: 'desk', op: 'lock' });
    await a.next('office', (m) => m.desks.some((d) => d.id === DESK && d.locked));
    a.send({ t: 'deskInvite', memberId: idB });
    await b.next('notify', (m) => m.kind === 'deskInvite');
    await b.untilLinks((l) => l.some((x) => x.peer === c.id));
    const stop = await busyLobby();
    try {
      for (let i = 0; i < 10; i++) {
        b.at(8.4, 11.5);
        b.at(8.6, 11.5);
        b.at(6.5, 11.5); // onto the locked desk
        b.send({ t: 'rtc', to: c.id, data: { sdp: `in${i}` } });
        await wait(30);
        b.at(8.5, 11.5);
        await b.untilLinks((l) => l.some((x) => x.peer === c.id));
        await wait(20);
      }
    } finally {
      stop();
    }
    await wait(200);
    expect(c.all('rtc')).toHaveLength(0);
  }, 20_000);
});

describe('moves within one place', () => {
  it('still link two people who walk up to each other, within a window', async () => {
    server = await startTestServer({ tickMs: 60_000 });
    const a = await join('A', { x: 20.5, y: 19.5 });
    const c = await join('C', { x: 28.5, y: 19.5 });
    await wait(100);
    const stop = await busyLobby();
    try {
      c.at(21.5, 19.5);
      const t0 = Date.now();
      await c.untilLinks((l) => l.some((x) => x.peer === a.id), 1000);
      expect(Date.now() - t0).toBeLessThan(500);
    } finally {
      stop();
    }
  });
});

describe('building the office input', () => {
  it('builds it at most twice per recompute, whatever the number of people', async () => {
    server = await startTestServer({ tickMs: 60_000 });
    const linkInput = vi.spyOn(OfficeState.prototype, 'linkInput');
    const update = LinkEngine.prototype.update;
    const perRun: number[] = [];
    vi.spyOn(LinkEngine.prototype, 'update').mockImplementation(function (this: LinkEngine) {
      const before = linkInput.mock.calls.length;
      update.call(this);
      perRun.push(linkInput.mock.calls.length - before);
    });
    const people = [];
    for (let i = 0; i < 10; i++) people.push(await join(`P${i}`, { x: 15.5 + i, y: 19.5 }));
    await wait(100);
    perRun.length = 0;
    people[0].at(15.6, 19.5);
    await people[0].quiet('links', 150);
    expect(perRun.length).toBeGreaterThan(0);
    expect(Math.max(...perRun)).toBeLessThanOrEqual(2);
  });
});
