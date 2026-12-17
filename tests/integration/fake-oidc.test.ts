// The pretend sign-in provider (tools/fake-oidc.ts) that the sign-in tests and try ports use. It is dev/test only;
// these tests prove it behaves like a strict OpenID Connect provider, so the office's checks are tested against
// something that refuses what a real one refuses.
import crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { startFakeIssuer, type FakeIssuer } from '../../tools/fake-oidc';

const REDIRECT = 'http://localhost:3999/auth/callback';
let issuer: FakeIssuer | undefined;
afterEach(async () => {
  await issuer?.close();
  issuer = undefined;
});

const b64u = (b: Buffer) => b.toString('base64url');
const pkce = () => {
  const verifier = b64u(crypto.randomBytes(32));
  return { verifier, challenge: b64u(crypto.createHash('sha256').update(verifier).digest()) };
};

function authorizeUrl(iss: FakeIssuer, over: Record<string, string> = {}, challenge = 'x'.repeat(43)) {
  const q = new URLSearchParams({
    client_id: 'office',
    redirect_uri: REDIRECT,
    response_type: 'code',
    scope: 'openid profile',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'st-1',
    nonce: 'n-1',
    ...over,
  });
  return `${iss.url}/authorize?${q}`;
}

async function codeFor(iss: FakeIssuer, user: string, challenge: string, nonce = 'n-1') {
  const res = await fetch(authorizeUrl(iss, { as: user, nonce }, challenge), { redirect: 'manual' });
  expect(res.status).toBe(302);
  const loc = new URL(res.headers.get('location')!);
  return loc.searchParams.get('code')!;
}

function tokenRequest(iss: FakeIssuer, form: Record<string, string>, basic?: string) {
  return fetch(`${iss.url}/token`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      ...(basic ? { authorization: `Basic ${Buffer.from(basic).toString('base64')}` } : {}),
    },
    body: new URLSearchParams(form).toString(),
  });
}

const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

describe('pretend sign-in provider', () => {
  it('publishes discovery metadata naming itself exactly, S256 and RS256, without the iss-parameter flag', async () => {
    issuer = await startFakeIssuer({ redirectUris: [REDIRECT] });
    expect(issuer.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const meta = await (await fetch(`${issuer.url}/.well-known/openid-configuration`)).json();
    expect(meta.issuer).toBe(issuer.url);
    expect(meta.authorization_endpoint).toBe(`${issuer.url}/authorize`);
    expect(meta.token_endpoint).toBe(`${issuer.url}/token`);
    expect(meta.jwks_uri).toBe(`${issuer.url}/jwks`);
    expect(meta.code_challenge_methods_supported).toEqual(['S256']);
    expect(meta.id_token_signing_alg_values_supported).toEqual(['RS256']);
    expect(meta).not.toHaveProperty('authorization_response_iss_parameter_supported');
  });

  it('redirects back with a code and the state for a test user, and refuses an unknown redirect URI or client', async () => {
    issuer = await startFakeIssuer({ redirectUris: [REDIRECT] });
    const ok = await fetch(authorizeUrl(issuer, { as: 'alex' }), { redirect: 'manual' });
    expect(ok.status).toBe(302);
    const loc = new URL(ok.headers.get('location')!);
    expect(`${loc.origin}${loc.pathname}`).toBe(REDIRECT);
    expect(loc.searchParams.get('state')).toBe('st-1');
    expect(loc.searchParams.get('code')).toBeTruthy();
    expect(issuer.codesIssued).toBe(1);

    const badRedirect = await fetch(authorizeUrl(issuer, { as: 'alex', redirect_uri: 'http://evil.example/cb' }), { redirect: 'manual' });
    expect(badRedirect.status).toBe(400);
    expect(badRedirect.headers.get('location')).toBeNull();
    const badClient = await fetch(authorizeUrl(issuer, { as: 'alex', client_id: 'other' }), { redirect: 'manual' });
    expect(badClient.status).toBe(400);
    const plain = await fetch(authorizeUrl(issuer, { as: 'alex', code_challenge_method: 'plain' }), { redirect: 'manual' });
    expect(plain.status).toBe(400);
    expect(issuer.codesIssued).toBe(1);
  });

  it('shows a page with one link per user, a non-UUID subject and a refusal, which answers access_denied', async () => {
    issuer = await startFakeIssuer({ redirectUris: [REDIRECT] });
    const page = await (await fetch(authorizeUrl(issuer))).text();
    expect(page).toContain('Sign in as Alex');
    expect(page).toContain('Sign in as Sam');
    expect(page).toContain('Sign in with a non-UUID subject');
    expect(page).toContain('Refuse (access denied)');
    const refuse = await fetch(authorizeUrl(issuer, { deny: '1' }), { redirect: 'manual' });
    const loc = new URL(refuse.headers.get('location')!);
    expect(loc.searchParams.get('error')).toBe('access_denied');
    expect(loc.searchParams.get('state')).toBe('st-1');
  });

  it('exchanges a code once, with the right secret (post or basic) and PKCE verifier, for a signed id_token', async () => {
    issuer = await startFakeIssuer({ redirectUris: [REDIRECT] });
    const { verifier, challenge } = pkce();
    const code = await codeFor(issuer, 'alex', challenge, 'nonce-abc');
    const form = { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier };

    const wrongSecret = await tokenRequest(issuer, { ...form, client_id: 'office', client_secret: 'nope' });
    expect(wrongSecret.status).toBe(401);
    const wrongVerifier = await tokenRequest(issuer, { ...form, code_verifier: b64u(crypto.randomBytes(32)) }, 'office:pretend-secret');
    expect(wrongVerifier.status).toBe(400);
    const wrongRedirect = await tokenRequest(issuer, { ...form, redirect_uri: 'http://localhost:1/x' }, 'office:pretend-secret');
    expect(wrongRedirect.status).toBe(400);

    // The failed tries above did not use the code up (a real provider may; this one checks before spending it).
    const ok = await tokenRequest(issuer, form, 'office:pretend-secret');
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.token_type).toBe('Bearer');
    expect(body.access_token).toBeTruthy();
    const [h, p, s] = String(body.id_token).split('.');
    const header = decode(h);
    const claims = decode(p);
    expect(header.alg).toBe('RS256');
    expect(claims.iss).toBe(issuer.url);
    expect(claims.aud).toBe('office');
    expect(claims.nonce).toBe('nonce-abc');
    expect(claims.sub).toBe('0d1f5c3e-6a2b-4c8d-9e7f-1a2b3c4d5e6f');
    expect(claims.name).toBe('Alex Rivera');
    expect(claims.email).toContain('@');
    expect(claims.exp).toBeGreaterThan(claims.iat);

    const jwks = await (await fetch(`${issuer.url}/jwks`)).json();
    const jwk = jwks.keys.find((k: { kid: string }) => k.kid === header.kid);
    const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    expect(crypto.verify('sha256', Buffer.from(`${h}.${p}`), key, Buffer.from(s, 'base64url'))).toBe(true);

    const replay = await tokenRequest(issuer, { ...form, client_id: 'office', client_secret: 'pretend-secret' });
    expect(replay.status).toBe(400);
    expect((await replay.json()).error).toBe('invalid_grant');
  });

  it('accepts client_secret_post too', async () => {
    issuer = await startFakeIssuer({ redirectUris: [REDIRECT] });
    const { verifier, challenge } = pkce();
    const code = await codeFor(issuer, 'sam', challenge);
    const res = await tokenRequest(issuer, {
      grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: 'office', client_secret: 'pretend-secret',
    });
    expect(res.status).toBe(200);
    const claims = decode((await res.json()).id_token.split('.')[1]);
    expect(claims.sub).toMatch(/[A-F]/); // Sam's id has upper-case hex on purpose
  });

  it('can shift token times, hash subjects, leave out names and pretend to be down', async () => {
    issuer = await startFakeIssuer({ redirectUris: [REDIRECT], subjectMode: 'hashed', clockOffsetS: 60 });
    const { verifier, challenge } = pkce();
    const code = await codeFor(issuer, 'alex', challenge);
    const res = await tokenRequest(issuer, { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier }, 'office:pretend-secret');
    const claims = decode((await res.json()).id_token.split('.')[1]);
    expect(claims.sub).toMatch(/^[0-9a-f]{64}$/);
    expect(claims.iat - Math.floor(Date.now() / 1000)).toBeGreaterThanOrEqual(58);
    expect(claims.nbf).toBe(claims.iat);

    issuer.setClockOffset(0);
    const p2 = pkce();
    const code2 = await codeFor(issuer, 'noname', p2.challenge);
    const res2 = await tokenRequest(issuer, { grant_type: 'authorization_code', code: code2, redirect_uri: REDIRECT, code_verifier: p2.verifier }, 'office:pretend-secret');
    const c2 = decode((await res2.json()).id_token.split('.')[1]);
    expect(c2).not.toHaveProperty('name');
    expect(c2).not.toHaveProperty('preferred_username');

    issuer.setDown(true);
    expect((await fetch(`${issuer.url}/.well-known/openid-configuration`)).status).toBe(503);
    issuer.setDown(false);
    expect((await fetch(`${issuer.url}/.well-known/openid-configuration`)).status).toBe(200);
  });
});
