import { afterEach, describe, expect, it } from 'vitest';
import { SPAWN } from '../../shared/map';
import type { RunningServer, ServerOptions } from '../../server/app';
import { connectClient, startTestServer, type TestClient } from './helpers';

// The production wait before a new open-floor pair links (shared/proximity.ts LINK_DWELL_MS), on a clock the test
// moves: no assertion here depends on real elapsed time except the one marked "real time". Every recompute (a move,
// a tick every 50 ms) reads `clock`, so a link that arrives while the clock stands still had no wait.
// Moves are worked out at once (linkCoalesceMs 0), so each step is linked on the clock it was sent at.

let server: RunningServer | undefined;
let clients: TestClient[] = [];
let clock = 0;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Long enough for a few link ticks on the current clock. */
const SETTLE_MS = 200;
/** One position message: at walk speed (3.6 tiles/s every 66 ms) and running (x 1.8). */
const WALK = 0.24;
const RUN = 0.43;
const STEP_MS = 66;
/** Chat is limited to 5 lines a second per connection. */
const CHAT_PACE_MS = 210;

async function boot(opts: Partial<ServerOptions> = {}) {
  clock = 10_000;
  server = await startTestServer({ linkDwellMs: 500, linkNow: () => clock, linkCoalesceMs: 0, ...opts });
  return server;
}

afterEach(async () => {
  clients.forEach((c) => c.close());
  clients = [];
  await server?.close();
  server = undefined;
});

/** Joins at the spawn point, then stands at `at` when given. */
async function join(name: string, at?: { x: number; y: number }, extra: Record<string, unknown> = {}) {
  const c = await connectClient(server!.port, name, extra);
  clients.push(c);
  if (at) c.at(at.x, at.y);
  return c;
}

/** Someone in the far corner of the east room, who is sent everyone's moves: a step is in once they have seen it. */
async function observer() {
  return join('Observer', { x: 37.5, y: 24.5 });
}

/** Sends one step on the current clock and waits until the server has taken it. */
async function step(obs: TestClient, c: TestClient, x: number, y: number) {
  c.send({ t: 'state', x, y, a: 0, mode: '2d', moving: true });
  await obs.next('state', (m) => m.id === c.id && Math.abs(m.x - x) < 1e-9 && Math.abs(m.y - y) < 1e-9);
}

const conversationPeers = (c: TestClient) => c.links().filter((l) => l.kind === 'conversation').map((l) => l.peer);
/** True when any link set `c` was ever sent named `other`. */
const everLinked = (c: TestClient, other: TestClient) => c.all('links').some((m) => m.links.some((l) => l.peer === other.id));
const linkedTo = (other: TestClient) => (links: { peer: string }[]) => links.some((l) => l.peer === other.id);
const notLinkedTo = (other: TestClient) => (links: { peer: string }[]) => !links.some((l) => l.peer === other.id);

/** Two people standing 1.5 tiles apart in the lobby, linked after the wait. */
async function linkedPair() {
  const a = await join('A', { x: 19.5, y: 19.5 });
  const b = await join('B', { x: 21, y: 19.5 });
  await wait(SETTLE_MS);
  clock += 550;
  await a.untilLinks(linkedTo(b));
  await b.untilLinks(linkedTo(a));
  return [a, b] as const;
}

describe('no call flashes up', () => {
  it('when someone walks off the spawn point as another person arrives on it', async () => {
    await boot();
    const obs = await observer();
    const a = await join('A');
    await wait(SETTLE_MS);
    let b: TestClient | undefined;
    let x = SPAWN.x;
    while (x > SPAWN.x - 4.5) {
      x = Math.max(SPAWN.x - 4.5, x - WALK);
      clock += STEP_MS;
      await step(obs, a, x, SPAWN.y);
      if (!b && SPAWN.x - x >= 2.3) b = await join('B');
    }
    await wait(SETTLE_MS);
    expect(b).toBeDefined();
    expect(everLinked(a, b!)).toBe(false);
    expect(everLinked(b!, a)).toBe(false);
  });

  it('two newcomers standing on the spawn point link after half a second', async () => {
    await boot();
    const a = await join('A');
    const b = await join('B');
    await wait(SETTLE_MS); // a newcomer is in the links from the next tick
    clock += 400;
    await wait(SETTLE_MS);
    expect(everLinked(a, b)).toBe(false);
    clock += 150;
    await a.untilLinks(linkedTo(b));
    await b.untilLinks(linkedTo(a));
  });

  it('when someone walks past a person standing, one tile to the side: no link and no call setup', async () => {
    await boot();
    const obs = await observer();
    const a = await join('A', { x: 14.5, y: 17.5 });
    const b = await join('B', { x: 20.5, y: 18.5 });
    await wait(SETTLE_MS);
    for (let x = 14.5; x <= 26.5; x += WALK) {
      clock += STEP_MS;
      await step(obs, a, x, 17.5);
      a.send({ t: 'rtc', to: b.id, data: { sdp: 'offer' } });
    }
    await wait(SETTLE_MS);
    expect(everLinked(a, b)).toBe(false);
    expect(everLinked(b, a)).toBe(false);
    expect(b.all('rtc')).toHaveLength(0);
  });
});

describe('a call starts once two people keep about the same place', () => {
  // Columns 14 and 15 are open from row 17 to row 25: two people 1.5 tiles apart walk up the west side of the lobby.
  const AX = 14.2, BX = 15.7, FROM_Y = 25.5;

  interface Walkers { obs: TestClient; a: TestClient; b: TestClient }
  /** Walks a and b north side by side; `move` takes step i. Checks there is no link before 500 ms on the clock. */
  async function walkTogether(steps: number, move: (w: Walkers, i: number) => Promise<void>) {
    await boot();
    const obs = await observer();
    const a = await join('A', { x: AX, y: FROM_Y });
    const b = await join('B', { x: BX, y: FROM_Y });
    await wait(SETTLE_MS);
    const start = clock; // in range from here
    for (let i = 1; i <= steps; i++) {
      await move({ obs, a, b }, i);
      if (clock + STEP_MS >= start + 500 && clock < start + 500) {
        // The last step before the wait is over: nothing linked yet.
        await wait(SETTLE_MS);
        expect(everLinked(a, b), `at +${clock - start} ms`).toBe(false);
      }
      if (clock >= start + 500) break;
    }
    expect(clock).toBeGreaterThanOrEqual(start + 500);
    await a.untilLinks(linkedTo(b));
    await b.untilLinks(linkedTo(a));
    return { obs, a, b };
  }

  it('walking side by side, in step', async () => {
    await walkTogether(20, async ({ obs, a, b }, i) => {
      clock += STEP_MS;
      await step(obs, a, AX, FROM_Y - i * WALK);
      await step(obs, b, BX, FROM_Y - i * WALK);
    });
  });

  for (const [speed, size] of [['walking', WALK], ['running', RUN]] as const) {
    it(`${speed} side by side, out of step, once with one person a whole message late`, async () => {
      let by = FROM_Y;
      await walkTogether(20, async ({ obs, a, b }, i) => {
        clock += STEP_MS / 2;
        await step(obs, a, AX, FROM_Y - i * size);
        clock += STEP_MS / 2;
        // b's message at step 3 arrives with the next one.
        if (i === 3) return;
        by -= i === 4 ? 2 * size : size;
        await step(obs, b, BX, by);
      });
    });
  }

  it('walking up to someone and stopping: the call starts about half a second after the stop', async () => {
    await boot();
    const obs = await observer();
    const a = await join('A', { x: 14.5, y: 19.5 });
    const b = await join('B', { x: 20.5, y: 19.5 });
    await wait(SETTLE_MS);
    // In range from step 13 (x 17.62); the vector moves past a tile at step 18 (x 18.82), which restarts the wait;
    // the stop is at x 19.0 one step later.
    for (let i = 1; i <= 19; i++) {
      clock += STEP_MS;
      await step(obs, a, Math.min(19, 14.5 + i * WALK), 19.5);
    }
    clock += 400;
    await wait(SETTLE_MS);
    expect(everLinked(a, b)).toBe(false);
    clock += 150;
    await a.untilLinks(linkedTo(b));
    await b.untilLinks(linkedTo(a));
  });

  it('a third person walking up to a standing pair joins its conversation', async () => {
    await boot();
    const obs = await observer();
    const [a, b] = await linkedPair();
    const c = await join('C', { x: 14.5, y: 21.5 });
    await wait(SETTLE_MS);
    for (let x = 14.5; x < 18; ) {
      x = Math.min(18, x + WALK);
      clock += STEP_MS;
      await step(obs, c, x, 21.5);
    }
    clock += 550;
    await c.untilLinks(linkedTo(a));
    const last = c.all('links').at(-1)!;
    expect([...last.conversation!.members].sort()).toEqual([a.id, b.id, c.id].sort());
  });

  it('switching Do Not Disturb off next to someone: back at once within 2 s, otherwise a new wait', async () => {
    await boot();
    const [a, b] = await linkedPair();
    b.send({ t: 'status', kind: 'dnd' });
    await a.untilLinks(notLinkedTo(b));
    // Off again with the clock unmoved: they were in one conversation a moment ago, so no wait.
    b.send({ t: 'status', kind: 'available' });
    await a.untilLinks(linkedTo(b));
    b.send({ t: 'status', kind: 'dnd' });
    await a.untilLinks(notLinkedTo(b));
    clock += 2500;
    await wait(SETTLE_MS);
    const sets = a.all('links').length;
    b.send({ t: 'status', kind: 'available' });
    await wait(SETTLE_MS); // taken on the clock as it stands
    clock += 400;
    await wait(SETTLE_MS);
    expect(a.all('links').slice(sets).some((m) => linkedTo(b)(m.links))).toBe(false);
    clock += 150;
    await a.untilLinks(linkedTo(b));
  });

  it('arriving next to someone by a jump across the office (go to a desk, a ring): the wait starts on arrival', async () => {
    await boot();
    const a = await join('A', { x: 35.5, y: 10.5 });
    const b = await join('B', { x: 20.5, y: 19.5 });
    await wait(SETTLE_MS);
    a.at(19, 19.5);
    await wait(SETTLE_MS); // taken on the clock as it stands
    clock += 400;
    await wait(SETTLE_MS);
    expect(everLinked(a, b)).toBe(false);
    clock += 150;
    await a.untilLinks(linkedTo(b));
  });

  it('real time: two people standing 1.5 tiles apart are linked within 2 s', async () => {
    await boot({ linkNow: undefined });
    const a = await join('A', { x: 19.5, y: 19.5 });
    const b = await join('B', { x: 21, y: 19.5 });
    await a.untilLinks(linkedTo(b), 2000);
  });
});

// Principle III: every private context and every unlink works as before, with no wait. The clock is held still.
describe('privacy edges stay instant', () => {
  const DESK = 'desk-5-13';
  const SEAT = { x: 6.5, y: 12.5 };
  const BEHIND = { x: 6.5, y: 11.5 };

  it('two people in a private meeting room, far apart, are linked with the clock unmoved', async () => {
    await boot();
    const a = await join('A', { x: 2.5, y: 2.5 });
    const b = await join('B', { x: 11.5, y: 7.5 });
    await a.untilLinks((l) => l.some((x) => x.peer === b.id && x.context === 'area:meet-a'));
    await b.untilLinks((l) => l.some((x) => x.peer === a.id && x.context === 'area:meet-a'));
  });

  async function lockedDesk() {
    const idA = crypto.randomUUID();
    const idB = crypto.randomUUID();
    const a = await join('A', SEAT, { memberId: idA });
    const b = await join('B', { x: 20.5, y: 19.5 }, { memberId: idB });
    a.send({ t: 'desk', op: 'claim', deskId: DESK });
    await a.next('office', (m) => m.desks.some((d) => d.id === DESK && d.owner?.memberId === idA));
    a.send({ t: 'desk', op: 'lock' });
    await a.next('office', (m) => m.desks.some((d) => d.id === DESK && d.locked));
    a.send({ t: 'deskInvite', memberId: idB });
    await b.next('notify', (m) => m.kind === 'deskInvite');
    b.at(BEHIND.x, BEHIND.y);
    await a.untilLinks((l) => l.some((x) => x.peer === b.id && x.context === `desk:${DESK}`));
    await b.untilLinks((l) => l.some((x) => x.peer === a.id && x.context === `desk:${DESK}`));
    return [a, b] as const;
  }

  it('a locked desk links its owner and guest with the clock unmoved, and nobody next door ever joins it', async () => {
    await boot();
    const [a, b] = await lockedDesk();
    const c = await join('C', { x: 8.5, y: 12.5 });
    await wait(SETTLE_MS);
    for (let i = 0; i < 8; i++) {
      c.at(8.5, i % 2 ? 11.5 : 12.5);
      a.send({ t: 'chat', text: `secret ${i}` });
      a.send({ t: 'rtc', to: c.id, data: { sdp: `a${i}` } });
      clock += 200; // long enough for any wait to be over
      await wait(CHAT_PACE_MS);
    }
    await wait(SETTLE_MS);
    expect(everLinked(c, a)).toBe(false);
    expect(everLinked(c, b)).toBe(false);
    expect(c.all('rtc')).toHaveLength(0);
    expect(c.all('chat')).toHaveLength(0);
  });

  it('unlocking a desk with both inside leaves them pod neighbours at once (as today)', async () => {
    await boot();
    const [a, b] = await lockedDesk();
    a.send({ t: 'desk', op: 'unlock' });
    // Both are on the same ambient desk: they hear each other quietly, which has no wait.
    await a.untilLinks((l) => l.some((x) => x.peer === b.id && x.kind === 'ambient'));
    expect(a.links().some((l) => l.kind === 'conversation')).toBe(false);
  });

  it('unlinks with the clock unmoved: walking 4+ tiles away, Do Not Disturb, leaving the room, disconnecting', async () => {
    await boot();
    // Walking away.
    let [a, b] = await linkedPair();
    b.at(25.5, 19.5);
    await a.untilLinks(notLinkedTo(b));
    await b.untilLinks(notLinkedTo(a));
    a.close();
    b.close();

    // Do Not Disturb.
    [a, b] = await linkedPair();
    b.send({ t: 'status', kind: 'dnd' });
    await a.untilLinks(notLinkedTo(b));
    await b.untilLinks(notLinkedTo(a));
    a.close();
    b.close();

    // Leaving a private room.
    const inA = await join('In', { x: 2.5, y: 2.5 });
    const inB = await join('In2', { x: 11.5, y: 7.5 });
    await inA.untilLinks(linkedTo(inB));
    inB.at(30.5, 24.5);
    await inA.untilLinks(notLinkedTo(inB));
    await inB.untilLinks(notLinkedTo(inA));

    // Disconnecting.
    [a, b] = await linkedPair();
    b.close();
    await a.untilLinks(notLinkedTo(b));
  });

  // Meeting Room A's door is the tile (6, 9), which counts as outside; (6, 10) is the corridor below it.
  async function leaveOneAfterTheOther(dwellMs: number, gapMs: number) {
    await boot({ linkDwellMs: dwellMs });
    const a = await join('A', { x: 6.5, y: 8.5 });
    const b = await join('B', { x: 5.5, y: 8.5 });
    await a.untilLinks((l) => l.some((x) => x.peer === b.id && x.context === 'area:meet-a'));
    a.at(6.5, 9.5);
    a.at(6.5, 10.5);
    // The first one out is cut off at once.
    await a.untilLinks(notLinkedTo(b));
    await b.untilLinks(notLinkedTo(a));
    clock += gapMs;
    await wait(SETTLE_MS);
    b.at(6.5, 9.5);
    return [a, b] as const;
  }

  it('leaving a room one after the other links again at once, without the wait (as with no wait at all)', async () => {
    let [a, b] = await leaveOneAfterTheOther(0, 300);
    await a.untilLinks((l) => l.some((x) => x.peer === b.id && x.context === 'open'));
    clients.forEach((c) => c.close());
    clients = [];
    await server!.close();

    [a, b] = await leaveOneAfterTheOther(500, 300);
    await a.untilLinks((l) => l.some((x) => x.peer === b.id && x.context === 'open'));
    await b.untilLinks((l) => l.some((x) => x.peer === a.id && x.context === 'open'));
  });

  it('leaving a room more than 2 s after the other waits like a new pair', async () => {
    const [a, b] = await leaveOneAfterTheOther(500, 2500);
    await wait(SETTLE_MS);
    expect(a.links().some((l) => l.peer === b.id)).toBe(false);
    clock += 550;
    await a.untilLinks(linkedTo(b));
  });

  it('someone on the doorway or against the outside wall of a room is sent nothing from it while the clock runs', async () => {
    await boot();
    const a = await join('A', { x: 2.5, y: 2.5 });
    const b = await join('B', { x: 11.5, y: 7.5 });
    const c = await join('C', { x: 6.5, y: 9.5 });
    await a.untilLinks(linkedTo(b));
    await wait(SETTLE_MS);
    const before = c.all('links').length;
    for (let i = 0; i < 10; i++) {
      if (i % 2) c.at(3.5, 10.5);
      else c.at(6.5, 9.5);
      a.send({ t: 'chat', text: `secret ${i}` });
      a.send({ t: 'rtc', to: c.id, data: { sdp: `a${i}` } });
      b.send({ t: 'rtc', to: c.id, data: { sdp: `b${i}` } });
      clock += 200;
      await wait(CHAT_PACE_MS);
    }
    await wait(SETTLE_MS);
    expect(c.all('rtc')).toHaveLength(0);
    expect(c.all('chat')).toHaveLength(0);
    for (const m of c.all('links').slice(before)) {
      expect(m.links.map((l) => l.peer)).not.toContain(a.id);
      expect(m.links.map((l) => l.peer)).not.toContain(b.id);
      expect(m.conversation?.members ?? []).not.toContain(a.id);
    }
  });

  it('call setup is refused between a pair that is still waiting, and passed once they are linked', async () => {
    await boot();
    const a = await join('A', { x: 19.5, y: 19.5 });
    const b = await join('B', { x: 21, y: 19.5 });
    await wait(SETTLE_MS);
    a.send({ t: 'rtc', to: b.id, data: { sdp: 'early' } });
    expect(await b.quiet('rtc', SETTLE_MS)).toHaveLength(0);
    clock += 550;
    await a.untilLinks(linkedTo(b));
    a.send({ t: 'rtc', to: b.id, data: { sdp: 'now' } });
    expect((await b.next('rtc')).data).toEqual({ sdp: 'now' });
    expect(conversationPeers(b)).toEqual([a.id]);
  });
});
