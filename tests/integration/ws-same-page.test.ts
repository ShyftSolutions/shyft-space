import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { JamEngine } from '../../server/jam';
import { PointingStore } from '../../server/pointing-store';
import type { RunningServer, ServerOptions } from '../../server/app';
import { SPAWN, areaById, compileDefault, setWorld } from '../../shared/map';
import { TIMINGS } from '../../shared/pointing';
import type { ClientMsg, OfficeSnapshot, ServerMsg } from '../../shared/protocol';
import { connectClient, errorsOf, handled, newMemberId, startTestServer, type TestClient } from './helpers';
import { KITCHEN, TITLES, link, live, vid } from './jam-helpers';
import { board } from './pointing-helpers';

// After a network change the same page opens a new connection while the server still holds its old one, which says nothing
// for up to ten seconds. The page is known by a key it made when it loaded: its new connection takes the old one's place, so
// the person is in the office once. Nobody else gets that place: not a second tab, not another member, not a late join.

const DESK = 'desk-5-13';
const SEAT = { x: 6.5, y: 12.5 };
const BEHIND = { x: 6.5, y: 11.5 };
const ROOM = { x: 30.5, y: 3.5 };
const ROOM_SEAT = { x: 31.5, y: 3.5 };
const LOBBY = { x: 20.5, y: 19.5 };
const BESIDE = { x: 21.5, y: 19.5 };
const FAR = { x: 37.5, y: 24.5 };

type Join = Partial<Extract<ClientMsg, { t: 'join' }>>;

let server: RunningServer;
let clients: TestClient[] = [];

async function boot(opts: Partial<ServerOptions> = {}) {
  server = await startTestServer({ tickMs: 10, knockCooldownMs: 0, ...opts });
}
async function join(name: string, at: { x: number; y: number } | null, extra: Join = {}) {
  const c = await connectClient(server.port, name, extra, { arrive: false });
  clients.push(c);
  if (at) {
    c.at(at.x, at.y);
    await handled(c);
  }
  return c;
}
/** A page of Ada's: `open` is its next connection, as the page makes it. The old one is left as it is, saying nothing. */
function pageOf(memberId: string) {
  const page = newMemberId();
  let pageTry = 0;
  return { memberId, page, open: (at: { x: number; y: number } | null = null) => join('Ada', at, { memberId, page, pageTry: ++pageTry }) };
}
/** Joins and leaves `c` was told about from message `from` on. */
const comings = (c: TestClient, from: number) =>
  c.log().slice(from).flatMap((m): { join?: string; leave?: string }[] => (m.t === 'join' ? [{ join: m.player.id }] : m.t === 'leave' ? [{ leave: m.id }] : []));
const heard = (c: TestClient) => c.all('chat').map((m) => m.text);
const peers = (c: TestClient, from = 0) => c.log().slice(from).flatMap((m) => (m.t === 'links' ? m.links.map((l) => l.peer) : []));
const deskIn = (m: OfficeSnapshot | undefined) => m?.desks.find((d) => d.id === DESK);
async function lockDesk(c: TestClient) {
  c.send({ t: 'desk', op: 'claim', deskId: DESK });
  c.send({ t: 'desk', op: 'lock' });
  await c.next('office', (m) => !!deskIn(m)?.locked);
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  clients.forEach((c) => c.cut());
  clients = [];
  await server.close();
  setWorld(compileDefault());
});

describe('a page that comes back while its old connection is still open', () => {
  it('is in the office once: one join, then one leave, no call with itself, and the old connection is closed', async () => {
    await boot();
    const memberId = newMemberId();
    const ada = pageOf(memberId);
    const bea = await join('Bea', BESIDE);
    const old = await ada.open(LOBBY);
    await bea.untilLinks((l) => l.some((x) => x.peer === old.id));

    const from = bea.log().length;
    const back = await ada.open();
    expect(back.players.map((p) => p.name)).toEqual(['Bea']);
    await old.closed;
    await handled(bea);
    expect(comings(bea, from)).toEqual([{ join: back.id }, { leave: old.id }]);
    const joined = bea.all('join').at(-1)!.player;
    expect(joined).toMatchObject({ memberId, ...LOBBY, mic: false, cam: false });
    expect(bea.log().slice(from).filter((m) => m.t === 'office')).toHaveLength(1);

    // No call until the new connection says where it is, then one with exactly two people.
    await bea.untilLinks((l) => l.length === 0);
    expect(peers(back)).toEqual([]);
    back.at(LOBBY.x, LOBBY.y);
    await back.untilLinks((l) => l.length === 1);
    await bea.untilLinks((l) => l.length === 1);
    expect(bea.all('links').at(-1)!.conversation!.members.slice().sort()).toEqual([bea.id, back.id].sort());
    expect(new Set(peers(back))).toEqual(new Set([bea.id]));

    const cy = await join('Cy', FAR);
    expect(cy.players.filter((p) => p.memberId === memberId).map((p) => p.id)).toEqual([back.id]);
  });

  it('is not turned away from a full room by its own old connection', async () => {
    await boot();
    areaById('meet-b')!.capacity = 2;
    const ada = pageOf(newMemberId());
    const bea = await join('Bea', ROOM_SEAT);
    await ada.open(ROOM);
    const from = bea.log().length;
    const back = await ada.open(ROOM);
    await handled(bea);
    expect(back.all('correct')).toEqual([]);
    const counts = bea.log().slice(from).flatMap((m) => (m.t === 'office' ? [m.areas.find((a) => a.id === 'meet-b')!.occupants] : []));
    expect(new Set(counts)).toEqual(new Set([2]));
    // Still limited for everyone else.
    const cy = await join('Cy', ROOM);
    expect(cy.all('correct')).toMatchObject([{ reason: 'full' }]);
  });

  it('keeps the desk locked and the guest invited, also while a second tab elsewhere reports its place first', async () => {
    await boot();
    const memberId = newMemberId();
    const ada = pageOf(memberId);
    const beaId = newMemberId();
    const bea = await join('Bea', LOBBY, { memberId: beaId });
    const cy = await join('Cy', FAR);
    const old = await ada.open(SEAT);
    await lockDesk(old);
    old.send({ t: 'deskInvite', memberId: beaId });
    await handled(old);
    bea.at(BEHIND.x, BEHIND.y);
    await bea.untilLinks((l) => l.some((x) => x.peer === old.id));
    const other = await join('Ada', LOBBY, { memberId });
    await handled(cy);
    const from = cy.log().length;

    const back = await ada.open();
    expect(deskIn(back.all('welcome')[0].office)?.locked).toBe(true);
    other.at(BESIDE.x, BESIDE.y);
    await handled(other);
    back.at(SEAT.x, SEAT.y);
    await back.untilLinks((l) => l.some((x) => x.peer === bea.id && x.context === `desk:${DESK}`));

    // The invitation holds: Bea can step out and in again. Cy still cannot come in.
    bea.at(LOBBY.x, LOBBY.y);
    bea.at(BEHIND.x, BEHIND.y);
    await handled(bea);
    expect(bea.all('correct')).toEqual([]);
    cy.at(BEHIND.x, BEHIND.y);
    await handled(cy);
    expect(cy.all('correct')).toMatchObject([{ reason: 'locked' }]);
    const offices = cy.log().slice(from).filter((m) => m.t === 'office');
    expect(offices.length).toBeGreaterThan(0);
    for (const m of offices) expect(deskIn(m)?.locked).toBe(true);
  });

  it('keeps a let-in, and gets the answer to a knock its old connection sent', async () => {
    await boot();
    const olgaId = newMemberId();
    Object.assign(areaById('meet-b')!, { restricted: true, allowed: [olgaId] });
    const memberId = newMemberId();
    const ada = pageOf(memberId);
    const olga = await join('Olga', ROOM, { memberId: olgaId });
    const old = await ada.open(LOBBY);
    old.send({ t: 'knock', areaId: 'meet-b' });
    await olga.next('notify', (m) => m.kind === 'knock');

    const second = await ada.open(LOBBY);
    olga.send({ t: 'admit', areaId: 'meet-b', memberId, allow: true });
    expect(await second.next('notify', (m) => m.kind === 'knockResult')).toMatchObject({ ok: true, areaId: 'meet-b' });

    const third = await ada.open(LOBBY);
    third.at(ROOM_SEAT.x, ROOM_SEAT.y);
    await handled(third);
    expect(third.all('correct')).toEqual([]);
    await third.untilLinks((l) => l.some((x) => x.peer === olga.id));
  });

  it('keeps the status the person chose, and is told it', async () => {
    await boot();
    const ada = pageOf(newMemberId());
    const bea = await join('Bea', FAR);
    const old = await ada.open(LOBBY);
    old.send({ t: 'status', kind: 'dnd', text: 'writing' });
    await handled(old);
    const back = await ada.open();
    expect(await back.next('presence', (m) => m.id === back.id)).toMatchObject({ status: { kind: 'dnd', text: 'writing' } });
    await handled(bea);
    expect(bea.all('join').at(-1)!.player.status).toMatchObject({ kind: 'dnd', text: 'writing' });
  });

  it('may have walked meanwhile: its first place is taken as it is, the next ones are measured from there', async () => {
    await boot({ moveSpeedCheck: true });
    const ada = pageOf(newMemberId());
    await ada.open(LOBBY);
    const back = await ada.open(FAR);
    expect(back.all('teleport')).toEqual([]);
    back.at(LOBBY.x, LOBBY.y);
    await handled(back);
    expect(back.all('teleport')).toMatchObject([{ reason: 'layout', ...FAR }]);
  });

  it('keeps the songs of a Jam Room where it is the only listener', async () => {
    await boot({ jamTimings: { tickMs: 15, gapMs: 40 }, jamLookup: TITLES, jamNow: () => 1_000_000 });
    const ada = pageOf(newMemberId());
    const old = await ada.open(KITCHEN);
    for (const n of [1, 2]) {
      old.send({ t: 'jam', op: 'add', url: link(n) });
      await old.next('jam', (m) => m.room !== null && (m.track?.ref === vid(n) || m.queue.some((q) => q.ref === vid(n))));
    }
    const back = await ada.open();
    await handled(back);
    expect(live(back)).toMatchObject({ room: 'kitchen', listeners: ['Ada'], queue: [{ ref: vid(1) }, { ref: vid(2) }] });
  });

  it('does not start the empty-room clock of a Pointing Room where it is alone', async () => {
    const emptySince: (number | undefined)[] = [];
    const save = PointingStore.prototype.save;
    vi.spyOn(PointingStore.prototype, 'save').mockImplementation(function (this: PointingStore, s) {
      emptySince.push(s.emptySince);
      return save.call(this, s);
    });
    let now = 1_800_000_000_000;
    await boot({ pointingTimings: { tickMs: 10 }, pointingNow: () => now });
    const ada = pageOf(newMemberId());
    const old = await ada.open(ROOM);
    old.send({ t: 'pointing', op: 'new' });
    await expect.poll(() => board(old)?.me).toBe('p1');
    const id = board(old)!.view.head.id;

    const back = await ada.open();
    await handled(back);
    now += TIMINGS.IDLE_END_MS + 1000;
    back.send({ t: 'pointing', op: 'addTask', key: 'K-1', title: 'still here' } as ClientMsg);
    await expect.poll(() => board(back)?.view.tasks.map((t) => t.title)).toEqual(['still here']);
    expect(board(back)).toMatchObject({ me: 'p1', view: { head: { id } } });
    expect(emptySince.length).toBeGreaterThan(0);
    expect(emptySince.filter((t) => t !== undefined)).toEqual([]);
  });

  /** Ada at her locked desk and Bea, both in one match that waits in the lobby. */
  async function lobbyAtLockedDesk() {
    await boot();
    const ada = pageOf(newMemberId());
    const bea = await join('Bea', LOBBY);
    const old = await ada.open(SEAT);
    await lockDesk(old);
    bea.send({ t: 'arena', op: 'start' });
    await handled(bea);
    old.send({ t: 'arena', op: 'join' });
    await old.next('arena', (m) => !!m.match && old.id in m.match.teams);
    return { ada, bea, old };
  }

  it('in the lobby of a match: it keeps its place, the lock and the invitations at its desk; the match goes on without it', async () => {
    const { ada, bea, old } = await lobbyAtLockedDesk();
    const cyId = newMemberId();
    const cy = await join('Cy', FAR, { memberId: cyId });
    old.send({ t: 'deskInvite', memberId: cyId });
    await handled(old);

    const back = await ada.open();
    await old.closed;
    await handled(bea);
    await handled(back);
    expect(bea.all('join').at(-1)!.player).toMatchObject({ id: back.id, ...SEAT });
    back.at(SEAT.x, SEAT.y);
    await handled(back);
    await handled(bea);
    for (const c of [bea, back]) {
      expect(Object.keys(c.all('arena').at(-1)!.match!.teams)).toEqual([bea.id]);
      expect(deskIn(c.all('office').at(-1)!)?.locked).toBe(true);
    }
    cy.at(BEHIND.x, BEHIND.y);
    await handled(cy);
    expect(cy.all('correct')).toEqual([]);
  });

  it('in the lobby of a match: it is still let in to the room it stands in', async () => {
    await boot();
    const olgaId = newMemberId();
    Object.assign(areaById('meet-b')!, { restricted: true, allowed: [olgaId] });
    const memberId = newMemberId();
    const ada = pageOf(memberId);
    const olga = await join('Olga', ROOM, { memberId: olgaId });
    const old = await ada.open(LOBBY);
    old.send({ t: 'knock', areaId: 'meet-b' });
    await olga.next('notify', (m) => m.kind === 'knock');
    olga.send({ t: 'admit', areaId: 'meet-b', memberId, allow: true });
    await old.next('notify', (m) => m.kind === 'knockResult');
    old.at(ROOM_SEAT.x, ROOM_SEAT.y);
    old.send({ t: 'arena', op: 'start' });
    await old.next('arena', (m) => m.match?.phase === 'lobby');

    const back = await ada.open();
    back.at(ROOM_SEAT.x, ROOM_SEAT.y);
    await handled(back);
    expect(back.all('correct')).toEqual([]);
    await back.untilLinks((l) => l.some((x) => x.peer === olga.id));
  });

  it('in a match that has begun: the match goes on without it, it starts at the spawn point, and a lock at the desk it left ends', async () => {
    const { ada, bea, old } = await lobbyAtLockedDesk();
    const cy = await join('Cy', FAR);
    cy.send({ t: 'arena', op: 'join' });
    await cy.next('arena', (m) => !!m.match && cy.id in m.match.teams);
    bea.send({ t: 'arena', op: 'begin' });
    await old.next('arena', (m) => !!m.match && m.match.phase !== 'lobby');

    const back = await ada.open();
    await old.closed;
    await handled(bea);
    await handled(back);
    expect(bea.all('join').at(-1)!.player).toMatchObject({ id: back.id, ...SPAWN });
    for (const c of [bea, back]) {
      expect(Object.keys(c.all('arena').at(-1)!.match!.teams).sort()).toEqual([bea.id, cy.id].sort());
      expect(deskIn(c.all('office').at(-1)!)?.locked).toBe(false);
    }
  });

  it('is let in, and the old connection goes, even when a step of taking over fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await boot();
    const ada = pageOf(newMemberId());
    const bea = await join('Bea', FAR);
    const old = await ada.open(LOBBY);
    const from = bea.log().length;
    vi.spyOn(JamEngine.prototype, 'roomOf').mockImplementationOnce(() => {
      throw new Error('broken on purpose');
    });
    const back = await ada.open();
    await old.closed;
    await handled(bea);
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual(['message join failed:']);
    expect(comings(bea, from)).toEqual([{ join: back.id }, { leave: old.id }]);
    const after = bea.log().slice(from);
    const gone = after.findIndex((m) => m.t === 'leave');
    expect(after.slice(gone).map((m) => m.t), 'the others get the office once the old connection is gone').toContain('office');
  });
});

describe('who does not get the place', () => {
  const page = newMemberId();
  const strangers: [string, (memberId: string) => Join][] = [
    ['a second tab, which has its own key', (memberId) => ({ memberId, page: newMemberId(), pageTry: 2 })],
    ['a page without a key', (memberId) => ({ memberId })],
    ['a key that is not one', (memberId) => ({ memberId, page: 'junk', pageTry: 2 })],
    ['another member with the same key', () => ({ memberId: newMemberId(), page, pageTry: 2 })],
    ['a guest with the same key', () => ({ page, pageTry: 2 })],
    ...[undefined, 0, -1, 1.5, '2', 2 ** 53].map((t): [string, (memberId: string) => Join] => [
      `the right key with ${JSON.stringify(t)} as its count`, (memberId) => ({ memberId, page, pageTry: t as number }),
    ]),
  ];
  const places = [['a private room', ROOM], ['a locked desk', SEAT]] as const;

  it.each(places.flatMap(([where, at]) => strangers.map(([who, extra]) => ({ where, at, who, extra }))))(
    '$who, Ada at $where: starts at the spawn point, reads nothing from there, and nobody is retired',
    async ({ at, extra }) => {
      await boot();
      const memberId = newMemberId();
      const bea = await join('Bea', FAR);
      const ada = await join('Ada', at, { memberId, page, pageTry: 1 });
      if (at === SEAT) await lockDesk(ada);
      await handled(bea);
      const from = bea.log().length;

      const stranger = await join('Stranger', null, extra(memberId));
      await handled(bea);
      expect(comings(bea, from)).toEqual([{ join: stranger.id }]);
      expect(bea.all('join').at(-1)!.player).toMatchObject(SPAWN);
      expect(stranger.players.find((p) => p.id === ada.id)).toMatchObject(at);

      ada.send({ t: 'chat', text: 'secret' });
      await handled(ada);
      await handled(stranger);
      expect(heard(ada)).toEqual(['secret']);
      expect(heard(stranger)).toEqual([]);
    },
  );

  /** Joins on a bare socket that may never be welcomed; resolves with all it was sent, once it is closed. */
  async function refusedJoin(extra: Join): Promise<ServerMsg[]> {
    const ws = new WebSocket(`ws://localhost:${server.port}/ws`);
    const got: ServerMsg[] = [];
    ws.on('message', (raw) => got.push(JSON.parse(String(raw))));
    await new Promise((resolve, reject) => ws.once('open', resolve).once('error', reject));
    const closed = new Promise((resolve) => ws.once('close', resolve));
    ws.send(JSON.stringify({ t: 'join', name: 'Ada', look: {}, ...extra }));
    ws.send(JSON.stringify({ t: 'state', ...SEAT, a: 0, mode: '2d', moving: false }));
    ws.send(JSON.stringify({ t: 'chat', text: 'late' }));
    const timeout = new Promise((resolve) => setTimeout(resolve, 1000));
    await Promise.race([closed, timeout]);
    expect(ws.readyState, 'the late connection is closed').toBe(WebSocket.CLOSED);
    return got;
  }

  it.each([['older', 2], ['equal', 3]])('a join of the same page that arrives late (%s count) is closed, and the newer connection stays', async (_what, pageTry) => {
    await boot();
    const memberId = newMemberId();
    const bea = await join('Bea', FAR);
    const ada = await join('Ada', SEAT, { memberId, page, pageTry: 3 });
    await lockDesk(ada);
    await handled(bea);
    const from = bea.log().length;

    expect(await refusedJoin({ memberId, page, pageTry })).toEqual([]);
    ada.send({ t: 'chat', text: 'still here' });
    await handled(ada);
    await handled(bea);
    expect(heard(ada)).toEqual(['still here']);
    expect(errorsOf(ada)).toEqual([]);
    expect(bea.log().slice(from).filter((m) => m.t !== 'notify')).toEqual([]);
    const cy = await join('Cy', FAR);
    expect(deskIn(cy.all('welcome')[0].office)?.locked).toBe(true);
    expect(cy.players.filter((p) => p.memberId === memberId).map((p) => p.id)).toEqual([ada.id]);
  });
});
