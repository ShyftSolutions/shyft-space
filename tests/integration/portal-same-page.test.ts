// A page that comes back while the office still holds its old connection, behind a company portal. The person, their name
// and the admin role come from the token of the new connection. So the owner comes back to their place quickly, another
// person with the same page key never gets it, and a role that was taken away does not live on.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compileDefault, setWorld, SPAWN } from '../../shared/map';
import type { ClientMsg, OfficeSnapshot } from '../../shared/protocol';
import { PORTAL_USERS } from '../../tools/fake-portal';
import { handled, newMemberId, type TestClient } from './helpers';
import { joinDirect, joinThrough, startPortalOffice, type PortalOffice } from './portal-helpers';
import { ALEX, SAM } from './sign-in-helpers';

const DESK = 'desk-5-13';
const SEAT = { x: 6.5, y: 12.5 };
const ROOM = { x: 30.5, y: 3.5 };
const FAR = { x: 37.5, y: 24.5 };
const BO = { userId: newMemberId(), name: 'Bo Berg', email: 'bo.berg@example.com', groups: [], role: 'member' };
const ADMIN = 'office-admin';

type Place = { x: number; y: number };
type Join = Partial<Extract<ClientMsg, { t: 'join' }>>;

/** The key of the one page these tests are about. */
const page = newMemberId();

let office: PortalOffice;
let clients: TestClient[] = [];

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  office = await startPortalOffice({ adminRole: ADMIN, portal: { users: { ...PORTAL_USERS, bo: BO } }, server: { tickMs: 10 } });
});
afterEach(async () => {
  vi.restoreAllMocks();
  clients.forEach((c) => c.cut());
  clients = [];
  await office.close();
  setWorld(compileDefault());
});

const keep = async (c: Promise<TestClient>) => {
  clients.push(await c);
  return clients.at(-1)!;
};
/** Straight at the office, each time with a fresh token. */
const direct = (user: string, extra: Join = {}, claims: Record<string, unknown> = {}) =>
  keep(joinDirect(office, office.portal.mint(user, undefined, claims), 'typed', extra));
async function stand(c: TestClient, at: Place) {
  c.at(at.x, at.y);
  await handled(c);
}
/** Joins and leaves `c` was told about from message `from` on. */
const comings = (c: TestClient, from: number) =>
  c.log().slice(from).flatMap((m): { join?: string; leave?: string }[] => (m.t === 'join' ? [{ join: m.player.id }] : m.t === 'leave' ? [{ leave: m.id }] : []));
const heard = (c: TestClient) => c.all('chat').map((m) => m.text);
const deskIn = (m: OfficeSnapshot | undefined) => m?.desks.find((d) => d.id === DESK);

/** Bo looks on from far away while Alex's page stands at `at`, at the desk with the lock on. */
async function lookedOnBy(alex: TestClient, at: Place) {
  const bo = await direct('bo');
  await stand(bo, FAR);
  await stand(alex, at);
  if (at === SEAT) {
    alex.send({ t: 'desk', op: 'claim', deskId: DESK });
    alex.send({ t: 'desk', op: 'lock' });
    await alex.next('office', (m) => !!deskIn(m)?.locked);
  }
  await handled(bo);
  return { bo, from: bo.log().length };
}

describe('the same person comes back while their old connection is still open', () => {
  it.each([
    { how: 'through the portal', where: 'in a private room', at: ROOM },
    { how: 'through the portal', where: 'at a locked desk', at: SEAT },
    { how: 'with a fresh token', where: 'at a locked desk', at: SEAT },
  ])("$how, $where: once in the office, at the old place, under the account's name", async ({ how, at }) => {
    const cookie = office.portal.login('alex');
    const open = (name: string, extra: Join) =>
      how === 'through the portal' ? keep(joinThrough(office, cookie, name, extra)) : keep(joinDirect(office, office.portal.mint('alex'), name, extra));
    const old = await open('Alex', { memberId: newMemberId(), page, pageTry: 1 });
    const { bo, from } = await lookedOnBy(old, at);

    const back = await open('Sam Chen', { memberId: SAM, page, pageTry: 2 });
    await old.closed;
    await handled(bo);
    expect(comings(bo, from)).toEqual([{ join: back.id }, { leave: old.id }]);
    expect(bo.all('join').at(-1)!.player).toMatchObject({ memberId: ALEX, name: 'Alex Rivera', ...at });
    const late = await direct('sam');
    expect(late.players.filter((p) => p.memberId === ALEX).map((p) => p.id)).toEqual([back.id]);
    if (at !== SEAT) return;
    const offices = [...bo.log().slice(from).flatMap((m) => (m.t === 'office' ? [m] : [])), late.all('welcome')[0].office];
    for (const m of offices) expect(deskIn(m)).toMatchObject({ locked: true, owner: { memberId: ALEX } });
  });
});

describe('another person with the same page key', () => {
  it.each([['a higher', 4], ['an equal', 3], ['a lower', 2]])("sends %s count and Alex's member id: enters as Sam at the spawn point, and Alex stays in the private room", async (_what, pageTry) => {
    const alex = await direct('alex', { page, pageTry: 3 });
    const { bo, from } = await lookedOnBy(alex, ROOM);
    const sam = await direct('sam', { memberId: ALEX, page, pageTry });
    await handled(bo);
    expect(comings(bo, from)).toEqual([{ join: sam.id }]);
    expect(bo.all('join').at(-1)!.player).toMatchObject({ memberId: SAM, name: 'Sam Chen', ...SPAWN });
    expect(sam.players.find((p) => p.id === alex.id)).toMatchObject({ memberId: ALEX, ...ROOM });

    alex.send({ t: 'chat', text: 'secret' });
    await handled(alex);
    await handled(sam);
    expect(heard(alex)).toEqual(['secret']);
    expect(heard(sam)).toEqual([]);
  });
});

describe('the admin role of a page that comes back', () => {
  it.each([
    { what: 'was taken away', before: ADMIN, after: 'member' },
    { what: 'was given', before: 'member', after: ADMIN },
  ])('$what meanwhile: the new token decides', async ({ before, after }) => {
    const old = await direct('alex', { page, pageTry: 1 }, { app_role: before });
    await stand(old, ROOM);
    expect(old.all('welcome')[0].isAdmin).toBe(before === ADMIN);

    const back = await direct('alex', { page, pageTry: 2 }, { app_role: after });
    await old.closed;
    const isAdmin = after === ADMIN;
    // Building is on from the start; only an admin can turn it off.
    back.send({ t: 'admin', op: 'building', enabled: false });
    await handled(back);
    expect(back.all('welcome')[0].isAdmin).toBe(isAdmin);
    expect(back.all('adminState').length > 0).toBe(isAdmin);
    const late = await direct('sam');
    expect(late.all('welcome')[0].canBuild).toBe(!isAdmin);
  });
});
