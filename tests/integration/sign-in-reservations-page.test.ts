// The board page with sign-in on (OIDC): the owner comes from the sign-in cookie and never from the page; no cookie, no
// socket; signing out, and a sign-in older than a day, close the page's socket with 4401 as they close the office's.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_STAY_MS } from '../../server/sign-in';
import { HOUR } from '../../shared/reservations';
import { connectBoard, type BoardClient, type TestClient } from './helpers';
import { ALEX, SAM, connectSignedIn, signInAs, startSignedInOffice, upgradeStatus, type SignedInOffice } from './sign-in-helpers';

vi.setConfig({ testTimeout: 20_000 });

const T = Math.floor(Date.UTC(2027, 2, 1, 12) / HOUR) * HOUR;
const boardClock = T + 10 * 60_000;

let office: SignedInOffice | undefined;
let clients: TestClient[] = [];
let boards: BoardClient[] = [];
afterEach(async () => {
  clients.forEach((c) => c.close());
  boards.forEach((b) => b.close());
  clients = [];
  boards = [];
  await office?.close();
  office = undefined;
  vi.restoreAllMocks();
});
const start = async (opts: Parameters<typeof startSignedInOffice>[0] = {}) => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  office = await startSignedInOffice({ ...opts, server: { reservationsNow: () => boardClock, ...opts.server } });
  return office;
};
async function page(cookie: string, hello: Record<string, unknown> = {}) {
  const b = await connectBoard(office!.port, hello, { headers: { cookie } });
  boards.push(b);
  return b;
}
const signOut = (port: number, cookie: string) =>
  fetch(`http://localhost:${port}/auth/sign-out`, { method: 'POST', headers: { cookie, origin: `http://localhost:${port}` }, redirect: 'manual' });

let reqs = 9000;
const book = (c: { send(m: never): void }, app: string, start: number, hours: number, req = reqs++) => {
  c.send({ t: 'reserve', op: 'book', app, start, hours, req } as never);
  return req;
};
const result = (c: TestClient | BoardClient, req: number) => c.next('reserveResult', (m) => m.req === req);

describe('the board page with OIDC sign-in', () => {
  it('T-A5: books as the cookie\'s person, whatever member id and name the hello names', async () => {
    const o = await start();
    const sam = await connectSignedIn(o.port, await signInAs(o.port, 'sam'), 'Sam');
    clients.push(sam);
    const alex = await page(await signInAs(o.port, 'alex'), { memberId: SAM, name: 'Mallory' });
    expect(alex.welcome!.memberId).toBe(ALEX);
    expect(alex.welcome!.reservations!.me).not.toBe('Mallory');
    const req = book(alex, 'vw_1', T + HOUR, 1);
    const seen = await sam.next('reservation');
    expect(seen.booking.owner).toBe(ALEX);
    expect(seen.booking.name).toBe(alex.welcome!.reservations!.me);
    expect((await result(alex, req)).ok).toBe(true);
  });

  it('no cookie: the upgrade is refused before any hello', async () => {
    await start();
    expect(await upgradeStatus(office!.port)).toBe(401);
  });

  it('signing out closes the page\'s socket with 4401', async () => {
    const o = await start();
    const cookie = await signInAs(o.port, 'alex');
    const alex = await page(cookie);
    expect((await signOut(o.port, cookie)).status).toBe(303);
    expect(await alex.closed).toBe(4401);
  });

  it('a sign-in older than a day closes the page\'s socket with 4401 at the next sweep', async () => {
    let clock = Date.now();
    const o = await start({ now: () => clock, sweepMs: 40 });
    const alex = await page(await signInAs(o.port, 'alex'));
    clock += MAX_STAY_MS + 1000;
    expect(await alex.closed).toBe(4401);
  });
});
