// A PRETEND OpenID Connect sign-in provider, for tests and try ports only. Never use it in production.
//
//   npm run fake-issuer -- --port 3399 --redirect http://localhost:3321/auth/callback
//
// It answers discovery, /authorize, /token and /jwks the way a strict provider does (client id and secret, exact
// redirect URI, PKCE S256, one-use codes, RS256 id_tokens) so the office's sign-in checks run against something that
// refuses what a real provider refuses. /authorize shows a page with one link per pretend user; tests skip the page
// with `?as=<user key>`. It binds 127.0.0.1 only, uses node:http and node:crypto only, and lives in tools/, which the
// image leaves out.
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';

export interface FakeUser {
  /** The label on the pretend page ("Sign in as <label>"). */
  label: string;
  sub: string;
  name?: string;
  preferred_username?: string;
  email?: string;
}

export interface FakeIssuerOptions {
  /** 0 or unset = any free port. */
  port?: number;
  clientId?: string;
  clientSecret?: string;
  /** Exact redirect URIs the client may use. */
  redirectUris: string[];
  users?: Record<string, FakeUser>;
  /** `hashed`: every subject is a 64-character hex hash instead of the user's UUID (a provider set to hashed ids). */
  subjectMode?: 'uuid' | 'hashed';
  /** Shifts iat, nbf and exp of issued id_tokens by this many seconds (a provider whose clock is off). */
  clockOffsetS?: number;
}

export interface FakeIssuer {
  /** The issuer URL, exactly as it names itself: http://127.0.0.1:<port> (no trailing slash). */
  url: string;
  /** How many codes /authorize has handed out. */
  readonly codesIssued: number;
  setClockOffset(seconds: number): void;
  /** While down, discovery answers 503 (a provider that cannot be reached). */
  setDown(down: boolean): void;
  /** While silent, discovery is taken in and never answered (a provider that accepts the connection and says nothing). `close()` still finishes. */
  setSilent(silent: boolean): void;
  close(): Promise<void>;
}

/** The pretend users. Sam's id has upper-case hex on purpose (the office lower-cases ids). */
export const DEFAULT_USERS: Record<string, FakeUser> = {
  alex: { label: 'Alex', sub: '0d1f5c3e-6a2b-4c8d-9e7f-1a2b3c4d5e6f', name: 'Alex Rivera', preferred_username: 'alex', email: 'alex.rivera@example.com' },
  sam: { label: 'Sam', sub: '7A9B2C4D-1E3F-4A5B-8C6D-0E1F2A3B4C5D', name: 'Sam Chen', preferred_username: 'sam', email: 'sam.chen@example.com' },
  noname: { label: 'someone with no name claims', sub: 'c3d4e5f6-0a1b-4c2d-8e3f-4a5b6c7d8e9f', email: 'no.name@example.com' },
  hashed: {
    label: 'a non-UUID subject',
    sub: crypto.createHash('sha256').update('pretend-hashed-subject').digest('hex'),
    name: 'Hashed Subject',
    preferred_username: 'hashed',
    email: 'hashed@example.com',
  },
};

interface PendingCode {
  clientId: string;
  redirectUri: string;
  challenge: string;
  nonce?: string;
  userKey: string;
  expiresAt: number;
}

const CODE_LIFETIME_MS = 60_000;
const TOKEN_LIFETIME_S = 300;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url');

function readBody(req: http.IncomingMessage, limit = 16 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function startFakeIssuer(opts: FakeIssuerOptions): Promise<FakeIssuer> {
  const clientId = opts.clientId ?? 'office';
  const clientSecret = opts.clientSecret ?? 'pretend-secret';
  const users = opts.users ?? DEFAULT_USERS;
  let clockOffsetS = opts.clockOffsetS ?? 0;
  let down = false;
  let silent = false;
  let codesIssued = 0;
  const codes = new Map<string, PendingCode>();
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = b64u(crypto.randomBytes(8));
  let url = '';

  const subjectOf = (key: string, user: FakeUser) =>
    opts.subjectMode === 'hashed' ? crypto.createHash('sha256').update(`subject:${key}`).digest('hex') : user.sub;

  function idToken(code: PendingCode): string {
    const user = users[code.userKey];
    const iat = Math.floor(Date.now() / 1000) + clockOffsetS;
    const claims: Record<string, unknown> = {
      iss: url,
      aud: clientId,
      sub: subjectOf(code.userKey, user),
      iat,
      nbf: iat,
      exp: iat + TOKEN_LIFETIME_S,
    };
    if (code.nonce !== undefined) claims.nonce = code.nonce;
    if (user.name !== undefined) claims.name = user.name;
    if (user.preferred_username !== undefined) claims.preferred_username = user.preferred_username;
    if (user.email !== undefined) claims.email = user.email;
    const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
    const body = b64u(JSON.stringify(claims));
    const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), privateKey);
    return `${head}.${body}.${b64u(sig)}`;
  }

  const json = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const text = (res: http.ServerResponse, status: number, body: string) => {
    res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(body);
  };

  function authorize(q: URLSearchParams, res: http.ServerResponse) {
    if (q.get('client_id') !== clientId) return text(res, 400, 'unknown client_id');
    const redirectUri = q.get('redirect_uri') ?? '';
    if (!opts.redirectUris.includes(redirectUri)) return text(res, 400, 'redirect_uri is not registered for this client');
    if (q.get('response_type') !== 'code') return text(res, 400, 'response_type must be code');
    if (q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge')) return text(res, 400, 'PKCE with S256 is required');
    const state = q.get('state');
    const back = new URL(redirectUri);
    if (state !== null) back.searchParams.set('state', state);

    if (q.get('deny') === '1') {
      back.searchParams.set('error', 'access_denied');
      res.writeHead(302, { location: back.href });
      return res.end();
    }
    const as = q.get('as');
    if (as === null) {
      const links = Object.entries(users).map(([key, u]) => {
        const p = new URLSearchParams(q);
        p.set('as', key);
        const label = key === 'hashed' ? 'Sign in with a non-UUID subject' : `Sign in as ${u.label}`;
        return `<li><a href="/authorize?${escapeHtml(p.toString())}">${escapeHtml(label)}</a></li>`;
      });
      const deny = new URLSearchParams(q);
      deny.set('deny', '1');
      links.push(`<li><a href="/authorize?${escapeHtml(deny.toString())}">Refuse (access denied)</a></li>`);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(
        `<!DOCTYPE html><meta charset="utf-8"><title>Pretend sign-in</title>` +
          `<h1>Pretend sign-in for testing</h1><p>Never use this in production.</p><ul>${links.join('')}</ul>`,
      );
    }
    if (!Object.hasOwn(users, as)) return text(res, 400, 'unknown pretend user');
    const code = b64u(crypto.randomBytes(24));
    codes.set(code, {
      clientId,
      redirectUri,
      challenge: q.get('code_challenge')!,
      nonce: q.get('nonce') ?? undefined,
      userKey: as,
      expiresAt: Date.now() + CODE_LIFETIME_MS,
    });
    codesIssued++;
    back.searchParams.set('code', code);
    res.writeHead(302, { location: back.href });
    res.end();
  }

  async function token(req: http.IncomingMessage, res: http.ServerResponse) {
    let form: URLSearchParams;
    try {
      form = new URLSearchParams(await readBody(req));
    } catch {
      return json(res, 400, { error: 'invalid_request' });
    }
    // Client authentication: client_secret_basic (form-encoded id:secret in Basic) or client_secret_post.
    let id = form.get('client_id');
    let secret = form.get('client_secret');
    const auth = req.headers.authorization;
    if (auth?.startsWith('Basic ')) {
      const decoded = Buffer.from(auth.slice(6), 'base64').toString('utf8');
      const at = decoded.indexOf(':');
      if (at > 0) {
        try {
          id = decodeURIComponent(decoded.slice(0, at).replace(/\+/g, ' '));
          secret = decodeURIComponent(decoded.slice(at + 1).replace(/\+/g, ' '));
        } catch {
          id = secret = null;
        }
      }
    }
    if (id !== clientId || secret !== clientSecret) return json(res, 401, { error: 'invalid_client' });
    if (form.get('grant_type') !== 'authorization_code') return json(res, 400, { error: 'unsupported_grant_type' });
    const codeValue = form.get('code') ?? '';
    const code = codes.get(codeValue);
    if (!code || code.expiresAt < Date.now()) {
      codes.delete(codeValue);
      return json(res, 400, { error: 'invalid_grant' });
    }
    if (form.get('redirect_uri') !== code.redirectUri) return json(res, 400, { error: 'invalid_grant' });
    const verifier = form.get('code_verifier') ?? '';
    if (b64u(crypto.createHash('sha256').update(verifier).digest()) !== code.challenge) return json(res, 400, { error: 'invalid_grant' });
    codes.delete(codeValue);
    json(res, 200, {
      access_token: b64u(crypto.randomBytes(24)),
      token_type: 'Bearer',
      expires_in: TOKEN_LIFETIME_S,
      id_token: idToken(code),
    });
  }

  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && u.pathname === '/.well-known/openid-configuration') {
      if (silent) return; // never answered; close() ends the connection
      if (down) return text(res, 503, 'pretend provider is down');
      return json(res, 200, {
        issuer: url,
        authorization_endpoint: `${url}/authorize`,
        token_endpoint: `${url}/token`,
        jwks_uri: `${url}/jwks`,
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        grant_types_supported: ['authorization_code'],
        scopes_supported: ['openid', 'profile', 'email'],
        token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
        code_challenge_methods_supported: ['S256'],
        id_token_signing_alg_values_supported: ['RS256'],
      });
    }
    if (req.method === 'GET' && u.pathname === '/jwks') {
      const jwk = publicKey.export({ format: 'jwk' });
      return json(res, 200, { keys: [{ ...jwk, kid, alg: 'RS256', use: 'sig' }] });
    }
    if (req.method === 'GET' && u.pathname === '/authorize') return authorize(u.searchParams, res);
    if (req.method === 'POST' && u.pathname === '/token') {
      void token(req, res);
      return;
    }
    text(res, 404, 'not found');
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, '127.0.0.1', () => {
      url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      resolve({
        url,
        get codesIssued() {
          return codesIssued;
        },
        setClockOffset: (s) => {
          clockOffsetS = s;
        },
        setDown: (d) => {
          down = d;
        },
        setSilent: (s) => {
          silent = s;
        },
        close: () =>
          new Promise<void>((done) => {
            server.closeAllConnections();
            server.close(() => done());
          }),
      });
    });
  });
}

// --- CLI ------------------------------------------------------------------------------------------------------

async function main() {
  const args = process.argv.slice(2);
  let port = 3399;
  const redirects: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--port') port = Number(args[++i]);
    else if (args[i] === '--redirect') redirects.push(String(args[++i]));
    else {
      console.error(`fake-issuer: unknown argument ${args[i]}`);
      process.exit(2);
    }
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('fake-issuer: --port must be a whole number from 1 to 65535');
    process.exit(2);
  }
  if (redirects.length === 0) redirects.push('http://localhost:3321/auth/callback');
  const issuer = await startFakeIssuer({ port, redirectUris: redirects });
  const publicUrl = new URL(redirects[0]).origin;
  console.log('PRETEND sign-in for testing — never use in production');
  console.log(`issuer: ${issuer.url} (127.0.0.1 only)`);
  console.log('client id: office   client secret: pretend-secret');
  console.log(`redirect URIs: ${redirects.join(', ')}`);
  console.log('server settings:');
  console.log(
    `  SIGN_IN=oidc OIDC_ISSUER_URL=${issuer.url} OIDC_CLIENT_ID=office OIDC_CLIENT_SECRET=pretend-secret ` +
      `SESSION_SECRET=$(openssl rand -hex 32) PUBLIC_URL=${publicUrl}`,
  );
  const stop = () => void issuer.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();
