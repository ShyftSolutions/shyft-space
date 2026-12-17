// A page that comes back while the server still holds its old connection, with sign-in on. The person is the account that
// signed in: the page key finds the old connection of the same account only, and the member id in the message decides
// nothing. So the owner comes back to their place quickly, and another account with the same key never gets it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { SPAWN, areaById, compileDefault, setWorld } from '../../shared/map';
import type { ClientMsg, OfficeSnapshot, ServerMsg } from '../../shared/protocol';
import { DEFAULT_USERS } from '../../tools/fake-oidc';
import { errorsOf, handled, newMemberId, type TestClient } from './helpers';
import { ALEX, SAM, connectSignedIn, signInAs, startSignedInOffice, type SignedInOffice } from './sign-in-helpers';

const DESK = 'desk-5-13';
const SEAT = { x: 6.5, y: 12.5 };
const ROOM = { x: 30.5, y: 3.5 };
const ROOM_SEAT = { x: 31.5, y: 3.5 };
const LOBBY = { x: 20.5, y: 19.5 };
const FAR = { x: 37.5, y: 24.5 };
const BO = DEFAULT_USERS.noname.sub;

type Place = { x: number; y: number };
type Join = Partial<Extract<ClientMsg, { t: 'join' }>>;

/** The key of the one page these tests are about, and the member id its browser made before anyone signed in. */
const page = newMemberId();
const browserId = newMemberId();

const places = [{ where: 'in a private room', at: ROOM }, { where: 'at a locked desk', at: SEAT }];

let office: SignedInOffice;
let clients: TestClient[] = [];

async function join(cookie: string, name: string, at: Place | null, extra: Join = {}) {
  const c = await connectSignedIn(office.port, cookie, name, extra);
  clients.push(c);
  if (at) {
    c.at(at.x, at.y);
    await handled(c);
  }
  return c;
}
const signOut = async (cookie: string) => {
  const origin = `http://localhost:${office.port}`;
  const res = await fetch(`${origin}/auth/sign-out`, { method: 'POST', headers: { cookie, origin }, redirect: 'manual' });
  expect(res.status).toBe(303);
};
/** Joins and leaves `c` was told about from message `from` on. */
const comings = (c: TestClient, from: number) =>
  c.log().slice(from).flatMap((m): { join?: string; leave?: string }[] => (m.t === 'join' ? [{ join: m.player.id }] : m.t === 'leave' ? [{ leave: m.id }] : []));
const heard = (c: TestClient) => c.all('chat').map((m) => m.text);
const deskIn = (m: OfficeSnapshot | undefined) => m?.desks.find((d) => d.id === DESK);
async function lockDesk(c: TestClient) {
  c.send({ t: 'desk', op: 'claim', deskId: DESK });
  c.send({ t: 'desk', op: 'lock' });
  await c.next('office', (m) => !!deskIn(m)?.locked);
}

/** Bo looks on from far away. Alex's page is in the office at `at`, at the desk with the lock on. */
async function alexAt(at: Place, pageTry = 1) {
  const bo = await join(await signInAs(office.port, 'noname'), 'Bo', FAR);
  const cookie = await signInAs(office.port, 'alex');
  const alex = await join(cookie, 'Alex', at, { memberId: browserId, page, pageTry });
  if (at === SEAT) await lockDesk(alex);
  await handled(bo);
  return { bo, alex, cookie, from: bo.log().length };
}

/** `c` is the only connection of Alex, stands at `at`, and the desk there is still locked, for Bo and for a newcomer. */
async function expectAlexOnce(bo: TestClient, c: TestClient, at: Place) {
  const late = await join(await signInAs(office.port, 'sam'), 'Late', null);
  const alexes = late.players.filter((p) => p.memberId === ALEX);
  expect(alexes.map((p) => p.id)).toEqual([c.id]);
  expect(alexes[0]).toMatchObject(at);
  if (at !== SEAT) return;
  await handled(bo);
  for (const m of [late.all('welcome')[0].office, bo.all('office').at(-1)!]) {
    expect(deskIn(m)).toMatchObject({ locked: true, owner: { memberId: ALEX } });
  }
}

/** The page comes back with `cookie` and goes on at `at`: one join, one leave, and the old connection is closed. */
async function expectQuickReturn({ bo, alex, from }: Awaited<ReturnType<typeof alexAt>>, at: Place, cookie: string, memberId?: string) {
  const back = await join(cookie, 'Alex', null, { memberId, page, pageTry: 2 });
  await alex.closed;
  await handled(bo);
  expect(comings(bo, from)).toEqual([{ join: back.id }, { leave: alex.id }]);
  expect(bo.all('join').at(-1)!.player).toMatchObject({ memberId: ALEX, ...at });
  expect(back.players.map((p) => p.memberId)).toEqual([BO]);
  // The lock never opened on the way.
  if (at === SEAT) for (const m of bo.log().slice(from)) if (m.t === 'office') expect(deskIn(m)?.locked).toBe(true);
  await expectAlexOnce(bo, back, at);
  return back;
}

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  office = await startSignedInOffice({ server: { tickMs: 10, knockCooldownMs: 0 } });
});
afterEach(async () => {
  vi.restoreAllMocks();
  clients.forEach((c) => c.cut());
  clients = [];
  await office.close();
  setWorld(compileDefault());
});

describe('the page of a signed-in person comes back while its old connection is still open', () => {
  const ids = [
    { sends: 'the same member id as before', memberId: browserId },
    { sends: 'another member id than before', memberId: newMemberId() },
    { sends: 'no member id', memberId: undefined },
    { sends: "Sam's member id", memberId: SAM },
  ];
  it.each(places.flatMap((p) => ids.map((i) => ({ ...p, ...i }))))('$where, sending $sends: it is Alex, once, at the old place', async ({ at, memberId }) => {
    const before = await alexAt(at);
    await expectQuickReturn(before, at, before.cookie, memberId);
  });

  it.each(places)('$where, after signing in again: the same quick return, and signing out of the new sign-in closes it', async ({ at }) => {
    const before = await alexAt(at);
    const fresh = await signInAs(office.port, 'alex');
    expect(fresh).not.toBe(before.cookie);
    const back = await expectQuickReturn(before, at, fresh, browserId);
    await signOut(fresh);
    expect(await back.closed).toBe(4401);
  });
});

describe('another account with the same page key', () => {
  const counts = [{ count: 'a higher', pageTry: 4 }, { count: 'an equal', pageTry: 3 }, { count: 'a lower', pageTry: 2 }];
  const ids = [{ whose: "Alex's", memberId: ALEX }, { whose: "Sam's", memberId: SAM }, { whose: 'no', memberId: undefined }];
  const cases = places.flatMap((p) => counts.flatMap((c) => ids.map((i) => ({ ...p, ...c, ...i }))));

  it.each(cases)('Alex $where, Sam sends $count count and $whose member id: he enters as Sam at the spawn point, and Alex stays', async ({ at, pageTry, memberId }) => {
    const { bo, alex, from } = await alexAt(at, 3);
    const sam = await join(await signInAs(office.port, 'sam'), 'Sam', null, { memberId, page, pageTry });
    await handled(bo);
    expect(comings(bo, from)).toEqual([{ join: sam.id }]);
    expect(bo.all('join').at(-1)!.player).toMatchObject({ memberId: SAM, ...SPAWN });
    expect(sam.players.find((p) => p.id === alex.id)).toMatchObject({ memberId: ALEX, ...at });

    alex.send({ t: 'chat', text: 'secret' });
    await handled(alex);
    await handled(sam);
    expect(heard(alex)).toEqual(['secret']);
    expect(heard(sam)).toEqual([]);
    await expectAlexOnce(bo, alex, at);
  });
});

describe('Alex signs out and Sam signs in on the same page', () => {
  /** Alex signs out, which closes the connection; then Sam signs in and the page goes on counting. */
  async function samTakesOver(bo: TestClient, alex: TestClient, cookie: string) {
    await signOut(cookie);
    expect(await alex.closed).toBe(4401);
    await bo.next('leave', (m) => m.id === alex.id);
    const sam = await join(await signInAs(office.port, 'sam'), 'Sam', null, { memberId: browserId, page, pageTry: 2 });
    await handled(bo);
    expect(bo.all('join').at(-1)!.player).toMatchObject({ id: sam.id, memberId: SAM, ...SPAWN });
    return sam;
  }

  it("starts at the spawn point; the desk stays Alex's, its lock is gone and Sam cannot lock it", async () => {
    const { bo, alex, cookie } = await alexAt(SEAT);
    const sam = await samTakesOver(bo, alex, cookie);
    expect(deskIn(sam.all('welcome')[0].office)).toMatchObject({ locked: false, owner: { memberId: ALEX, online: false } });
    sam.at(SEAT.x, SEAT.y);
    sam.send({ t: 'desk', op: 'lock' });
    await handled(sam);
    const late = await join(await signInAs(office.port, 'noname'), 'Late', null);
    expect(deskIn(late.all('welcome')[0].office)).toMatchObject({ locked: false, owner: { memberId: ALEX } });
  });

  it('does not get the let-in Alex was given', async () => {
    Object.assign(areaById('meet-b')!, { restricted: true, allowed: [BO] });
    const { bo, alex, cookie } = await alexAt(LOBBY);
    bo.at(ROOM.x, ROOM.y);
    await handled(bo);
    alex.send({ t: 'knock', areaId: 'meet-b' });
    await bo.next('notify', (m) => m.kind === 'knock');
    bo.send({ t: 'admit', areaId: 'meet-b', memberId: ALEX, allow: true });
    await alex.next('notify', (m) => m.kind === 'knockResult');
    alex.at(ROOM_SEAT.x, ROOM_SEAT.y);
    await handled(alex);
    expect(alex.all('correct')).toEqual([]);

    const sam = await samTakesOver(bo, alex, cookie);
    sam.at(ROOM_SEAT.x, ROOM_SEAT.y);
    await handled(sam);
    expect(sam.all('correct')).toMatchObject([{ reason: 'restricted', areaId: 'meet-b' }]);
  });
});

describe("Alex's page comes back after Sam signed in on the same browser", () => {
  it("enters as Sam without Alex's place, and never saves Alex's look as Sam's character, also when it comes back again", async () => {
    const { alex } = await alexAt(ROOM);
    const cookie = await signInAs(office.port, 'sam');
    const savedAs = async () => {
      const res = await fetch(`http://localhost:${office.port}/api/character`, { headers: { cookie } });
      return ((await res.json()) as { avatar: unknown }).avatar;
    };
    const look = { shirt: '#112233', hair: '#111111', skin: '#8d5524' };
    const stale: Join = { memberId: ALEX, look, avatar: { kind: 'built-in', look }, page };
    const first = await join(cookie, 'Alex', null, { ...stale, pageTry: 2 });
    expect(first.players.find((p) => p.id === alex.id)).toMatchObject({ memberId: ALEX, ...ROOM });
    expect(await savedAs()).toBeNull();

    const second = await join(cookie, 'Alex', null, { ...stale, pageTry: 3 });
    await first.closed;
    expect(second.players.map((p) => p.id)).toContain(alex.id);
    expect(await savedAs()).toBeNull();

    // Sam's own page saves as before, also when it comes back.
    const own: Join = { ...stale, memberId: SAM, page: newMemberId() };
    await join(cookie, 'Sam', null, { ...own, pageTry: 1 });
    const hair = { ...look, hair: '#222222' };
    await join(cookie, 'Sam', null, { ...own, look: hair, avatar: { kind: 'built-in', look: hair }, pageTry: 2 });
    expect(await savedAs()).toEqual({ kind: 'built-in', look: hair });
  });
});

describe('a join of the same page that arrives late', () => {
  /** Joins on a bare socket that may never be welcomed; resolves with all it was sent, once it is closed. */
  async function refusedJoin(cookie: string, extra: Join): Promise<ServerMsg[]> {
    const ws = new WebSocket(`ws://localhost:${office.port}/ws`, { headers: { cookie } });
    const got: ServerMsg[] = [];
    ws.on('message', (raw) => got.push(JSON.parse(String(raw))));
    await new Promise((resolve, reject) => ws.once('open', resolve).once('error', reject));
    const closed = new Promise((resolve) => ws.once('close', resolve));
    ws.send(JSON.stringify({ t: 'join', name: 'Alex', look: {}, ...extra }));
    await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 1000))]);
    const state = ws.readyState;
    ws.terminate();
    expect(state, 'the late connection is closed').toBe(WebSocket.CLOSED);
    return got;
  }

  it.each(places.flatMap((p) => [{ ...p, count: 'older', pageTry: 2 }, { ...p, count: 'equal', pageTry: 3 }]))(
    'Alex $where, $count count: it is closed without a welcome, and the newer connection stays',
    async ({ at, pageTry }) => {
      const { bo, alex, cookie, from } = await alexAt(at, 3);
      expect(await refusedJoin(cookie, { memberId: browserId, page, pageTry })).toEqual([]);
      alex.send({ t: 'chat', text: 'still here' });
      await handled(alex);
      await handled(bo);
      expect(heard(alex)).toEqual(['still here']);
      expect(errorsOf(alex)).toEqual([]);
      expect(comings(bo, from)).toEqual([]);
      await expectAlexOnce(bo, alex, at);
    },
  );
});
