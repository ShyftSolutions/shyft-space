import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunningServer, ServerOptions } from '../../server/app';
import { setStudioItems } from '../../shared/catalog';
import { defaultLayout } from '../../shared/default-layout';
import { cloneLayout, type Layout } from '../../shared/layout';
import { SPAWN, compileDefault, isBlocking, setWorld } from '../../shared/map';
import { ALLOWANCE_CAP } from '../../shared/movement';
import type { Team } from '../../shared/protocol';
import { itemDef, openSpots } from '../unit/fixtures/items';
import { api, connectClient, newMemberId, startTestServer, type TestClient } from './helpers';

// A changed browser cannot stand inside walls or jump across the map (code QA Q17). These run with the speed check ON,
// as production does; the shared helper switches it off for the older files.

vi.setConfig({ testTimeout: 15_000 });

let server: RunningServer | undefined;
let clients: TestClient[] = [];
afterEach(async () => {
  clients.forEach((c) => c.close());
  clients = [];
  await server?.close();
  server = undefined;
  setStudioItems([]);
  setWorld(compileDefault());
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const boot = async (opts: Partial<ServerOptions> = {}) => {
  server = await startTestServer({ moveSpeedCheck: true, publishCooldownMs: 0, draftCooldownMs: 0, ...opts });
  return server;
};
const join = async (name: string, extra = {}) => {
  const c = await connectClient(server!.port, name, { memberId: newMemberId(), ...extra });
  clients.push(c);
  return c;
};
/** True when the server took the move: no refusal came back and the counters did not change. */
async function accepted(c: TestClient, x: number, y: number) {
  const before = server!.moveStats();
  c.at(x, y);
  const refusals = (await c.quiet('teleport', 150)).filter((t) => t.reason === 'layout');
  const after = server!.moveStats();
  return refusals.length === 0 && after.wall === before.wall && after.speed === before.speed;
}
const withWalls = (l: Layout, tiles: [number, number][]): Layout => {
  const c = cloneLayout(l);
  for (const [x, y] of tiles) {
    const i = y * c.w + x;
    c.walls = c.walls.slice(0, i) + '#' + c.walls.slice(i + 1);
  }
  return c;
};

// Free floor in the default office (see shared/default-layout.ts): the lobby, the east room and the desk aisle.
const EAST = { x: 33.5, y: 20.5 };
const LOBBY = { x: 15.5, y: 24.5 };
const AISLE = { x: 15.5, y: 12.5 };
const DESK = 'desk-5-13';
const SEAT = { x: 6.5, y: 12.5 };

describe('the wall check', () => {
  it('refuses a move whose centre is inside a wall or furniture, and sends the person back where they were', async () => {
    await boot();
    const a = await join('Ana');
    const b = await join('Ben');
    expect(isBlocking(4, 4)).toBe(true);
    a.at(4.5, 4.5);
    const back = await a.next('teleport');
    // The reason is borrowed: 'layout' makes the browser take the position without a notice.
    expect(back).toMatchObject({ x: SPAWN.x, y: SPAWN.y, reason: 'layout' });
    expect(server!.moveStats()).toEqual({ wall: 1, speed: 0 });
    expect(await b.quiet('state', 100)).toEqual([]); // nobody saw the move
    expect(a.all('correct')).toEqual([]);

    // The browser's echo of the position it was sent back to is fine, and does not use up the first-move placement.
    expect(await accepted(a, back.x, back.y)).toBe(true);
    expect(await accepted(a, EAST.x, EAST.y)).toBe(true);
  });

  it('applies with the speed check switched off too', async () => {
    await boot({ moveSpeedCheck: false });
    const a = await join('Ana');
    a.at(4.5, 4.5);
    expect(await a.next('teleport')).toMatchObject({ reason: 'layout' });
    expect(server!.moveStats().wall).toBe(1);
    expect(await accepted(a, EAST.x, EAST.y)).toBe(true);
    expect(await accepted(a, LOBBY.x, LOBBY.y)).toBe(true); // a far jump passes: only the speed check is switched off
  });
});

describe('the speed check', () => {
  it('takes a far first move as a placement (a reconnect keeps its spot) and refuses the second far jump', async () => {
    await boot();
    const a = await join('Ana');
    const b = await join('Ben');
    expect(await accepted(a, EAST.x, EAST.y)).toBe(true);
    expect(b.all('state').at(-1)).toMatchObject({ id: a.id, x: EAST.x, y: EAST.y });

    a.at(LOBBY.x, LOBBY.y); // 18 tiles
    expect(await a.next('teleport')).toMatchObject({ x: EAST.x, y: EAST.y, reason: 'layout' });
    expect(server!.moveStats()).toEqual({ wall: 0, speed: 1 });
    expect(await b.quiet('state', 100)).toEqual([]);

    // An honest step from where the server has them is fine.
    expect(await accepted(a, EAST.x + 0.2, EAST.y)).toBe(true);
  });

  it('lets an honest runner through, 15 moves a second', async () => {
    await boot();
    const a = await join('Ana');
    expect(await accepted(a, 2.5, 10.5)).toBe(true);
    const before = server!.moveStats();
    for (let i = 1; i <= 30; i++) {
      a.at(2.5 + (6.48 * i) / 15, 10.5);
      await sleep(66);
    }
    expect((await a.quiet('teleport', 150)).length).toBe(0);
    expect(server!.moveStats()).toEqual(before);
  });

  it('checks the wall first and the speed second, then the entry rules; refused moves spend nothing', async () => {
    await boot();
    const ana = await join('Ana');
    const ben = await join('Ben');
    // Ana sits at her desk and locks it.
    ana.at(SEAT.x, SEAT.y);
    ana.send({ t: 'desk', op: 'claim', deskId: DESK });
    await ana.next('office', (m) => m.desks.some((d) => d.id === DESK));
    ana.send({ t: 'desk', op: 'lock' });
    await ben.next('office', (m) => m.desks.some((d) => d.id === DESK && d.locked));

    // Cy, placed in the east room, jumps across the map into a wall (counted as a wall) and onto the locked desk (counted as
    // too fast): sent back silently both times, no "locked" notice.
    const cy = await join('Cy');
    expect(await accepted(cy, EAST.x, EAST.y)).toBe(true);
    cy.at(5.5, 13.5);
    expect(await cy.next('teleport')).toMatchObject({ x: EAST.x, y: EAST.y, reason: 'layout' });
    cy.at(7.5, 12.5);
    expect(await cy.next('teleport')).toMatchObject({ x: EAST.x, y: EAST.y, reason: 'layout' });
    expect(server!.moveStats()).toEqual({ wall: 1, speed: 1 });
    expect(cy.all('correct')).toEqual([]);

    // Ben, placed in the aisle, is turned away by the entry rules 8 tiles away; that spends nothing, so another 8 tiles
    // straight after still pass (they could not if the first 8 had been spent: the allowance holds about 10).
    expect(await accepted(ben, AISLE.x, AISLE.y)).toBe(true);
    ben.at(7.5, 12.5);
    expect(await ben.next('correct')).toMatchObject({ reason: 'locked', x: AISLE.x, y: AISLE.y });
    expect(await accepted(ben, AISLE.x, AISLE.y + 8)).toBe(true);
  });
});

describe('placements', () => {
  it('takes a move onto the current spawn point as a placement (a newcomer in an office whose spawn moved far)', async () => {
    await boot();
    const ana = await join('Ana');
    const builtIn = { x: SPAWN.x, y: SPAWN.y }; // what the browser starts at before the published office loads
    const moved = cloneLayout(defaultLayout());
    moved.spawn = { x: 34, y: 22 }; // about 15 tiles from the built-in spawn
    const pub = await api(server!.port, ana, 'POST', '/api/publish', { baseRev: 1, layout: moved });
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
    expect(SPAWN).toEqual({ x: 34.5, y: 22.5 });

    const ben = await join('Ben');
    expect(await accepted(ben, builtIn.x, builtIn.y)).toBe(true); // the first move: placement
    expect(await accepted(ben, SPAWN.x, SPAWN.y)).toBe(true); // onto the spawn point: placement too
    ben.at(builtIn.x, builtIn.y); // a third far jump is a jump
    expect(await ben.next('teleport')).toMatchObject({ x: SPAWN.x, y: SPAWN.y, reason: 'layout' });
    expect(server!.moveStats().speed).toBe(1);
  });
});

describe('every move the server makes re-anchors the allowance', () => {
  it('walking to your desk', async () => {
    await boot();
    const ana = await join('Ana');
    expect(await accepted(ana, EAST.x, EAST.y)).toBe(true);
    ana.send({ t: 'desk', op: 'claim', deskId: DESK });
    await ana.next('office', (m) => m.desks.some((d) => d.id === DESK));
    ana.send({ t: 'walkToDesk' });
    const go = await ana.next('teleport');
    expect(go).toMatchObject({ x: SEAT.x, y: SEAT.y, reason: 'desk' });
    expect(await accepted(ana, go.x, go.y)).toBe(true); // 27 tiles, the browser follows the server
    expect(await accepted(ana, go.x + 0.2, go.y)).toBe(true);
    ana.at(EAST.x, EAST.y); // the way the desk walk came is not open for a jump back
    expect(await ana.next('teleport', (t) => t.reason === 'layout')).toMatchObject({ x: go.x + 0.2, y: go.y });
  });

  it('accepting a ring', async () => {
    await boot();
    const ana = await join('Ana');
    const ben = await join('Ben');
    expect(await accepted(ana, EAST.x, EAST.y)).toBe(true);
    expect(await accepted(ben, LOBBY.x, LOBBY.y)).toBe(true);
    ana.send({ t: 'ring', to: ben.id });
    await ben.next('notify', (m) => m.kind === 'ring');
    ben.send({ t: 'ringReply', from: ana.id, accept: true });
    const go = await ben.next('teleport', (t) => t.reason === 'ring');
    expect(Math.hypot(go.x - LOBBY.x, go.y - LOBBY.y)).toBeGreaterThan(12);
    expect(await accepted(ben, go.x, go.y)).toBe(true);
    expect(await accepted(ben, go.x, go.y + 0.2)).toBe(true);
  });

  it('being moved out of a new wall by a publish', async () => {
    await boot();
    const ana = await join('Ana');
    const ben = await join('Ben');
    expect(await accepted(ben, 21.5, 20.5)).toBe(true);
    await api(server!.port, ana, 'POST', '/api/publish', { baseRev: 1, layout: withWalls(defaultLayout(), [[21, 20]]) });
    const t = await ben.next('teleport', (m) => m.reason === 'layout');
    expect(server!.moveStats()).toEqual({ wall: 0, speed: 0 }); // the server's own move is not a refusal
    expect(await accepted(ben, t.x, t.y)).toBe(true);
    const step = isBlocking(Math.floor(t.x + 0.2), Math.floor(t.y)) ? -0.2 : 0.2;
    expect(await accepted(ben, t.x + step, t.y)).toBe(true);
  });

  it('being moved far by a publish (the nearest free floor is more than the allowance away)', async () => {
    await boot();
    const ana = await join('Ana');
    const ben = await join('Ben');
    const P = { x: 20.5, y: 13.5 }; // the desk aisle
    expect(await accepted(ben, P.x, P.y)).toBe(true);
    await sleep(1100); // a full allowance
    // Walls on every tile within 11 of P inside the outer border: the nearest free floor is 12 tiles away.
    const block: [number, number][] = [];
    for (let ty = 13 - 11; ty <= 13 + 11; ty++) for (let tx = 20 - 11; tx <= 20 + 11; tx++) block.push([tx, ty]);
    const walled = withWalls(defaultLayout(), block);
    // Only walls and floor: furniture may not stand in a wall, and the rooms cut off by the block would be unreachable.
    walled.objects = [];
    walled.rooms = [];
    walled.pods = [];
    walled.spawn = { x: 35, y: 13 }; // the default spawn is inside the block
    const pub = await api(server!.port, ana, 'POST', '/api/publish', { baseRev: 1, layout: walled });
    expect(pub.status).toBe(200);
    const t = await ben.next('teleport', (m) => m.reason === 'layout');
    expect(Math.hypot(t.x - P.x, t.y - P.y)).toBeGreaterThan(ALLOWANCE_CAP + 0.4);
    expect(server!.moveStats()).toEqual({ wall: 0, speed: 0 }); // the server's own move is not a refusal
    expect(await accepted(ben, t.x, t.y)).toBe(true);
    const step = isBlocking(Math.floor(t.x + 0.2), Math.floor(t.y)) ? -0.2 : 0.2;
    expect(await accepted(ben, t.x + step, t.y)).toBe(true);
    // The speed check is still on: a jump of more than 11 tiles to other free floor is refused.
    const far = { x: t.x < 20 ? 37.5 : 1.5, y: 13.5 };
    expect(isBlocking(Math.floor(far.x), Math.floor(far.y))).toBe(false);
    expect(Math.hypot(far.x - t.x, far.y - t.y)).toBeGreaterThan(11);
    ben.at(far.x, far.y);
    expect(await ben.next('teleport', (m) => m.reason === 'layout')).toMatchObject({ reason: 'layout' });
    expect(server!.moveStats().speed).toBe(1);
  });

  it('being moved out of an item that became solid', async () => {
    await boot({ itemSavesPerMinute: 100 });
    const ana = await join('Ana');
    const crate = itemDef('floor', { name: 'Crate', footprint: [1, 1], blocks: false });
    const id = (await api(server!.port, ana, 'POST', '/api/items', { def: crate })).body.item.id as string;
    const base = cloneLayout(defaultLayout());
    const [[x, y]] = openSpots(base, 1);
    base.objects.push({ id: 'crate-1', kind: `item:${id}`, x, y, rot: 0 });
    expect((await api(server!.port, ana, 'POST', '/api/publish', { baseRev: 1, layout: base })).status).toBe(200);
    expect(await accepted(ana, x + 0.5, y + 0.5)).toBe(true); // a placement, wherever the free spot is
    await api(server!.port, ana, 'POST', '/api/items', { id, def: { ...crate, blocks: true } });
    expect(isBlocking(x, y)).toBe(true);
    const t = await ana.next('teleport', (m) => m.reason === 'layout');
    expect(server!.moveStats()).toEqual({ wall: 0, speed: 0 });
    expect(await accepted(ana, t.x, t.y)).toBe(true);
  });

  it('a match: the round-start teleport, and the way back after leaving', async () => {
    const SPAWNS: Record<Team, { x: number; y: number }[]> = {
      blue: [{ x: 15.5, y: 19.5 }, { x: 15.5, y: 21.5 }],
      orange: [{ x: 22.5, y: 19.5 }, { x: 22.5, y: 21.5 }],
    };
    await boot({ arenaTimings: { buyMs: 300, playMs: 20_000, roundEndMs: 200 }, arenaSpawns: SPAWNS, adminToken: 'sesame' });
    const ana = await join('Ana');
    const ben = await join('Ben');
    expect(await accepted(ana, EAST.x, EAST.y)).toBe(true);
    expect(await accepted(ben, 2.5, 22.5)).toBe(true);
    ana.send({ t: 'arena', op: 'start' });
    await ana.next('arena');
    ben.send({ t: 'arena', op: 'join' });
    await sleep(100);
    ana.send({ t: 'arena', op: 'begin' });
    const start = await ben.next('teleport', (t) => t.reason === 'arena');
    ben.send({ t: 'arena', op: 'leave' });
    const back = await ben.next('teleport', (t) => t.reason === 'arena' && t !== start);
    expect(back).toMatchObject({ x: 2.5, y: 22.5 });
    expect(await accepted(ben, back.x + 0.2, back.y)).toBe(true);
    ben.at(EAST.x, EAST.y); // out of the match the speed check is back
    expect(await ben.next('teleport', (t) => t.reason === 'layout')).toMatchObject({ x: back.x + 0.2, y: back.y });
    expect(server!.moveStats()).toEqual({ wall: 0, speed: 1 });
  });
});
