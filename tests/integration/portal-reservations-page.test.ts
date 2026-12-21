// The board page behind a company portal: the owner and name of a booking come from the portal's token, never from
// what the page says, so nobody books or cancels for someone else; the same person books under the same name from the
// page and from the office; and without a token the page's socket is refused as the office's is.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HOUR } from '../../shared/reservations';
import { openBoard, connectBoard, type BoardClient, type TestClient } from './helpers';
import { bearer, distFolder, joinDirect, joinThrough, startPortalOffice, upgrade, type PortalOffice } from './portal-helpers';
import { ALEX, SAM } from './sign-in-helpers';

vi.setConfig({ testTimeout: 20_000 });

const T = Math.floor(Date.UTC(2027, 2, 1, 12) / HOUR) * HOUR;
const clock = T + 10 * 60_000;

let office: PortalOffice | undefined;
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
const start = async (opts: Parameters<typeof startPortalOffice>[0] = {}) => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  office = await startPortalOffice({ ...opts, server: { reservationsNow: () => clock, ...opts.server } });
  return office;
};
const keep = async (c: Promise<TestClient>) => {
  clients.push(await c);
  return clients.at(-1)!;
};
const portOf = (url: string) => Number(new URL(url).port);
/** A board page through the portal, with its sign-in cookie, as a browser on the portal's address. */
async function boardThrough(o: PortalOffice, cookie: string, hello: Record<string, unknown> = {}) {
  const port = portOf(o.portal.url);
  const b = await connectBoard(port, hello, { headers: { cookie, origin: `http://localhost:${port}` } }, `${o.portal.prefix}/ws`);
  boards.push(b);
  return b;
}
/** A board page straight at the office with a token. */
async function boardDirect(o: PortalOffice, token: string, hello: Record<string, unknown> = {}) {
  const b = await connectBoard(o.server.port, hello, { headers: bearer(token) });
  boards.push(b);
  return b;
}

let reqs = 7000;
const book = (c: { send(m: never): void }, app: string, start: number, hours: number, req = reqs++) => {
  c.send({ t: 'reserve', op: 'book', app, start, hours, req } as never);
  return req;
};
const cancel = (c: { send(m: never): void }, id: string, req = reqs++) => {
  c.send({ t: 'reserve', op: 'cancel', id, req } as never);
  return req;
};
const result = (c: TestClient | BoardClient, req: number) => c.next('reserveResult', (m) => m.req === req);

describe('who books from the page', () => {
  it('T-A1: the token\'s person, whatever member id and name the hello names; the office sees it so', async () => {
    const o = await start();
    const sam = await keep(joinDirect(o, o.portal.mint('sam')));
    const page = await boardThrough(o, o.portal.login('alex'), { memberId: SAM, name: 'Mallory' });
    expect(page.welcome).toMatchObject({ memberId: ALEX, reservations: { me: 'Alex' } });
    const req = book(page, 'vw_1', T + HOUR, 2);
    const seen = await sam.next('reservation');
    expect(seen.booking).toMatchObject({ owner: ALEX, name: 'Alex' });
    expect((await result(page, req)).ok).toBe(true);
    // Straight at the office with a token, the same.
    const direct = await boardDirect(o, o.portal.mint('alex'), { memberId: SAM, name: 'Mallory' });
    expect(direct.welcome).toMatchObject({ memberId: ALEX, reservations: { me: 'Alex' } });
  });

  it('T-A2: a page cannot cancel another person\'s booking, whatever it names; it stays for everyone', async () => {
    const o = await start();
    const sam = await keep(joinDirect(o, o.portal.mint('sam')));
    const { id } = (await result(sam, book(sam, 'vw_2', T + HOUR, 1))) as { id: string };
    const page = await boardThrough(o, o.portal.login('alex'), { memberId: SAM, name: 'Sam Chen' });
    expect(await result(page, cancel(page, id))).toMatchObject({ ok: false, code: 'not-yours' });
    expect(await sam.quiet('reservationsGone', 200)).toEqual([]);
    const later = await boardDirect(o, o.portal.mint('sam'));
    expect(later.welcome!.reservations!.bookings.map((b) => b.id)).toEqual([id]);
  });

  it('T-A3: the same person books under the same owner and name from the office and from the page', async () => {
    const o = await start();
    const office = await keep(joinThrough(o, o.portal.login('alex'), 'Typed Name'));
    const page = await boardThrough(o, o.portal.login('alex'), { name: 'Another Name' });
    const a = (await result(office, book(office, 'vw_1', T + HOUR, 1))) as { id: string };
    const b = (await result(page, book(page, 'vw_2', T + HOUR, 1))) as { id: string };
    const bookings = (await boardDirect(o, o.portal.mint('sam'))).welcome!.reservations!.bookings;
    const one = bookings.find((x) => x.id === a.id)!;
    const two = bookings.find((x) => x.id === b.id)!;
    expect({ owner: one.owner, name: one.name }).toEqual({ owner: ALEX, name: 'Alex' });
    expect({ owner: two.owner, name: two.name }).toEqual({ owner: one.owner, name: one.name });
  });
});

describe('without a good token', () => {
  it('T-A4: the page\'s socket is closed with 4401, a hello is never answered, and nothing is booked', async () => {
    const o = await start();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const u = await upgrade(o);
    expect(u.status).toBe(101);
    u.ws.send(JSON.stringify({ t: 'board', memberId: ALEX, name: 'Alex' }));
    u.ws.send(JSON.stringify({ t: 'reserve', op: 'book', app: 'vw_1', start: T + HOUR, hours: 1, req: 1 }));
    expect((await u.closed).code).toBe(4401);
    expect(u.frames.filter((f) => !f.includes('"t":"ping"')).map((f) => JSON.parse(f).t)).toEqual([]);
    const bad = await openBoard(o.server.port, { memberId: ALEX }, { headers: bearer(o.portal.mint('alex', 'expired')) });
    expect(await bad.closed).toBe(4401);
    expect(bad.log()).toEqual([]);
    const check = await boardDirect(o, o.portal.mint('sam'));
    expect(check.welcome!.reservations!.bookings).toEqual([]);
  });
});

/** A build with the board page next to the office's. */
function distWithBoard(): string {
  const dist = distFolder();
  fs.writeFileSync(
    path.join(dist, 'reservations.html'),
    '<!doctype html><title>Reservations · Shyft Office</title><meta name="office" content="" /><script type="module" crossorigin src="./assets/rv-abc123.js"></script>',
  );
  return dist;
}

describe.each([['kept', true], ['taken off', false]])('the page through the portal, the prefix %s', (_label, keepPrefix) => {
  it('answers at <office>/reservations with the portal\'s address filled in', async () => {
    const o = await start({ portal: { keepPrefix }, server: { distDir: distWithBoard() } });
    const cookie = o.portal.login('alex');
    for (const p of ['/reservations', '/reservations/', '/reservations.html']) {
      const res = await fetch(`${o.portal.url}${o.portal.prefix}${p}`, { headers: { cookie } });
      expect(res.status, p).toBe(200);
      expect(res.headers.get('cache-control'), p).toBe('private, no-cache');
      const html = await res.text();
      expect(html, p).toContain('<title>Reservations · Shyft Office</title>');
      expect(html, p).toContain(`<meta name="office" data-base="${o.portal.prefix}" data-sign-in="portal" />`);
      expect(html, p).toContain(`src="${o.portal.prefix}/assets/rv-abc123.js"`);
    }
  });
});

describe('the page without access', () => {
  it('T-A4: no token is the office page\'s own 401, and a person without access gets the office\'s own refusal', async () => {
    const o = await start({ server: { distDir: distWithBoard() } });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const officePage = await fetch(`${o.direct}/`);
    const officeBody = await officePage.text();
    for (const p of ['/reservations', '/apps/office/reservations', '/reservations.html']) {
      const res = await fetch(`${o.direct}${p}`);
      expect(res.status, p).toBe(401);
      expect(res.headers.get('content-type'), p).toBe(officePage.headers.get('content-type'));
      expect(await res.text(), p).toBe(officeBody);
    }
    o.portal.setDisabled('alex', true);
    const cookie = o.portal.login('alex');
    const office = await fetch(`${o.portal.url}${o.portal.prefix}/`, { headers: { cookie } });
    const board = await fetch(`${o.portal.url}${o.portal.prefix}/reservations`, { headers: { cookie } });
    expect(board.status).toBe(office.status);
    expect(board.status).toBe(403);
    expect(await board.text()).toBe(await office.text());
  });
});
