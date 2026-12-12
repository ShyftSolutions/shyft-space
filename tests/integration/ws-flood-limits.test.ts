import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RunningServer } from '../../server/app';
import type { ClientMsg, ServerMsg } from '../../shared/protocol';
import { areaById } from '../../shared/map';
import { connectClient, newMemberId, startTestServer, type TestClient } from './helpers';

// One browser, changed or buggy, cannot flood everyone else: past each kind's limit its messages are dropped without a reply,
// and at a normal pace every one still goes through. Cooldowns are shortened so nothing here waits seconds.

const Y = 19.5; // row 19 of the lobby is open floor
const COOL = 300; // knock, invite, ring and wave cooldowns on this server
const SETTLE = 300;
const DESK = 'desk-5-13';
const DESK2 = 'desk-9-13'; // the host in the invitation case keeps DESK

let server: RunningServer;
let clients: TestClient[] = [];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const join = async (name: string, x = 15.5, y = Y, memberId?: string) => {
  const c = await connectClient(server.port, name, memberId ? { memberId } : {});
  c.at(x, y);
  clients.push(c);
  await wait(50); // let the join and first move settle before counting
  return c;
};

/** How many messages of type `t` matching `pred` the client has after `run` and a short settle. */
async function delivered<T extends ServerMsg['t']>(
  to: TestClient, t: T, pred: (m: Extract<ServerMsg, { t: T }>) => boolean, run: () => void | Promise<void>, settle = SETTLE,
): Promise<number> {
  const before = to.all(t).filter(pred).length;
  await run();
  await wait(settle);
  return to.all(t).filter(pred).length - before;
}

const burst = (c: TestClient, n: number, msg: (i: number) => ClientMsg) => {
  for (let i = 0; i < n; i++) c.send(msg(i));
};

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  server = await startTestServer({ knockCooldownMs: COOL, inviteCooldownMs: COOL, ringCooldownMs: COOL, waveCooldownMs: COOL });
});
afterEach(() => {
  vi.useRealTimers();
  clients.forEach((c) => c.close());
  clients = [];
  Object.assign(areaById('meet-b')!, { restricted: false, allowed: [] });
});
afterAll(async () => {
  vi.restoreAllMocks();
  await server.close();
});

describe('moves', () => {
  it('passes 60 a second on and drops the rest', async () => {
    const a = await join('MoveA');
    const b = await join('MoveB', 20.5);
    await wait(1000); // the move that placed them has left the window
    const got = await delivered(b, 'state', (m) => m.id === a.id, () => burst(a, 100, (i) => ({ t: 'state', x: 15.5 + i * 0.01, y: Y, a: 0, mode: '2d', moving: true })));
    expect(got).toBe(60);
  });

  it('delivers every move at the browser pace (15 a second for 3 s), and the last one is where they stand', async () => {
    const a = await join('WalkA');
    const b = await join('WalkB', 20.5);
    const got = await delivered(b, 'state', (m) => m.id === a.id, async () => {
      for (let i = 0; i < 45; i++) {
        a.send({ t: 'state', x: 15.5 + i * 0.02, y: Y, a: 0, mode: '2d', moving: true });
        await wait(1000 / 15);
      }
    });
    expect(got).toBe(45);
    expect(b.all('state').filter((m) => m.id === a.id).at(-1)!.x).toBeCloseTo(15.5 + 44 * 0.02);
  });
});

describe('chat', () => {
  it('passes 5 lines a second on and drops the rest', async () => {
    const a = await join('ChatA');
    const b = await join('ChatB', 20.5);
    const got = await delivered(b, 'chat', (m) => m.id === a.id, () => burst(a, 12, (i) => ({ t: 'chat', text: `line ${i}` })));
    expect(got).toBe(5);
    expect(a.all('notify').filter((m) => m.kind === 'error')).toHaveLength(0); // dropped without a reply
  });

  it('passes at most 60 lines a minute, even at 5 a second', async () => {
    const a = await join('MinA');
    const b = await join('MinB', 20.5);
    vi.useFakeTimers({ toFake: ['Date'] }); // only the clock: sockets and timers stay real
    const start = Date.now();
    const mine = (m: Extract<ServerMsg, { t: 'chat' }>) => m.id === a.id;
    const before = b.all('chat').filter(mine).length;
    for (let s = 0; s < 13; s++) {
      vi.setSystemTime(start + s * 1100); // a new second each round, all inside one minute
      burst(a, 5, (i) => ({ t: 'chat', text: `r${s} ${i}` }));
      await wait(50);
    }
    await wait(SETTLE);
    expect(b.all('chat').filter(mine).length - before).toBe(60);
  });

  it('keeps the minute count for a member who reconnects', async () => {
    const memberId = newMemberId();
    const a = await join('Again', 15.5, Y, memberId);
    const b = await join('Hears', 20.5);
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.now();
    for (let s = 0; s < 12; s++) {
      vi.setSystemTime(start + s * 1100);
      burst(a, 5, (i) => ({ t: 'chat', text: `r${s} ${i}` }));
      await wait(50);
    }
    await wait(SETTLE);
    expect(b.all('chat').filter((m) => m.id === a.id)).toHaveLength(60);
    a.close();
    await wait(100);
    vi.setSystemTime(start + 14_000); // a new second, same minute
    const again = await join('Again', 15.5, Y, memberId);
    expect(await delivered(b, 'chat', (m) => m.id === again.id, () => again.send({ t: 'chat', text: 'one more' }))).toBe(0);
  });

  it('delivers every line at a normal pace', async () => {
    const a = await join('PaceA');
    const b = await join('PaceB', 20.5);
    const got = await delivered(b, 'chat', (m) => m.id === a.id, async () => {
      for (let i = 0; i < 4; i++) {
        a.send({ t: 'chat', text: `hello ${i}` });
        await wait(250);
      }
    });
    expect(got).toBe(4);
  });
});

describe('desks', () => {
  it('passes 4 desk changes a second on and drops the rest', async () => {
    const a = await join('DeskA', 15.5, Y, newMemberId());
    const b = await join('DeskB', 20.5);
    const got = await delivered(b, 'office', () => true, () => burst(a, 12, (i) => ({ t: 'desk', op: i % 2 ? 'unclaim' : 'claim', deskId: DESK })));
    expect(got).toBe(4);
  });

  it('sends a guest one invitation at a time, and at most 2 invitations a second overall', async () => {
    const a = await join('Host', 15.5, Y, newMemberId());
    a.send({ t: 'desk', op: 'claim', deskId: DESK });
    await wait(100);
    const ids = [newMemberId(), newMemberId(), newMemberId()];
    const guests = [await join('G1', 20.5, Y, ids[0]), await join('G2', 21.5, Y, ids[1]), await join('G3', 22.5, Y, ids[2])];
    const invites = (g: TestClient) => g.all('notify').filter((m) => m.kind === 'deskInvite').length;

    burst(a, 6, () => ({ t: 'deskInvite', memberId: ids[0] }));
    await wait(SETTLE);
    expect(invites(guests[0])).toBe(1); // the same guest once, though 2 got through the per-second limit

    await wait(1000); // a new second, and past the guest cooldown
    burst(a, 3, (i) => ({ t: 'deskInvite', memberId: ids[i] }));
    await wait(SETTLE);
    expect(guests.map(invites)).toEqual([2, 1, 0]); // 2 a second overall

    await wait(1000);
    a.send({ t: 'deskInvite', memberId: ids[2] });
    await wait(SETTLE);
    expect(invites(guests[2])).toBe(1); // at a normal pace it goes through
  });

  it('delivers desk changes at a normal pace', async () => {
    const a = await join('DeskPace', 15.5, Y, newMemberId());
    const b = await join('DeskPaceB', 20.5);
    const got = await delivered(b, 'office', () => true, async () => {
      for (const op of ['claim', 'unclaim', 'claim', 'unclaim'] as const) {
        a.send({ t: 'desk', op, deskId: DESK2 });
        await wait(300);
      }
    });
    expect(got).toBe(4);
  });
});

describe('knocks', () => {
  async function setup() {
    const room = areaById('meet-b')!;
    const inside = newMemberId();
    Object.assign(room, { restricted: true, allowed: [inside] });
    const a = await join('Inside', 30.5, 3.5, inside);
    await a.next('office', (m) => m.areas.find((x) => x.id === 'meet-b')?.occupants === 1);
    const b = await join('Knocker', 31.5, 3.5, newMemberId());
    await b.next('correct');
    return { a, b };
  }
  const knocks = (m: Extract<ServerMsg, { t: 'notify' }>) => m.kind === 'knock';

  it('passes one knock per member per cooldown and drops the rest', async () => {
    const { a, b } = await setup();
    expect(await delivered(a, 'notify', knocks, () => burst(b, 10, () => ({ t: 'knock', areaId: 'meet-b' })))).toBe(1);
  });

  it('delivers knocks spaced past the cooldown, and a mistaken knock does not hold up the next', async () => {
    const { a, b } = await setup();
    const got = await delivered(a, 'notify', knocks, async () => {
      b.send({ t: 'knock', areaId: 'no-such-room' });
      await b.next('notify', (m) => m.kind === 'error');
      b.send({ t: 'knock', areaId: 'meet-b' });
      await wait(COOL + 100);
      b.send({ t: 'knock', areaId: 'meet-b' });
    });
    expect(got).toBe(2);
  });
});

describe('status and mic/camera', () => {
  it('passes 4 status changes a second on and drops the rest', async () => {
    const a = await join('StA');
    const b = await join('StB', 20.5);
    const got = await delivered(b, 'presence', (m) => m.id === a.id && !!m.status, () =>
      burst(a, 10, (i) => ({ t: 'status', kind: 'busy', text: `s${i}` })));
    expect(got).toBe(4);
  });

  it('passes 20 mic/camera changes a second on and drops the rest', async () => {
    const a = await join('MedA');
    const b = await join('MedB', 20.5);
    const got = await delivered(b, 'presence', (m) => m.id === a.id && m.mic !== undefined, () =>
      burst(a, 40, (i) => ({ t: 'media', mic: i % 2 === 0, cam: false })));
    expect(got).toBe(20);
  });

  it('delivers status and mic changes at a normal pace', async () => {
    const a = await join('NormA');
    const b = await join('NormB', 20.5);
    const status = await delivered(b, 'presence', (m) => m.id === a.id && !!m.status, async () => {
      for (const kind of ['busy', 'available', 'busy'] as const) {
        a.send({ t: 'status', kind });
        await wait(300);
      }
    });
    expect(status).toBe(3);
    const media = await delivered(b, 'presence', (m) => m.id === a.id && m.mic !== undefined, async () => {
      for (let i = 0; i < 5; i++) {
        a.send({ t: 'media', mic: i % 2 === 0, cam: false });
        await wait(100);
      }
    });
    expect(media).toBe(5);
  });
});

describe('rings and waves', () => {
  it('passes one ring a second overall, and one per person per cooldown', async () => {
    const a = await join('Ringer');
    const b = await join('RingB', 20.5);
    const c = await join('RingC', 21.5);
    const rang = (m: Extract<ServerMsg, { t: 'notify' }>) => m.kind === 'ring';
    burst(a, 5, () => ({ t: 'ring', to: b.id }));
    burst(a, 5, () => ({ t: 'ring', to: c.id }));
    await wait(SETTLE);
    expect(b.all('notify').filter(rang).length + c.all('notify').filter(rang).length).toBe(1);
    // Repeats to the same person get the cooldown answer, as before; the ring to someone else was dropped without one.
    expect(a.all('notify').filter((m) => m.kind === 'error')).toHaveLength(4);

    await wait(1000);
    a.send({ t: 'ring', to: c.id });
    await wait(SETTLE);
    expect(c.all('notify').filter(rang)).toHaveLength(1); // at a normal pace it goes through
  });

  it('passes two waves a second overall, and one per person per cooldown', async () => {
    const a = await join('Waver');
    const targets = [await join('W1', 20.5), await join('W2', 21.5), await join('W3', 22.5)];
    const waves = (t: TestClient) => t.all('notify').filter((m) => m.kind === 'wave').length;
    burst(a, 4, () => ({ t: 'wave', to: targets[0].id }));
    await wait(SETTLE);
    expect(waves(targets[0])).toBe(1); // the second one through the per-second limit meets the per-person cooldown

    await wait(1000);
    for (const t of targets) a.send({ t: 'wave', to: t.id });
    await wait(SETTLE);
    expect(targets.map(waves)).toEqual([2, 1, 0]);
  });
});

describe('everything else', () => {
  it('limits message types without a limit of their own to 20 a second together, unknown ones included', async () => {
    const a = await join('Other');
    const errors = () => a.all('notify').filter((m) => m.kind === 'error').length;
    const before = errors();
    burst(a, 30, () => ({ t: 'walkToDesk' }));
    await wait(SETTLE);
    expect(errors() - before).toBe(20); // each one that gets through is answered "You have not claimed a desk yet."

    await wait(1000);
    burst(a, 20, () => ({ t: 'nope' }) as unknown as ClientMsg);
    a.send({ t: 'walkToDesk' });
    await wait(SETTLE);
    expect(errors() - before).toBe(20); // unknown types used up the same allowance
  });

  it('counts a type sent as a list as an unknown type', async () => {
    const a = await join('ListType');
    const errors = () => a.all('notify').filter((m) => m.kind === 'error').length;
    const before = errors();
    burst(a, 20, () => ({ t: ['knock'], areaId: 'meet-b' }) as unknown as ClientMsg);
    a.send({ t: 'walkToDesk' });
    await wait(SETTLE);
    expect(errors() - before).toBe(0); // the list types used up the allowance, so the walk was dropped too
  });

  it('limits the replies to kinds that answer every message, such as a knock on something that is not a room', async () => {
    const a = await join('Knocky');
    const errors = () => a.all('notify').filter((m) => m.kind === 'error').length;
    const before = errors();
    burst(a, 30, () => ({ t: 'knock', areaId: 'no-such-room' }));
    await wait(SETTLE);
    expect(errors() - before).toBe(20);
  });

  it('answers every one at a normal pace', async () => {
    const a = await join('OtherPace');
    const before = a.all('notify').length;
    for (let i = 0; i < 5; i++) {
      a.send({ t: 'walkToDesk' });
      await wait(60);
    }
    await wait(SETTLE);
    expect(a.all('notify').length - before).toBe(5);
  });
});
