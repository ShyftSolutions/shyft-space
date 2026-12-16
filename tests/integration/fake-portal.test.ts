// The pretend company portal (tools/fake-portal.ts) that the portal sign-in tests and try ports use. It is dev/test
// only; these tests prove it does to an app what a real portal does, so the office is tested against that.
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { PORTAL_USERS, startFakePortal, type FakePortal, type FakePortalOptions } from '../../tools/fake-portal';

/** A bare app that says back what it was sent. */
interface EchoApp {
  url: string;
  sockets: WebSocket[];
  headers: http.IncomingHttpHeaders[];
  paths: string[];
  closed: { code: number; reason: string }[];
  close(): Promise<void>;
}
let app: EchoApp | undefined;
let portal: FakePortal | undefined;
const open: WebSocket[] = [];
afterEach(async () => {
  for (const ws of open.splice(0)) ws.terminate();
  await portal?.close();
  await app?.close();
  portal = undefined;
  app = undefined;
});

async function startApp(refuse?: number): Promise<EchoApp> {
  const sockets: WebSocket[] = [];
  const headers: http.IncomingHttpHeaders[] = [];
  const paths: string[] = [];
  const closed: { code: number; reason: string }[] = [];
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ path: req.url, headers: req.headers }));
  });
  const wss = new WebSocketServer({ server, verifyClient: (_i, done) => (refuse ? done(false, refuse) : done(true)) });
  wss.on('connection', (ws, req) => {
    sockets.push(ws);
    headers.push(req.headers);
    paths.push(req.url ?? '');
    ws.on('message', (data, isBinary) => ws.send(data, { binary: isBinary }));
    ws.on('close', (code, reason) => closed.push({ code, reason: String(reason) }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    sockets,
    headers,
    paths,
    closed,
    close: () =>
      new Promise((done) => {
        for (const ws of wss.clients) ws.terminate();
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

async function start(opts: FakePortalOptions = {}, refuse?: number) {
  app = await startApp(refuse);
  portal = await startFakePortal({ target: app.url, ...opts });
  return portal;
}

const get = (path: string, headers: Record<string, string> = {}) => fetch(portal!.url + path, { redirect: 'manual', headers });
const claimsOf = (authorization: string) => JSON.parse(Buffer.from(authorization.split('.')[1], 'base64url').toString());

/** Opens a socket through the portal: the socket, or the status it was refused with. */
function connect(headers: Record<string, string>): Promise<WebSocket | number> {
  const ws = new WebSocket(`${portal!.url.replace('http', 'ws')}${portal!.prefix}/ws`, { headers });
  open.push(ws);
  return new Promise((resolve) => {
    ws.once('open', () => resolve(ws));
    ws.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
    ws.on('error', () => {});
  });
}
async function connected(cookie: string): Promise<{ ws: WebSocket; closed: Promise<{ code: number; reason: string }> }> {
  const ws = await connect({ cookie, origin: portal!.url });
  if (typeof ws === 'number') throw new Error(`refused with ${ws}`);
  return { ws, closed: new Promise((resolve) => ws.once('close', (code, reason) => resolve({ code, reason: String(reason) }))) };
}

describe('pretend portal', () => {
  it('signs in with an HttpOnly, SameSite=Lax cookie and passes requests on with a 60-second token', async () => {
    await start();
    const login = await get('/login?as=alex');
    expect(login.status).toBe(302);
    expect(login.headers.get('location')).toBe('/apps/office/');
    const set = login.headers.get('set-cookie')!;
    expect(set).toContain('HttpOnly');
    expect(set).toContain('SameSite=Lax');

    const res = await get('/apps/office/some/path?a=1', { cookie: set.split(';')[0], 'x-forwarded-for': '203.0.113.9', 'x-forwarded-user': 'someone@example.com' });
    const got = (await res.json()) as { path: string; headers: Record<string, string> };
    expect(got.path).toBe('/apps/office/some/path?a=1');
    expect(got.headers.cookie).toBeUndefined();
    expect(got.headers['x-forwarded-for']).toBeUndefined();
    expect(got.headers.host).toBe(new URL(app!.url).host);
    expect(got.headers['x-forwarded-user']).toBe(PORTAL_USERS.alex.email);
    expect(got.headers['x-forwarded-prefix']).toBe('/apps/office');

    const claims = claimsOf(got.headers.authorization);
    expect(claims).toMatchObject({
      iss: portal!.url, aud: 'office', sub: PORTAL_USERS.alex.email, user_id: PORTAL_USERS.alex.userId, name: 'Alex Rivera', auth_method: 'session', app_role: 'member',
    });
    expect(claims.exp - claims.iat).toBe(60);
    expect(claims.session_exp - claims.iat).toBeGreaterThan(7 * 3600);

    const [head, body, sig] = got.headers.authorization.slice('Bearer '.length).split('.');
    const { keys } = (await (await get('/.well-known/jwks.json')).json()) as { keys: crypto.JsonWebKey[] };
    const key = crypto.createPublicKey({ key: keys[0], format: 'jwk' });
    expect(crypto.verify('sha256', Buffer.from(`${head}.${body}`), key, Buffer.from(sig, 'base64url'))).toBe(true);
  });

  it('takes the prefix off when told to, and notes paths outside it', async () => {
    await start({ keepPrefix: false });
    const cookie = portal!.login('sam');
    expect(((await (await get('/apps/office/x?y=1', { cookie })).json()) as { path: string }).path).toBe('/x?y=1');
    expect(((await (await get('/apps/office', { cookie })).json()) as { path: string }).path).toBe('/');
    expect((await get('/assets/x.js', { cookie })).status).toBe(404);
    expect((await get('/apps/office-dev/x', { cookie })).status).toBe(404);
    expect(portal!.outside).toEqual(['/assets/x.js', '/apps/office-dev/x']);
  });

  it('answers an ended sign-in in each of the ways a portal might', async () => {
    await start();
    const location = async () => (await get('/apps/office/')).headers.get('location');
    expect(await location()).toBe('/login');
    portal!.setExpiredAnswer('other-site');
    expect(new URL((await location())!).origin).not.toBe(portal!.url);
    portal!.setExpiredAnswer('page');
    const page = await get('/apps/office/api/me');
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');
    portal!.setExpiredAnswer('401');
    expect((await get('/apps/office/')).status).toBe(401);
  });

  it('sends a personal token as auth_method api_token, with no session_exp', async () => {
    await start();
    const token = portal!.personalToken('alex');
    const got = (await (await get('/apps/office/', { authorization: `Bearer ${token}` })).json()) as { headers: Record<string, string> };
    const claims = claimsOf(got.headers.authorization);
    expect(claims.auth_method).toBe('api_token');
    expect(claims.token_id).toBeTruthy();
    expect(claims).not.toHaveProperty('session_exp');
    expect(got.headers.authorization).not.toContain(token);
  });

  it('relays a socket both ways, text and binary, and its close code and reason', async () => {
    await start();
    const { ws, closed } = await connected(portal!.login('alex'));
    expect(app!.paths).toEqual(['/apps/office/ws']);
    expect(app!.headers[0].cookie).toBeUndefined();
    expect(app!.headers[0].authorization).toMatch(/^Bearer /);
    const next = () => new Promise<{ data: string; binary: boolean }>((r) => ws.once('message', (d, b) => r({ data: String(d), binary: b })));
    ws.send('hello');
    expect(await next()).toEqual({ data: 'hello', binary: false });
    ws.send(Buffer.from('bytes'));
    expect(await next()).toEqual({ data: 'bytes', binary: true });
    app!.sockets[0].close(4401, 'sign in');
    expect(await closed).toEqual({ code: 4401, reason: 'sign in' });

    const second = await connected(portal!.login('alex'));
    second.ws.close(4000, 'bye');
    await expect.poll(() => app!.closed.at(-1)).toEqual({ code: 4000, reason: 'bye' });
  });

  it('refuses upgrades itself: 401 without a sign-in, 403 from another site or without access, 502 when the app is away', async () => {
    await start();
    const cookie = portal!.login('alex');
    expect(await connect({ origin: portal!.url })).toBe(401);
    expect(await connect({ cookie })).toBe(403);
    expect(await connect({ cookie, origin: 'https://other.example' })).toBe(403);
    portal!.setDisabled('alex', true);
    expect(await connect({ cookie, origin: portal!.url })).toBe(403);
    expect((await get('/apps/office/', { cookie })).status).toBe(403);
    portal!.setDisabled('alex', false);
    expect(app!.sockets).toHaveLength(0);
    portal!.setTarget('http://127.0.0.1:1');
    expect(await connect({ cookie, origin: portal!.url })).toBe(502);
    expect((await get('/apps/office/', { cookie })).status).toBe(502);
  });

  it.each([[401, 401], [403, 403], [404, 404], [503, 502], [429, 502]])('passes an app\'s refusal %i on as %i', async (from, to) => {
    await start({}, from);
    expect(await connect({ cookie: portal!.login('alex'), origin: portal!.url })).toBe(to);
  });

  it('closes with 4401 when a sign-in ends, 4403 when access changes, 1012 on a restart and 1011 when the app drops', async () => {
    await start();
    const alex = portal!.login('alex');
    let a = await connected(alex);
    const b = await connected(portal!.login('sam'));
    await fetch(`${portal!.url}/sign-out`, { redirect: 'manual', headers: { cookie: alex } });
    expect((await a.closed).code).toBe(4401);
    expect(b.ws.readyState).toBe(WebSocket.OPEN);

    portal!.setRole('sam', 'admin');
    expect((await b.closed).code).toBe(4403);

    const again = portal!.login('alex');
    a = await connected(again);
    portal!.restart(60_000);
    expect((await a.closed).code).toBe(1012);
    expect(await connect({ cookie: again, origin: portal!.url })).toBe(502);
    portal!.restart();

    a = await connected(again);
    portal!.dropApp();
    expect((await a.closed).code).toBe(1011);

    portal!.setSessionMs(300);
    a = await connected(portal!.login('alex'));
    expect((await a.closed).code).toBe(4401);
  });

  it('drops a browser that stops answering pings and tells the app 1001', async () => {
    await start({ pingMs: 50 });
    const ws = new WebSocket(`${portal!.url.replace('http', 'ws')}/apps/office/ws`, { autoPong: false, headers: { cookie: portal!.login('alex'), origin: portal!.url } });
    open.push(ws);
    ws.on('error', () => {});
    await expect.poll(() => app!.closed.at(-1)?.code).toBe(1001);
  });

  it('has controls over HTTP for a browser run', async () => {
    await start();
    const { closed } = await connected(portal!.login('alex'));
    expect((await get('/pretend/end-session?as=nobody')).status).toBe(400);
    expect((await get('/pretend/fault?value=nonsense')).status).toBe(400);
    expect((await get('/pretend/end-session?as=alex')).status).toBe(200);
    expect((await closed).code).toBe(4401);
  });
});
