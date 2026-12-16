// A PRETEND company portal, for tests and try ports only. Never use it in production.
//
//   npm run fake-portal -- --port 3400 --target http://127.0.0.1:3321
//
// It does to the office what a real portal does: it signs people in, and passes every request under /apps/<slug>/ on
// to the office with a signed 60-second token that says who is asking. It drops the browser's Cookie, Authorization,
// Host and X-Forwarded-* headers, sends no visitor address, relays sockets both ways with their close codes, answers
// the office's pings itself and closes sockets when a sign-in ends (4401), access changes (4403) or it restarts (1012).
// Tests also make it send broken tokens, so the office's checks run against what they must refuse. The tokens are made
// with node:crypto only, not with the library the office checks them with. It binds 127.0.0.1 and lives in tools/,
// which the image leaves out.
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';

export interface PortalUser {
  /** The durable id, sent as `user_id`. */
  userId: string;
  name: string;
  /** Sent as `email`, as `sub` and in X-Forwarded-User, as the real portal does. */
  email: string;
  groups: string[];
  role: string;
}

/** The pretend users. The ids are those of tools/fake-oidc.ts; Sam's has upper-case hex on purpose. */
export const PORTAL_USERS: Record<string, PortalUser> = {
  alex: { userId: '0d1f5c3e-6a2b-4c8d-9e7f-1a2b3c4d5e6f', name: 'Alex Rivera', email: 'alex.rivera@example.com', groups: ['pretend-group-blue'], role: 'member' },
  sam: { userId: '7A9B2C4D-1E3F-4A5B-8C6D-0E1F2A3B4C5D', name: 'Sam Chen', email: 'sam.chen@example.com', groups: ['pretend-group-green'], role: 'member' },
};

/** What can be wrong with a token. `missing` sends none; `url` sends a good one in the address instead of the header. */
export const TOKEN_FAULTS = [
  'missing', 'url', 'audience', 'issuer', 'expired', 'no-exp', 'no-sub', 'no-iat', 'no-user-id', 'bad-user-id',
  'alg-none', 'hs256', 'unknown-key', 'forged', 'garbage',
] as const;
export type TokenFault = (typeof TOKEN_FAULTS)[number];

/** How a request whose sign-in has ended is answered: to the portal's own sign-in, to another site, a 200 page, or 401. */
export const EXPIRED_ANSWERS = ['login', 'other-site', 'page', '401'] as const;
export type ExpiredAnswer = (typeof EXPIRED_ANSWERS)[number];

export interface FakePortalOptions {
  /** 0 or unset = any free port. */
  port?: number;
  slug?: string;
  /** The office's own address, without the prefix: http://127.0.0.1:3321. May be set later with `setTarget`. */
  target?: string;
  /** Whether the office gets `/apps/<slug>/x` (default) or the bare `/x`. */
  keepPrefix?: boolean;
  users?: Record<string, PortalUser>;
  sessionMs?: number;
  /** How often browsers are pinged; one that has not answered by the next ping is dropped. Default 5 s. */
  pingMs?: number;
}

export interface FakePortal {
  /** http://127.0.0.1:<port>: the issuer in every token. */
  url: string;
  jwksUrl: string;
  slug: string;
  /** `/apps/<slug>` */
  prefix: string;
  /** How often the key set was asked for. */
  readonly keyRequests: number;
  /** Paths asked for that are neither the app's nor the portal's own. */
  readonly outside: readonly string[];
  setTarget(url: string): void;
  setKeepPrefix(keep: boolean): void;
  /** Signs a user in without the page; returns the Cookie header. */
  login(user: string): string;
  /** A personal access token: send it as `Authorization: Bearer <it>`. */
  personalToken(user: string): string;
  /** The token the office would get for this user, right now, with `fault` if given. For going straight to the office. */
  mint(user: string, fault?: TokenFault, claims?: Record<string, unknown>): string;
  /** Every token sent on from now on has this fault; undefined = good tokens again. */
  setFault(fault: TokenFault | undefined): void;
  /** Ends every sign-in of the user: their sockets close with 4401. */
  endSession(user: string): void;
  /** Gives the user another role: their sockets close with 4403. */
  setRole(user: string, role: string): void;
  /** Takes away (or gives back) the user's access: sockets close with 4403, requests get 403. */
  setDisabled(user: string, disabled: boolean): void;
  /** Closes every socket with 1012 and answers upgrades with 502 for `downMs`. */
  restart(downMs?: number): void;
  /** Cuts every connection to the office: browsers see 1011. */
  dropApp(): void;
  /** How long sign-ins made from now on last. */
  setSessionMs(ms: number): void;
  setExpiredAnswer(answer: ExpiredAnswer): void;
  /** Signs with a new key from now on; `publish: false` leaves it out of the key set until `publishKeys`. */
  rotateKey(opts?: { publish?: boolean }): void;
  publishKeys(): void;
  /** While down the key set answers 503. */
  setKeysDown(down: boolean): void;
  close(): Promise<void>;
}

const TOKEN_LIFETIME_S = 60;
const MAX_FRAME = 4 * 1024 * 1024;
const COOKIE = 'pretend_portal_session';
const PAT = 'pretend_pat_';
/** Never passed on: the browser's own, the connection's, and anything that claims to come from a proxy. */
const DROPPED = new Set([
  'authorization', 'cookie', 'host', 'connection', 'keep-alive', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'forwarded', 'x-real-ip',
]);

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url');

interface Key {
  kid: string;
  privateKey: crypto.KeyObject;
  publicKey: crypto.KeyObject;
  published: boolean;
}
interface Caller {
  user: string;
  /** Seconds since 1970; only for a browser sign-in. */
  sessionExp?: number;
  tokenId?: string;
}
interface Pair {
  user: string;
  session?: string;
  browser: WebSocket;
  app: WebSocket;
}

function newKey(published = true): Key {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { kid: b64u(crypto.randomBytes(8)), privateKey, publicKey, published };
}

/** Closes with a code the other side used, when it is one that may be sent; cut after 2 s if nobody answers. */
function closeWith(ws: WebSocket, code: number, reason = '') {
  if (ws.readyState === WebSocket.CLOSED) return;
  if (ws.readyState === WebSocket.CONNECTING) return ws.terminate();
  const sendable = (code >= 1000 && code <= 1014 && ![1004, 1005, 1006].includes(code)) || (code >= 3000 && code <= 4999);
  if (sendable) ws.close(code, reason);
  else ws.close();
  setTimeout(() => ws.terminate(), 2000).unref();
}

export function startFakePortal(opts: FakePortalOptions = {}): Promise<FakePortal> {
  const slug = opts.slug ?? 'office';
  const prefix = `/apps/${slug}`;
  const users: Record<string, PortalUser> = Object.fromEntries(Object.entries(opts.users ?? PORTAL_USERS).map(([k, u]) => [k, { ...u }]));
  const disabled = new Set<string>();
  const sessions = new Map<string, { user: string; endsAt: number }>();
  const tokens = new Map<string, { user: string; id: string }>();
  const pairs = new Set<Pair>();
  const outside: string[] = [];
  let keys = [newKey()];
  let target = opts.target ?? '';
  let keepPrefix = opts.keepPrefix ?? true;
  let sessionMs = opts.sessionMs ?? 8 * 60 * 60 * 1000;
  let fault: TokenFault | undefined;
  let expiredAnswer: ExpiredAnswer = 'login';
  let keysDown = false;
  let keyRequests = 0;
  let downUntil = 0;
  let url = '';

  const userOf = (key: string): PortalUser => {
    if (!Object.hasOwn(users, key)) throw new Error(`no pretend user ${key}`);
    return users[key];
  };

  // --- tokens -------------------------------------------------------------------------------------------------

  function mintFor(caller: Caller, broken?: TokenFault, over: Record<string, unknown> = {}): string {
    if (broken === 'garbage') return 'not.a.token';
    const user = userOf(caller.user);
    const iat = Math.floor(Date.now() / 1000) - (broken === 'expired' ? TOKEN_LIFETIME_S * 2 : 0);
    const claims: Record<string, unknown> = {
      iss: broken === 'issuer' ? 'https://other-portal.example' : url,
      aud: broken === 'audience' ? 'another-app' : slug,
      sub: user.email,
      user_id: broken === 'bad-user-id' ? 'user-1' : user.userId,
      iat,
      exp: iat + TOKEN_LIFETIME_S,
      jti: crypto.randomUUID(),
      name: user.name,
      email: user.email,
      groups: user.groups,
      app_role: user.role,
      auth_method: caller.tokenId ? 'api_token' : 'session',
      ...(caller.tokenId ? { token_id: caller.tokenId, actor_label: `script of ${user.email}` } : {}),
      ...(caller.sessionExp !== undefined ? { session_exp: caller.sessionExp } : {}),
      ...over,
    };
    if (broken === 'no-exp') delete claims.exp;
    if (broken === 'no-sub') delete claims.sub;
    if (broken === 'no-iat') delete claims.iat;
    if (broken === 'no-user-id') delete claims.user_id;

    const active = keys[keys.length - 1];
    const alg = broken === 'alg-none' ? 'none' : broken === 'hs256' ? 'HS256' : 'RS256';
    const stranger = broken === 'unknown-key' || broken === 'forged' ? newKey() : undefined;
    const kid = broken === 'unknown-key' ? stranger!.kid : active.kid;
    const text = `${b64u(JSON.stringify({ alg, typ: 'JWT', kid }))}.${b64u(JSON.stringify(claims))}`;
    if (alg === 'none') return `${text}.`;
    // The old trick: a check that takes the algorithm from the token would use the public key as a shared secret.
    if (alg === 'HS256') return `${text}.${crypto.createHmac('sha256', active.publicKey.export({ type: 'spki', format: 'pem' })).update(text).digest('base64url')}`;
    return `${text}.${b64u(crypto.sign('sha256', Buffer.from(text), (stranger ?? active).privateKey))}`;
  }

  // --- who is asking ------------------------------------------------------------------------------------------

  function login(user: string): string {
    userOf(user);
    const id = b64u(crypto.randomBytes(24));
    sessions.set(id, { user, endsAt: Date.now() + sessionMs });
    return `${COOKIE}=${id}`;
  }
  function sessionIdOf(req: http.IncomingMessage): string | undefined {
    for (const pair of (req.headers.cookie ?? '').split(';')) {
      const [name, value] = pair.trim().split('=');
      if (name === COOKIE) return value;
    }
    return undefined;
  }
  function callerOf(req: http.IncomingMessage): (Caller & { session?: string }) | undefined {
    const auth = req.headers.authorization;
    if (auth?.startsWith(`Bearer ${PAT}`)) {
      const t = tokens.get(auth.slice('Bearer '.length));
      return t && { user: t.user, tokenId: t.id };
    }
    const id = sessionIdOf(req);
    const s = id === undefined ? undefined : sessions.get(id);
    if (!s || Date.now() >= s.endsAt) return undefined;
    return { user: s.user, sessionExp: Math.floor(s.endsAt / 1000), session: id };
  }

  function closePairs(which: (p: Pair) => boolean, code: number, reason: string) {
    for (const p of [...pairs]) {
      if (!which(p)) continue;
      pairs.delete(p);
      closeWith(p.browser, code, reason);
      closeWith(p.app, code, reason);
    }
  }
  function endSessions(which: (id: string, s: { user: string; endsAt: number }) => boolean) {
    for (const [id, s] of sessions) {
      if (!which(id, s)) continue;
      sessions.delete(id);
      closePairs((p) => p.session === id, 4401, 'session ended');
    }
  }

  // --- passing requests on ------------------------------------------------------------------------------------

  /** The office's address for a path under the prefix, with the token in it only for the `url` fault. */
  function targetUrl(reqUrl: string, caller: Caller): URL {
    const to = new URL((keepPrefix ? prefix : '') + reqUrl.slice(prefix.length), target);
    if (fault === 'url') to.searchParams.set('access_token', mintFor(caller));
    return to;
  }
  function targetHeaders(req: http.IncomingMessage, caller: Caller): Record<string, string | string[]> {
    const headers: Record<string, string | string[]> = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (value === undefined || DROPPED.has(name) || name.startsWith('x-forwarded-') || name.startsWith('sec-websocket-')) continue;
      headers[name] = value;
    }
    if (fault !== 'missing' && fault !== 'url') headers.authorization = `Bearer ${mintFor(caller, fault)}`;
    headers['x-forwarded-user'] = userOf(caller.user).email;
    headers['x-forwarded-prefix'] = prefix;
    headers['x-forwarded-host'] = req.headers.host ?? '';
    headers['x-forwarded-proto'] = 'http';
    headers['x-forwarded-request-id'] = crypto.randomUUID();
    return headers;
  }

  function proxy(req: http.IncomingMessage, res: http.ServerResponse, caller: Caller) {
    const out = http.request(targetUrl(req.url ?? '/', caller), { method: req.method, headers: targetHeaders(req, caller) }, (answer) => {
      const headers = { ...answer.headers };
      delete headers.connection;
      delete headers['keep-alive'];
      delete headers['transfer-encoding'];
      res.writeHead(answer.statusCode ?? 502, headers);
      answer.on('error', () => res.destroy()).pipe(res);
    });
    out.on('error', () => {
      if (!res.headersSent) text(res, 502, 'The app cannot be reached.');
      else res.destroy();
    });
    res.on('close', () => out.destroy());
    req.pipe(out);
  }

  const browsers = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME });

  function upgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer) {
    socket.on('error', () => {});
    const refuse = (status: number) => socket.end(`HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (!path.startsWith(`${prefix}/`)) {
      outside.push(path);
      return refuse(404);
    }
    const caller = callerOf(req);
    if (!caller) return refuse(401);
    // A page of another site must not use this browser's sign-in; a script with a personal token has no Origin.
    const origin = req.headers.origin;
    if (origin === undefined ? !caller.tokenId : origin !== `http://${req.headers.host}`) return refuse(403);
    if (disabled.has(caller.user)) return refuse(403);
    if (Date.now() < downUntil) return refuse(502);

    const to = targetUrl(req.url ?? '/', caller);
    to.protocol = 'ws:';
    const app = new WebSocket(to, { headers: targetHeaders(req, caller) as Record<string, string>, maxPayload: MAX_FRAME, perMessageDeflate: false });
    let answered = false;
    const fail = (status: number) => {
      if (answered) return;
      answered = true;
      refuse(status);
    };
    app.on('error', () => fail(502));
    app.once('unexpected-response', (_req, res) => {
      const status = res.statusCode ?? 502;
      fail(status === 401 || status === 403 || status === 404 ? status : 502);
      app.terminate();
    });
    const gone = () => app.terminate();
    socket.once('close', gone);
    app.once('open', () => {
      if (answered || socket.destroyed) return app.terminate();
      answered = true;
      socket.off('close', gone);
      browsers.handleUpgrade(req, socket, head, (browser) => relay({ user: caller.user, session: caller.session, browser, app }));
    });
  }

  function relay(pair: Pair) {
    const { browser, app } = pair;
    pairs.add(pair);
    browser.on('error', () => {});
    app.on('message', (data, isBinary) => browser.readyState === WebSocket.OPEN && browser.send(data, { binary: isBinary }));
    browser.on('message', (data, isBinary) => app.readyState === WebSocket.OPEN && app.send(data, { binary: isBinary }));
    let answered = true;
    browser.on('pong', () => (answered = true));
    const pinger = setInterval(() => {
      if (!answered) return browser.terminate();
      answered = false;
      browser.ping();
    }, opts.pingMs ?? 5000);
    pinger.unref();
    const done = () => {
      clearInterval(pinger);
      pairs.delete(pair);
    };
    // A side that went without a goodbye: the browser is told the app dropped, the app that the browser left.
    app.on('close', (code, reason) => {
      done();
      closeWith(browser, code === 1006 ? 1011 : code, String(reason));
    });
    browser.on('close', (code, reason) => {
      done();
      closeWith(app, code === 1006 ? 1001 : code, String(reason));
    });
  }

  // --- the portal's own pages ---------------------------------------------------------------------------------

  const text = (res: http.ServerResponse, status: number, body: string) => {
    res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }).end(body);
  };
  const page = (res: http.ServerResponse, title: string, body: string) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(`<!DOCTYPE html><meta charset="utf-8"><title>${title}</title><h1>${title}</h1><p>Never use this in production.</p>${body}`);
  };
  const go = (res: http.ServerResponse, location: string, cookie?: string) => {
    res.writeHead(302, { location, 'cache-control': 'no-store', ...(cookie ? { 'set-cookie': cookie } : {}) }).end();
  };
  const loginPage = (res: http.ServerResponse) =>
    page(res, 'Pretend portal sign-in', `<ul>${Object.entries(users).map(([key, u]) => `<li><a href="/login?as=${encodeURIComponent(key)}">Sign in as ${escapeHtml(u.name)}</a></li>`).join('')}</ul>`);

  function signedOut(res: http.ServerResponse) {
    if (expiredAnswer === 'page') return loginPage(res);
    if (expiredAnswer === '401') return text(res, 401, 'Sign in first.');
    go(res, expiredAnswer === 'other-site' ? 'https://sign-in.example/authorize' : '/login');
  }

  /** The test controls over HTTP, for a browser run against the command-line portal. True when it was one. */
  function control(q: URL, res: http.ServerResponse): boolean {
    const name = /^\/pretend\/([a-z-]+)$/.exec(q.pathname)?.[1];
    if (!name) return false;
    const as = q.searchParams.get('as') ?? '';
    const value = q.searchParams.get('value') ?? '';
    const needsUser = ['end-session', 'role', 'disable', 'enable'].includes(name);
    if (needsUser && !Object.hasOwn(users, as)) {
      text(res, 400, 'unknown pretend user');
      return true;
    }
    if (name === 'end-session') portal.endSession(as);
    else if (name === 'role') portal.setRole(as, value);
    else if (name === 'disable' || name === 'enable') portal.setDisabled(as, name === 'disable');
    else if (name === 'restart') portal.restart(Number(value) || 0);
    else if (name === 'drop-app') portal.dropApp();
    else if (name === 'session-seconds' && Number(value) > 0) portal.setSessionMs(Number(value) * 1000);
    else if (name === 'keep-prefix') portal.setKeepPrefix(value !== '0');
    else if (name === 'keys-down') portal.setKeysDown(value !== '0');
    else if (name === 'expired-answer' && (EXPIRED_ANSWERS as readonly string[]).includes(value)) portal.setExpiredAnswer(value as ExpiredAnswer);
    else if (name === 'fault' && (value === '' || (TOKEN_FAULTS as readonly string[]).includes(value))) portal.setFault((value || undefined) as TokenFault | undefined);
    else if (name === 'outside') {
      text(res, 200, JSON.stringify(outside));
      return true;
    } else {
      text(res, 400, 'unknown control or value');
      return true;
    }
    text(res, 200, 'ok');
    return true;
  }

  const server = http.createServer((req, res) => {
    const q = new URL(req.url ?? '/', 'http://x');
    if (q.pathname === '/.well-known/jwks.json') {
      keyRequests++;
      if (keysDown) return text(res, 503, 'pretend portal is down');
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ keys: keys.filter((k) => k.published).map((k) => ({ ...k.publicKey.export({ format: 'jwk' }), kid: k.kid, alg: 'RS256', use: 'sig' })) }));
    }
    if (q.pathname === prefix || q.pathname.startsWith(`${prefix}/`)) {
      const caller = callerOf(req);
      if (!caller) return signedOut(res);
      if (disabled.has(caller.user)) return text(res, 403, 'You have no access to this app.');
      if (Date.now() < downUntil) return text(res, 502, 'The portal is restarting.');
      return proxy(req, res, caller);
    }
    if (q.pathname === '/login') {
      const as = q.searchParams.get('as');
      if (as === null) return loginPage(res);
      if (!Object.hasOwn(users, as)) return text(res, 400, 'unknown pretend user');
      return go(res, `${prefix}/`, `${login(as)}; Path=/; HttpOnly; SameSite=Lax`);
    }
    if (q.pathname === '/sign-out') {
      const id = sessionIdOf(req);
      endSessions((sid) => sid === id);
      return go(res, '/', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    }
    if (q.pathname === '/') {
      return page(res, 'Pretend portal for testing', `<ul><li><a href="${prefix}/">Open the app</a></li><li><a href="/login">Sign in</a></li><li><a href="/sign-out">Sign out</a></li></ul>`);
    }
    if (control(q, res)) return;
    outside.push(q.pathname);
    text(res, 404, 'not found');
  });
  server.on('upgrade', upgrade);

  const sweep = setInterval(() => endSessions((_id, s) => Date.now() >= s.endsAt), 250);
  sweep.unref();

  const portal: FakePortal = {
    get url() {
      return url;
    },
    get jwksUrl() {
      return `${url}/.well-known/jwks.json`;
    },
    slug,
    prefix,
    get keyRequests() {
      return keyRequests;
    },
    outside,
    setTarget: (to) => {
      target = to;
    },
    setKeepPrefix: (keep) => {
      keepPrefix = keep;
    },
    login,
    personalToken: (user) => {
      userOf(user);
      const token = PAT + b64u(crypto.randomBytes(24));
      tokens.set(token, { user, id: crypto.randomUUID() });
      return token;
    },
    mint: (user, broken, claims) => mintFor({ user, sessionExp: Math.floor((Date.now() + sessionMs) / 1000) }, broken, claims),
    setFault: (f) => {
      fault = f;
    },
    endSession: (user) => endSessions((_id, s) => s.user === user),
    setRole: (user, role) => {
      userOf(user).role = role;
      closePairs((p) => p.user === user, 4403, 'access changed');
    },
    setDisabled: (user, off) => {
      if (off) disabled.add(user);
      else disabled.delete(user);
      if (off) closePairs((p) => p.user === user, 4403, 'access changed');
    },
    restart: (downMs = 0) => {
      downUntil = Date.now() + downMs;
      closePairs(() => true, 1012, 'portal restarting');
    },
    dropApp: () => {
      for (const p of [...pairs]) p.app.terminate();
    },
    setSessionMs: (ms) => {
      sessionMs = ms;
    },
    setExpiredAnswer: (answer) => {
      expiredAnswer = answer;
    },
    rotateKey: ({ publish = true } = {}) => {
      keys = [...keys, newKey(publish)];
    },
    publishKeys: () => {
      for (const k of keys) k.published = true;
    },
    setKeysDown: (down) => {
      keysDown = down;
    },
    close: () =>
      new Promise<void>((done) => {
        clearInterval(sweep);
        for (const p of [...pairs]) {
          p.browser.terminate();
          p.app.terminate();
        }
        server.closeAllConnections();
        server.close(() => done());
      }),
  };

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, '127.0.0.1', () => {
      url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      resolve(portal);
    });
  });
}

// --- CLI ------------------------------------------------------------------------------------------------------

async function main() {
  const args = process.argv.slice(2);
  let port = 3400;
  let target = 'http://127.0.0.1:3321';
  let slug = 'office';
  let keepPrefix = true;
  let sessionMinutes = 480;
  const fail = (why: string): never => {
    console.error(`fake-portal: ${why}`);
    process.exit(2);
  };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--port') port = Number(args[++i]);
    else if (args[i] === '--target') target = String(args[++i]);
    else if (args[i] === '--slug') slug = String(args[++i]);
    else if (args[i] === '--strip-prefix') keepPrefix = false;
    else if (args[i] === '--session-minutes') sessionMinutes = Number(args[++i]);
    else fail(`unknown argument ${args[i]}`);
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) fail('--port must be a whole number from 1 to 65535');
  if (!/^http:\/\/[^/]+$/.test(target)) fail('--target must be like http://127.0.0.1:3321, with no path');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) fail('--slug must be lower-case letters, digits and dashes');
  if (!(sessionMinutes > 0)) fail('--session-minutes must be more than 0');
  const portal = await startFakePortal({ port, target, slug, keepPrefix, sessionMs: sessionMinutes * 60_000 });
  console.log('PRETEND portal for testing — never use in production');
  console.log(`open: ${portal.url}/ (127.0.0.1 only), the app at ${portal.url}${portal.prefix}/`);
  console.log(`passes on to: ${target}${keepPrefix ? portal.prefix : ''}/`);
  console.log(`sign in: ${portal.url}/login?as=${Object.keys(PORTAL_USERS).join(' | ')}`);
  console.log(`personal token (Alex, for scripts): ${portal.personalToken('alex')}`);
  console.log('controls: /pretend/end-session?as=alex  /pretend/role?as=alex&value=admin  /pretend/disable?as=alex  /pretend/enable?as=alex');
  console.log('          /pretend/restart?value=<ms down>  /pretend/drop-app  /pretend/session-seconds?value=700  /pretend/keep-prefix?value=0');
  console.log(`          /pretend/keys-down?value=1  /pretend/outside  /pretend/expired-answer?value=${EXPIRED_ANSWERS.join('|')}`);
  console.log(`          /pretend/fault?value=${TOKEN_FAULTS.join('|')} (empty = good tokens)`);
  console.log('server settings:');
  console.log(`  SIGN_IN=portal SHYFT_PORTAL_ISSUER=${portal.url} SHYFT_PORTAL_JWKS_URL=${portal.jwksUrl} SHYFT_APP_AUD=${slug}`);
  const stop = () => void portal.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();
