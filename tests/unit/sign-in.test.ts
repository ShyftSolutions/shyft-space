import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  accountName,
  clearFlowCookie,
  clearNoteCookie,
  clearSessionCookie,
  COOKIE_MAX_AGE_S,
  cookieNames,
  FLOW_MS,
  isOpenPath,
  meAnswer,
  newSession,
  noteOf,
  open,
  openFlow,
  openSession,
  parseCookieHeader,
  parseSignIn,
  seal,
  sealFlow,
  sealSession,
  SESSION_MS,
  setFlowCookie,
  setNoteCookie,
  setSessionCookie,
  SIGNED_OUT_CLOSE,
} from '../../server/sign-in';

const SECRET = 'a'.repeat(32);
const OTHER = 'b'.repeat(32);
const ALEX = '0d1f5c3e-6a2b-4c8d-9e7f-1a2b3c4d5e6f';

const fullEnv = {
  SIGN_IN: 'oidc',
  OIDC_ISSUER_URL: 'https://auth.example/application/o/office/',
  OIDC_CLIENT_ID: 'office',
  OIDC_CLIENT_SECRET: 'client-secret-value',
  SESSION_SECRET: 's'.repeat(40),
};
const PUBLIC = 'https://office.example/';

describe('sealed cookies', () => {
  it('round-trips a payload under its purpose', () => {
    const value = seal('session', { v: 1, x: 'y' }, SECRET);
    expect(open('session', value, SECRET)).toEqual({ v: 1, x: 'y' });
  });

  it('refuses a tampered payload or MAC, another secret, the other purpose, oversize and malformed values', () => {
    const value = seal('session', { v: 1, x: 'y' }, SECRET);
    const [payload, mac] = value.split('.');
    const otherPayload = Buffer.from(JSON.stringify({ v: 1, x: 'z' })).toString('base64url');
    expect(open('session', `${otherPayload}.${mac}`, SECRET)).toBeNull();
    const flipped = mac.slice(0, -2) + (mac.at(-2) === 'A' ? 'B' : 'A') + mac.at(-1);
    expect(open('session', `${payload}.${flipped}`, SECRET)).toBeNull();
    expect(open('session', value, OTHER)).toBeNull();
    expect(open('flow', value, SECRET)).toBeNull();
    expect(open('session', seal('flow', { v: 1 }, SECRET), SECRET)).toBeNull();
    expect(open('session', seal('session', { v: 1, pad: 'x'.repeat(4000) }, SECRET), SECRET)).toBeNull();
    for (const bad of ['', '.', 'abc', 'a.b.c', `${payload}.`, `.${mac}`, `${payload}!.${mac}`, `${payload}.${mac}=`]) {
      expect(open('session', bad, SECRET)).toBeNull();
    }
    // Valid MAC over something that is not JSON, or JSON with the wrong version.
    const macOf = (part: string) => crypto.createHmac('sha256', SECRET).update(`session.${part}`).digest('base64url');
    const notJson = Buffer.from('not json').toString('base64url');
    expect(open('session', `${notJson}.${macOf(notJson)}`, SECRET)).toBeNull();
    const v2 = Buffer.from(JSON.stringify({ v: 2 })).toString('base64url');
    expect(open('session', `${v2}.${macOf(v2)}`, SECRET)).toBeNull();
    const arr = Buffer.from(JSON.stringify([1])).toString('base64url');
    expect(open('session', `${arr}.${macOf(arr)}`, SECRET)).toBeNull();
  });

  it('leaves expiry to the caller: an expired session still opens', () => {
    const s = newSession(ALEX.toUpperCase(), 'Alex', 0);
    expect(s.sub).toBe(ALEX);
    expect(s.exp).toBe(SESSION_MS);
    expect(s.sid).toMatch(/^[0-9a-f]{32}$/);
    const opened = openSession(sealSession(s, SECRET), SECRET);
    expect(opened).toEqual(s);
  });

  it('checks the session and flow shapes', () => {
    expect(openSession(seal('session', { v: 1, sub: 'not-a-uuid', name: 'x', sid: 'a'.repeat(32), iat: 0, exp: 1 }, SECRET), SECRET)).toBeNull();
    expect(openSession(seal('session', { v: 1, sub: ALEX, name: 5, sid: 'a'.repeat(32), iat: 0, exp: 1 }, SECRET), SECRET)).toBeNull();
    const flow = { v: 1 as const, state: 's', nonce: 'n', verifier: 'v', exp: FLOW_MS };
    expect(openFlow(sealFlow(flow, SECRET), SECRET)).toEqual(flow);
    expect(openSession(sealFlow(flow, SECRET), SECRET)).toBeNull();
    expect(openFlow(seal('flow', { v: 1, state: 's' }, SECRET), SECRET)).toBeNull();
  });

  it('clamps the name in a new session', () => {
    const s = newSession(ALEX, `  Al\u0000ex\n${'z'.repeat(100)}`, 1000);
    expect(s.name.startsWith('Alex')).toBe(true);
    expect([...s.name].length).toBe(64);
    expect(s.iat).toBe(1000);
  });
});

describe('sign-in settings', () => {
  it('is off when unset, empty or off, and then ignores the OIDC settings', () => {
    for (const v of [undefined, '', 'off', ' OFF ', 'Off']) {
      expect(parseSignIn({ SIGN_IN: v }, undefined)).toEqual({ errors: [] });
      expect(parseSignIn({ ...fullEnv, SIGN_IN: v, SESSION_SECRET: 'short', OIDC_ISSUER_URL: 'nonsense' }, undefined)).toEqual({ errors: [] });
    }
  });

  it('reads a full oidc set', () => {
    const r = parseSignIn({ ...fullEnv, SIGN_IN: ' OIDC ' }, PUBLIC);
    expect(r.errors).toEqual([]);
    expect(r.signIn).toEqual({
      mode: 'oidc',
      issuerUrl: 'https://auth.example/application/o/office/',
      clientId: 'office',
      clientSecret: 'client-secret-value',
      sessionSecret: 's'.repeat(40),
      publicUrl: PUBLIC,
    });
  });

  it('refuses an unknown mode', () => {
    const r = parseSignIn({ SIGN_IN: 'saml' }, PUBLIC);
    expect(r.signIn).toBeUndefined();
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toContain('SIGN_IN');
  });

  it('names each missing or bad companion once, and never repeats a secret or URL value', () => {
    const cases: [Record<string, string | undefined>, string | undefined, string][] = [
      [{ OIDC_ISSUER_URL: undefined }, PUBLIC, 'OIDC_ISSUER_URL'],
      [{ OIDC_ISSUER_URL: 'not a url' }, PUBLIC, 'OIDC_ISSUER_URL'],
      [{ OIDC_ISSUER_URL: 'ftp://auth.example/' }, PUBLIC, 'OIDC_ISSUER_URL'],
      [{ OIDC_ISSUER_URL: 'http://auth.example/' }, PUBLIC, 'OIDC_ISSUER_URL'],
      [{ OIDC_ISSUER_URL: 'https://user:pw@auth.example/' }, PUBLIC, 'OIDC_ISSUER_URL'],
      [{ OIDC_ISSUER_URL: 'https://auth.example/?x=1' }, PUBLIC, 'OIDC_ISSUER_URL'],
      [{ OIDC_ISSUER_URL: 'https://auth.example/#x' }, PUBLIC, 'OIDC_ISSUER_URL'],
      [{ OIDC_CLIENT_ID: undefined }, PUBLIC, 'OIDC_CLIENT_ID'],
      [{ OIDC_CLIENT_ID: 'has space' }, PUBLIC, 'OIDC_CLIENT_ID'],
      [{ OIDC_CLIENT_ID: 'x'.repeat(201) }, PUBLIC, 'OIDC_CLIENT_ID'],
      [{ OIDC_CLIENT_SECRET: '' }, PUBLIC, 'OIDC_CLIENT_SECRET'],
      [{ SESSION_SECRET: undefined }, PUBLIC, 'SESSION_SECRET'],
      [{ SESSION_SECRET: 'x'.repeat(31) }, PUBLIC, 'SESSION_SECRET'],
      [{}, undefined, 'PUBLIC_URL'],
      [{}, 'http://office.example/', 'PUBLIC_URL'],
    ];
    for (const [over, pub, name] of cases) {
      const env = { ...fullEnv, ...over };
      const r = parseSignIn(env, pub);
      expect(r.signIn, name).toBeUndefined();
      expect(r.errors, JSON.stringify(over)).toHaveLength(1);
      expect(r.errors[0]).toContain(name);
      for (const value of Object.values(env)) {
        if (value && value.length > 6 && value !== 'oidc') expect(r.errors[0]).not.toContain(value);
      }
      if (pub) expect(r.errors[0]).not.toContain(pub);
    }
  });

  it('does not ask for PUBLIC_URL again when it was given but refused elsewhere', () => {
    expect(parseSignIn({ ...fullEnv, PUBLIC_URL: 'nonsense' }, undefined)).toEqual({ errors: [] });
  });

  it('reports every missing companion together', () => {
    const r = parseSignIn({ SIGN_IN: 'oidc' }, PUBLIC);
    expect(r.errors).toHaveLength(4);
  });

  it('allows http only on a loopback host, for the issuer and the office address', () => {
    for (const host of ['http://localhost:3399', 'http://LOCALHOST:3399/', 'http://127.0.0.1:3399', 'http://[::1]:3399']) {
      expect(parseSignIn({ ...fullEnv, OIDC_ISSUER_URL: host }, PUBLIC).errors, host).toEqual([]);
      const pub = new URL(host).href;
      expect(parseSignIn(fullEnv, pub).errors, host).toEqual([]);
    }
    for (const host of ['http://localhost.example', 'http://127.0.0.1.nip.io', 'http://0.0.0.0', 'http://localhost.']) {
      expect(parseSignIn({ ...fullEnv, OIDC_ISSUER_URL: host }, PUBLIC).errors, host).toHaveLength(1);
      expect(parseSignIn(fullEnv, new URL(host).href).errors, host).toHaveLength(1);
    }
  });

  it('keeps the issuer URL exactly as given, trailing slash included', () => {
    expect(parseSignIn({ ...fullEnv, OIDC_ISSUER_URL: 'https://auth.example/o/x' }, PUBLIC).signIn?.issuerUrl).toBe('https://auth.example/o/x');
    expect(parseSignIn({ ...fullEnv, OIDC_ISSUER_URL: 'https://auth.example/o/x/' }, PUBLIC).signIn?.issuerUrl).toBe('https://auth.example/o/x/');
  });
});

describe('cookie names and attributes', () => {
  it('uses __Host- and __Secure- names with Secure on https, never a Domain', () => {
    const names = cookieNames('https://office.example/');
    expect(names).toEqual({ session: '__Host-shyft-office', flow: '__Secure-shyft-office-flow', note: 'shyft-office-note' });
    const session = setSessionCookie('https://office.example/', 'VALUE');
    expect(session).toBe(`__Host-shyft-office=VALUE; HttpOnly; SameSite=Lax; Path=/; Max-Age=${COOKIE_MAX_AGE_S}; Secure`);
    expect(setFlowCookie('https://office.example/', 'F')).toBe('__Secure-shyft-office-flow=F; HttpOnly; SameSite=Lax; Path=/auth; Max-Age=600; Secure');
    expect(setNoteCookie('https://office.example/', 'failed')).toBe('shyft-office-note=failed; HttpOnly; SameSite=Lax; Path=/; Secure');
    for (const c of [session, clearSessionCookie('https://office.example/'), clearFlowCookie('https://office.example/'), clearNoteCookie('https://office.example/')]) {
      expect(c).not.toMatch(/domain/i);
      expect(c).toContain('Secure');
    }
    expect(clearSessionCookie('https://office.example/')).toBe('__Host-shyft-office=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure');
  });

  it('uses plain names without Secure on http', () => {
    expect(cookieNames('http://localhost:3321/')).toEqual({ session: 'shyft-office-session', flow: 'shyft-office-flow', note: 'shyft-office-note' });
    expect(setSessionCookie('http://localhost:3321/', 'V')).toBe('shyft-office-session=V; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400');
    expect(setFlowCookie('http://localhost:3321/', 'F')).toBe('shyft-office-flow=F; HttpOnly; SameSite=Lax; Path=/auth; Max-Age=600');
    expect(clearFlowCookie('http://localhost:3321/')).toBe('shyft-office-flow=; HttpOnly; SameSite=Lax; Path=/auth; Max-Age=0');
    expect(setNoteCookie('http://localhost:3321/', 'signed-out')).toBe('shyft-office-note=signed-out; HttpOnly; SameSite=Lax; Path=/');
    expect(clearNoteCookie('http://localhost:3321/')).toBe('shyft-office-note=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  });

  it('keeps the note that the provider cannot be reached for two minutes only', () => {
    expect(setNoteCookie('https://office.example/', 'unreachable')).toBe('shyft-office-note=unreachable; HttpOnly; SameSite=Lax; Path=/; Max-Age=120; Secure');
    expect(setNoteCookie('http://localhost:3321/', 'unreachable')).toBe('shyft-office-note=unreachable; HttpOnly; SameSite=Lax; Path=/; Max-Age=120');
  });

  it('reads the three known notes and no other', () => {
    const read = (value: string) => noteOf(parseCookieHeader(`shyft-office-note=${value}`), 'http://localhost:3321/');
    for (const note of ['signed-out', 'failed', 'unreachable']) expect(read(note)).toBe(note);
    for (const other of ['', 'Unreachable', 'welcome', '<b>']) expect(read(other), other).toBeUndefined();
  });

  it('parses a Cookie header: first value wins, malformed pairs ignored, at most 50 pairs', () => {
    const m = parseCookieHeader('a=1; b=2; a=3; junk; =x; c = 4 ;d=');
    expect(m.get('a')).toBe('1');
    expect(m.get('b')).toBe('2');
    expect(m.get('c')).toBe('4');
    expect(m.get('d')).toBe('');
    expect(m.has('junk')).toBe(false);
    expect(m.has('')).toBe(false);
    expect(parseCookieHeader(undefined).size).toBe(0);
    const many = Array.from({ length: 60 }, (_, i) => `k${i}=${i}`).join('; ');
    const parsed = parseCookieHeader(many);
    expect(parsed.size).toBe(50);
    expect(parsed.has('k50')).toBe(false);
  });
});

describe('which paths need a sign-in', () => {
  it('gates /api, /sprites and /objects, except /api/me', () => {
    const table: [string, boolean][] = [
      ['/health', true],
      ['/ready', true],
      ['/api/me', true],
      ['/auth/start', true],
      ['/auth/callback', true],
      ['/auth/sign-out', true],
      ['/auth', true],
      ['/', true],
      ['/index.html', true],
      ['/assets/app.js', true],
      ['/no-such-page', true],
      ['/api/layout', false],
      ['/api/character', false],
      ['/api/me/x', false],
      ['/api', false],
      ['/sprites/x.png', false],
      ['/sprites', false],
      ['/objects/x.png', false],
      ['/objects', false],
    ];
    for (const [p, open] of table) expect(isOpenPath(p), p).toBe(open);
  });
});

describe('what /api/me answers', () => {
  it('has three shapes', () => {
    expect(meAnswer('off', null, undefined)).toEqual({ status: 200, body: { signIn: 'off' } });
    expect(meAnswer('on', null, undefined)).toEqual({ status: 401, body: { signIn: 'on', signedIn: false } });
    expect(meAnswer('on', null, 'signed-out')).toEqual({ status: 401, body: { signIn: 'on', signedIn: false, note: 'signed-out' } });
    expect(meAnswer('on', { memberId: ALEX, name: 'Alex', sid: 'x', iat: 0, exp: 1 }, 'failed')).toEqual({
      status: 200,
      body: { signIn: 'on', signedIn: true, memberId: ALEX, name: 'Alex' },
    });
  });
});

describe('the account name', () => {
  it('falls back from name to preferred_username to "Shyft colleague", trimmed and clamped', () => {
    expect(accountName({ name: ' Alex Rivera ', preferred_username: 'alex' })).toBe('Alex Rivera');
    expect(accountName({ preferred_username: 'alex' })).toBe('alex');
    expect(accountName({ name: '   ', preferred_username: 'alex' })).toBe('alex');
    expect(accountName({})).toBe('Shyft colleague');
    expect(accountName({ name: 42 })).toBe('Shyft colleague');
    expect(accountName({ name: 'A\u0007\nB\u2028C' })).toBe('ABC');
    expect([...accountName({ name: '😀'.repeat(100) })].length).toBe(64);
  });

  it('has the close code and lifetimes the plan names', () => {
    expect(SIGNED_OUT_CLOSE).toBe(4401);
    expect(SESSION_MS).toBe(12 * 3600 * 1000);
    expect(COOKIE_MAX_AGE_S).toBe(24 * 3600);
    expect(FLOW_MS).toBe(10 * 60 * 1000);
  });
});
