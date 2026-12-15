// Signing in through a company portal (SIGN_IN=portal), against the pretend portal: who gets in, as whom, and what is
// refused. What must not leak is in portal-privacy.test.ts.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunningServer } from '../../server/app';
import { PORTAL_USERS, TOKEN_FAULTS, type PortalUser, type TokenFault } from '../../tools/fake-portal';
import { setCustomObjects } from '../../shared/catalog';
import { compileDefault, setWorld } from '../../shared/map';
import { sessionOf, startTestServer, writeTestSheet, type TestClient } from './helpers';
import { bearer, distFolder, joinDirect, joinThrough, startPortalOffice, upgrade, type PortalOffice } from './portal-helpers';
import { ALEX, dataDirWithObject, SAM, startSignedInOffice } from './sign-in-helpers';

let office: PortalOffice | undefined;
let clients: TestClient[] = [];
afterEach(async () => {
  clients.forEach((c) => c.close());
  clients = [];
  await office?.close();
  office = undefined;
  vi.restoreAllMocks();
});
const keep = async (c: Promise<TestClient>) => {
  clients.push(await c);
  return clients.at(-1)!;
};
const start = async (opts: Parameters<typeof startPortalOffice>[0] = {}) => (office = await startPortalOffice(opts));
const quietLog = () => vi.spyOn(console, 'warn').mockImplementation(() => {});

const BARE_UPGRADE = `GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${Buffer.alloc(16).toString('base64')}\r\n\r\n`;

/** A whole text frame as a browser sends it (masked, with a mask of zeros). */
function textFrame(text: string): Buffer {
  const body = Buffer.from(text);
  const head = Buffer.alloc(body.length < 126 ? 2 : body.length < 65536 ? 4 : 10);
  head[0] = 0x81;
  head[1] = 0x80 | (head.length === 2 ? body.length : head.length === 4 ? 126 : 127);
  if (head.length === 4) head.writeUInt16BE(body.length, 2);
  else if (head.length === 10) head.writeBigUInt64BE(BigInt(body.length), 2);
  return Buffer.concat([head, Buffer.alloc(4), body]);
}

/** An upgrade with no token and these bytes in the same write, so they are there before the office can say goodbye. All it answered. */
function upgradeWith(port: number, bytes: Buffer): Promise<Buffer> {
  const socket = net.connect(port, '127.0.0.1');
  const got: Buffer[] = [];
  socket.on('data', (d) => got.push(d));
  socket.on('error', () => {});
  socket.write(Buffer.concat([Buffer.from(BARE_UPGRADE), bytes]));
  return new Promise((resolve) => socket.on('close', () => resolve(Buffer.concat(got))));
}

/** An upgrade with no token over a bare connection that never answers the goodbye. `gone` resolves once it is cut. */
function silentUpgrade(port: number): Promise<{ status: number; gone: Promise<void> }> {
  const socket = net.connect(port, '127.0.0.1');
  const gone = new Promise<void>((resolve) => socket.on('close', () => resolve()));
  socket.on('error', () => {});
  socket.write(BARE_UPGRADE);
  return new Promise((resolve) => socket.once('data', (d) => resolve({ status: Number(String(d).split(' ')[1]), gone })));
}

/** Moves the clock of the office, the portal and the key cache alike. Call before starting them. */
function movableClock() {
  const real = Date.now;
  let shift = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => real() + shift);
  return (ms: number) => void (shift += ms);
}

const through = (cookie: string, p: string, init: RequestInit = {}) =>
  fetch(office!.portal.url + office!.portal.prefix + p, { redirect: 'manual', ...init, headers: { cookie, ...(init.headers as Record<string, string>) } });
const direct = (p: string, token?: string, init: RequestInit = {}) =>
  fetch(office!.direct + p, { redirect: 'manual', ...init, headers: { ...(token ? bearer(token) : {}), ...(init.headers as Record<string, string>) } });

describe.each([['kept', true], ['taken off', false]])('through the portal, the prefix %s', (_label, keepPrefix) => {
  it('serves the page, its files, pictures and the API, and lets people in under their account name', async () => {
    const spritesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-sprites-'));
    writeTestSheet(spritesDir, 'hero');
    await start({ portal: { keepPrefix }, server: { distDir: distFolder(), dataDir: dataDirWithObject(), spritesDir } });
    try {
      const cookie = office!.portal.login('alex');
      for (const p of ['', '/', '/some/deep/page', '/?x=1']) {
        const page = await through(cookie, p);
        expect(page.status, p).toBe(200);
        expect(page.headers.get('cache-control')).toBe('private, no-cache');
        const html = await page.text();
        expect(html).toContain('<meta name="office" data-base="/apps/office" data-sign-in="portal" />');
        expect(html).toContain('src="/apps/office/assets/app-abc123.js"');
      }
      const asset = await through(cookie, '/assets/app-abc123.js');
      expect(await asset.text()).toBe('console.log(1)');
      expect(asset.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
      const picture = await through(cookie, '/objects/crate.png');
      expect(picture.status).toBe(200);
      expect(picture.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
      const sheet = await through(cookie, '/sprites/hero.png');
      expect(sheet.status).toBe(200);
      expect(sheet.headers.get('cache-control')).toBe('private, no-cache');

      const me = await through(cookie, '/api/me');
      expect(me.status).toBe(200);
      const body = await me.json();
      expect(body).toEqual({ signIn: 'on', how: 'portal', signedIn: true, memberId: ALEX, name: 'Alex Rivera', endsInMs: expect.any(Number) });
      expect(body.endsInMs).toBeGreaterThan(7.9 * 3600_000);
      expect(body.endsInMs).toBeLessThanOrEqual(8 * 3600_000);

      const sam = await keep(joinThrough(office!, office!.portal.login('sam')));
      const alex = await keep(joinThrough(office!, cookie, 'Somebody Else', { memberId: SAM }));
      const seen = await sam.next('join', (m) => m.player.id === alex.id);
      expect(seen.player).toMatchObject({ memberId: ALEX, name: 'Alex Rivera' });
      expect(alex.players.find((p) => p.id === sam.id)).toMatchObject({ memberId: SAM, name: 'Sam Chen' });
      expect(office!.portal.outside).toEqual([]);

      // A request with a body: it is read only after the token was checked.
      const saved = await through(cookie, '/api/draft', { method: 'PUT', headers: { 'x-shyft-session': sessionOf(alex) }, body: JSON.stringify({ layout: 'x'.repeat(500_000) }) });
      expect(saved.status).toBe(400);
      expect((await saved.json()).error).toBe('bad-layout');
    } finally {
      setCustomObjects([]);
      setWorld(compileDefault());
    }
  });

  it('a portal that closes a socket ends that person\'s visit', async () => {
    await start({ portal: { keepPrefix } });
    const sam = await keep(joinThrough(office!, office!.portal.login('sam')));
    const alex = await keep(joinThrough(office!, office!.portal.login('alex')));
    office!.portal.endSession('alex');
    await sam.next('leave', (m) => m.id === alex.id);
  });
});

describe('straight at the office\'s own address', () => {
  it('answers nothing but the probes and the roles without a token', async () => {
    quietLog();
    await start({ server: { distDir: distFolder() } });
    for (const p of ['/', '/apps/office', '/apps/office/', '/index.html', '/assets/app-abc123.js', '/auth/start', '/no/such/page', '/apps/office-dev/']) {
      const res = await direct(p);
      expect(res.status, p).toBe(401);
      expect(res.headers.get('cache-control'), p).toBe('no-store');
      expect(res.headers.get('content-type'), p).toContain('text/plain');
      const body = await res.text();
      expect(body.split('\n'), p).toHaveLength(1);
      expect(body).toContain('not signed in');
    }
    for (const p of ['/api/layout', '/api/character', '/sprites/index.json', '/objects/x.png', '/%61pi/layout', '/apps/office/api/layout']) {
      const res = await direct(p);
      expect(res.status, p).toBe(401);
      expect(await res.json(), p).toEqual({ error: 'signed-out' });
    }
    const me = await direct('/api/me');
    expect(me.status).toBe(401);
    expect(await me.json()).toEqual({ signIn: 'on', signedIn: false });
    for (const prefix of ['', '/apps/office']) {
      for (const p of ['/health', '/ready', '/.well-known/app-roles']) expect((await direct(prefix + p)).status, prefix + p).toBe(200);
    }
    expect(office!.portal.keyRequests).toBe(0); // no token, nothing to check
  });

  it('serves the same with a good token, under bare and prefixed paths', async () => {
    await start({ server: { distDir: distFolder() } });
    for (const p of ['/', '/apps/office/', '/assets/app-abc123.js', '/apps/office/assets/app-abc123.js', '/api/me', '/apps/office/api/me']) {
      expect((await direct(p, office!.portal.mint('alex'))).status, p).toBe(200);
    }
    expect(office!.portal.keyRequests).toBe(1);
    for (const at of ['/ws', '/apps/office/ws', '/apps/office/ws?x=1']) {
      const u = await upgrade(office!, bearer(office!.portal.mint('alex')), at);
      expect(u.status, at).toBe(101);
      u.ws.close();
    }
    expect((await upgrade(office!, bearer(office!.portal.mint('alex')), '/apps/office-dev/ws')).status).toBe(400);
  });

  it('reads "Bearer" in any case and with more spaces, as the company\'s own checker does', async () => {
    quietLog();
    await start();
    const status = async (authorization: string) => (await fetch(`${office!.direct}/api/me`, { headers: { authorization } })).status;
    const token = office!.portal.mint('alex');
    expect(await status(`bearer ${token}`)).toBe(200);
    expect(await status(`BEARER   ${token}`)).toBe(200);
    for (const bad of [token, `Basic ${token}`, 'Bearer', 'Bearer ', `Bearer${token}`]) expect(await status(bad), bad.slice(0, 8)).toBe(401);
  });

  it('names its roles, with the admin one only when it is set', async () => {
    await start({ adminRole: 'office-admin' });
    const roles = await (await direct('/.well-known/app-roles')).json();
    expect(roles).toMatchObject({ slug: 'office', version: 1 });
    expect(roles.roles.map((r: { name: string }) => r.name)).toEqual(['member', 'office-admin']);
    expect((await direct('/.well-known/app-roles', undefined, { method: 'POST' })).status).toBe(405);
  });
});

describe('a token that is not good', () => {
  const REASON: Record<TokenFault, string> = {
    missing: 'missing', url: 'missing', audience: 'audience', issuer: 'issuer', expired: 'expired', 'no-exp': 'no-expiry', 'no-sub': 'subject', 'no-iat': 'issued-at',
    'no-user-id': 'user-id', 'bad-user-id': 'user-id', 'alg-none': 'algorithm', hs256: 'algorithm', 'unknown-key': 'unknown-key', forged: 'signature', garbage: 'malformed',
  };
  it.each(TOKEN_FAULTS)('%s: 401 on every path, and the socket closes with 4401', async (fault) => {
    const warn = quietLog();
    await start({ server: { distDir: distFolder() } });
    const { portal } = office!;
    const cookie = portal.login('alex');
    expect((await through(cookie, '/api/me')).status).toBe(200); // the control: the same person with a good token
    portal.setFault(fault);
    for (const p of ['/', '/assets/app-abc123.js', '/api/me', '/api/layout', '/sprites/index.json']) expect((await through(cookie, p)).status, p).toBe(401);

    // Straight at the office too, where the close code can be seen next to what the person would have been.
    const at = fault === 'url' ? `/ws?access_token=${portal.mint('alex')}` : '/ws';
    const u = await upgrade(office!, fault === 'missing' || fault === 'url' ? {} : bearer(portal.mint('alex', fault)), at);
    expect(u.status).toBe(101);
    expect(await u.closed).toEqual({ code: 4401, reason: 'sign in' });
    expect(u.frames).toEqual([]);
    expect(warn.mock.calls.map((c) => c.join(' '))).toEqual([`portal sign-in refused: ${REASON[fault]}`]);
  });

  it('is refused 60 seconds later, while the socket it opened lives on', async () => {
    quietLog();
    const pass = movableClock();
    await start();
    const token = office!.portal.mint('alex');
    const alex = await keep(joinDirect(office!, token));
    pass(64_000); // inside the 5 s allowed for clocks that differ
    expect((await direct('/api/me', token)).status).toBe(200);
    pass(3_000);
    expect((await direct('/api/me', token)).status).toBe(401);
    expect((await (await upgrade(office!, bearer(token))).closed).code).toBe(4401);
    const sam = await keep(joinDirect(office!, office!.portal.mint('sam')));
    await alex.next('join', (m) => m.player.id === sam.id);
  });
});

describe('the portal\'s keys', () => {
  it('takes a new key in without a restart, asking for it at most every 30 seconds', async () => {
    quietLog();
    const pass = movableClock();
    await start();
    const { portal } = office!;
    const old = () => portal.mint('alex');
    expect((await direct('/api/me', old())).status).toBe(200);
    portal.rotateKey();
    expect((await direct('/api/me', portal.mint('alex'))).status).toBe(401); // just after a fetch: not asked again yet
    expect(portal.keyRequests).toBe(1);
    pass(31_000);
    expect((await direct('/api/me', portal.mint('alex'))).status).toBe(200);
    expect(portal.keyRequests).toBe(2);
    for (let i = 0; i < 5; i++) await direct('/api/me', portal.mint('alex', 'unknown-key'));
    expect(portal.keyRequests).toBe(2);
  });

  it('out of reach: 503 everywhere (never 401), no fetch for 5 seconds, and back by itself', async () => {
    const warn = quietLog();
    const pass = movableClock();
    await start({ server: { distDir: distFolder() } });
    const { portal } = office!;
    portal.setKeysDown(true);
    const page = await direct('/', portal.mint('alex'));
    expect(page.status).toBe(503);
    expect(page.headers.get('cache-control')).toBe('no-store');
    for (const p of ['/api/me', '/api/layout', '/sprites/index.json', '/assets/app-abc123.js']) expect((await direct(p, portal.mint('alex'))).status, p).toBe(503);
    expect((await upgrade(office!, bearer(portal.mint('alex')))).status).toBe(503);
    expect(portal.keyRequests).toBe(1);
    expect((await direct('/health')).status).toBe(200);
    expect((await direct('/api/me')).status).toBe(401); // no token needs no key
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('SHYFT_PORTAL_JWKS_URL'))).toHaveLength(1);

    portal.setKeysDown(false);
    expect((await direct('/api/me', portal.mint('alex'))).status).toBe(503);
    pass(5_100);
    expect((await direct('/api/me', portal.mint('alex'))).status).toBe(200);
    expect(portal.keyRequests).toBe(2);
  });

  it('out of reach later: people whose key is already known stay in, whatever strangers send', async () => {
    quietLog();
    const pass = movableClock();
    await start();
    const { portal } = office!;
    expect((await direct('/api/me', portal.mint('alex'))).status).toBe(200);
    portal.setKeysDown(true);
    pass(31_000);
    expect((await direct('/api/me', portal.mint('sam', 'unknown-key'))).status).toBe(503);
    expect((await direct('/api/me', portal.mint('alex'))).status).toBe(200);
  });
});

describe('limits behind a portal', () => {
  it('lets 101 people in from the portal\'s one address, and counts each person\'s own sockets', async () => {
    quietLog();
    const users: Record<string, PortalUser> = {};
    for (let i = 0; i < 101; i++) users[`u${i}`] = { userId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, name: `Person ${i}`, email: `p${i}@example.com`, groups: [], role: 'member' };
    await start({ portal: { users }, server: { maxSocketsPerAddress: 2 } });
    for (let i = 0; i < 101; i++) {
      const u = await upgrade(office!, bearer(office!.portal.mint(`u${i}`)));
      expect(u.status, `person ${i}`).toBe(101);
    }
    expect((await upgrade(office!, bearer(office!.portal.mint('u0')))).status).toBe(101);
    expect((await upgrade(office!, bearer(office!.portal.mint('u0')))).status).toBe(429);
    expect((await upgrade(office!, bearer(office!.portal.mint('u1')))).status).toBe(101);
  }, 20_000);

  it('holds MAX_SOCKETS exactly when many upgrades wait for the keys at once', async () => {
    quietLog();
    await start({ server: { maxSockets: 5 } });
    const got = await Promise.all(Array.from({ length: 12 }, () => upgrade(office!, bearer(office!.portal.mint('alex')))));
    expect(got.filter((u) => u.status === 101)).toHaveLength(5);
    expect(got.filter((u) => u.status === 503)).toHaveLength(7);
  });

  it('counts character lookups per person', async () => {
    quietLog();
    await start({ server: { characterIpPerMinute: 3 } });
    const ask = async (user: string) => (await direct('/api/character', office!.portal.mint(user))).status;
    for (let i = 0; i < 3; i++) expect(await ask('alex')).toBe(200);
    expect(await ask('alex')).toBe(429);
    expect(await ask('sam')).toBe(200);
  });
});

describe('a refused socket', () => {
  it('does nothing: a join, a huge frame, a broken one and a flood get no answer, no player and no line in the log', async () => {
    const warn = quietLog();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await start();
    const sam = await keep(joinDirect(office!, office!.portal.mint('sam')));
    const before = { warn: warn.mock.calls.length, log: log.mock.calls.length };
    const frames = {
      join: textFrame(JSON.stringify({ t: 'join', name: 'Ghost', memberId: ALEX, look: {} })),
      huge: textFrame('x'.repeat(70 * 1024)),
      broken: Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff]),
      flood: Buffer.concat(Array.from({ length: 200 }, () => textFrame('{"t":"chat","text":"x"}'))),
    };
    for (const [kind, bytes] of Object.entries(frames)) {
      const got = await upgradeWith(office!.server.port, bytes);
      expect(got.toString('latin1').startsWith('HTTP/1.1 101'), kind).toBe(true);
      // One frame and no more: the goodbye, 4401 (0x1131) and "sign in".
      expect(got.subarray(got.indexOf('\r\n\r\n') + 4).toString('latin1'), kind).toBe('\x88\x09\x11\x31sign in');
    }
    expect(await sam.quiet('join', 150)).toHaveLength(0);
    expect(warn.mock.calls.slice(before.warn).map((c) => c.join(' '))).toEqual(['portal sign-in refused: missing']);
    expect(log.mock.calls.slice(before.log)).toEqual([]);
    expect(error).not.toHaveBeenCalled();
  }, 20_000);

  it('is cut after 2 seconds when the other side never says goodbye; 20 may wait at once and take no one\'s place', async () => {
    quietLog();
    await start({ server: { maxSockets: 3 } });
    const began = Date.now();
    const held = await Promise.all(Array.from({ length: 20 }, () => silentUpgrade(office!.server.port)));
    expect(held.map((h) => h.status)).toEqual(Array(20).fill(101));
    expect((await upgrade(office!)).status).toBe(401);
    for (let i = 0; i < 3; i++) expect((await upgrade(office!, bearer(office!.portal.mint('alex')))).status).toBe(101);
    expect((await upgrade(office!, bearer(office!.portal.mint('alex')))).status).toBe(503);
    await Promise.all(held.map((h) => h.gone));
    expect(Date.now() - began).toBeGreaterThan(1900);
    expect(Date.now() - began).toBeLessThan(4000);
    const later = await upgrade(office!);
    expect(later.status).toBe(101);
    expect((await later.closed).code).toBe(4401);
  }, 15_000);
});

describe('who is an admin', () => {
  const isAdmin = async (user: string, extra = {}) => (await keep(joinDirect(office!, office!.portal.mint(user), 'x', extra))).all('welcome')[0].isAdmin;
  const users = { ...PORTAL_USERS, boss: { userId: 'c3d4e5f6-0a1b-4c2d-8e3f-4a5b6c7d8e9f', name: 'Robin Boss', email: 'robin@example.com', groups: [], role: 'admin' } };

  it('no role is, unless PORTAL_ADMIN_ROLE names it', async () => {
    await start({ portal: { users } });
    expect(await isAdmin('boss')).toBe(false);
  });
  it('the named role is, the others are not, and ADMIN_TOKEN works as before', async () => {
    await start({ portal: { users }, adminRole: 'admin', server: { adminToken: 'letmein' } });
    expect(await isAdmin('boss')).toBe(true);
    expect(await isAdmin('alex')).toBe(false);
    expect(await isAdmin('alex', { admin: 'wrong' })).toBe(false);
    expect(await isAdmin('alex', { admin: 'letmein' })).toBe(true);
  });
});

describe('around it', () => {
  it('accepts the portal\'s origin, refuses others, and sends no HSTS for the portal\'s address', async () => {
    quietLog();
    await start({ issuerUrl: 'https://portal.example', server: { publicUrl: 'https://office.example/' } });
    const token = () => office!.portal.mint('alex', undefined, { iss: 'https://portal.example' });
    expect((await upgrade(office!, { ...bearer(token()), origin: 'https://portal.example' })).status).toBe(101);
    expect((await upgrade(office!, { ...bearer(token()), origin: 'https://other.example' })).status).toBe(403);
    const res = await direct('/health');
    expect(res.headers.get('strict-transport-security')).toBeNull();
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('a personal token gets in, with no end named', async () => {
    await start();
    const res = await fetch(`${office!.portal.url}/apps/office/api/me`, { headers: bearer(office!.portal.personalToken('alex')) });
    expect(await res.json()).toEqual({ signIn: 'on', how: 'portal', signedIn: true, memberId: ALEX, name: 'Alex Rivera' });
  });

  it('closes cleanly while an upgrade waits for the portal\'s keys', async () => {
    quietLog();
    await start();
    const waiting = upgrade(office!, bearer(office!.portal.mint('alex')));
    const began = Date.now();
    await office!.server.close();
    expect(Date.now() - began).toBeLessThan(5000);
    expect([0, 101, 503]).toContain((await waiting).status);
  });

  it('loads its library only in this mode', async () => {
    const portalLoader = vi.fn(() => {
      throw new Error('the portal module must not load');
    });
    const signInLoader = vi.fn(() => {
      throw new Error('the OpenID module must not load');
    });
    let plain: RunningServer | undefined = await startTestServer({ portalLoader, signInLoader });
    await plain.close();
    plain = undefined;
    const oidc = await startSignedInOffice({ server: { portalLoader } });
    await oidc.close();
    expect(portalLoader).not.toHaveBeenCalled();
    await start({ server: { signInLoader } });
    expect(signInLoader).not.toHaveBeenCalled();
    await expect(startPortalOffice({ server: { portalLoader } })).rejects.toThrow('must not load');
  });
});
