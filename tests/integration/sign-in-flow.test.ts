// Signing in with the pretend provider: /auth/start, /auth/callback and /auth/sign-out, and every way they refuse.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ALEX, connectSignedIn, meOf, SAM, setCookies, signInAs, startSignedInOffice, walkSignIn, type SignedInOffice } from './sign-in-helpers';

let office: SignedInOffice | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  await office?.close();
  office = undefined;
});

const MIN = 60_000;

describe('signing in', () => {
  it('goes to the provider with PKCE S256 and no email scope, and comes back signed in', async () => {
    office = await startSignedInOffice();
    const walk = await walkSignIn(office.port, 'alex');

    expect(walk.start.status).toBe(302);
    const to = new URL(walk.start.headers.get('location')!);
    expect(`${to.origin}${to.pathname}`).toBe(`${office.issuer.url}/authorize`);
    expect(to.searchParams.get('client_id')).toBe('office');
    expect(to.searchParams.get('response_type')).toBe('code');
    expect(to.searchParams.get('redirect_uri')).toBe(`http://localhost:${office.port}/auth/callback`);
    expect(to.searchParams.get('scope')).toBe('openid profile');
    expect(to.searchParams.get('code_challenge_method')).toBe('S256');
    expect(to.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(to.searchParams.get('state')).toBeTruthy();
    expect(to.searchParams.get('nonce')).toBeTruthy();

    const flow = setCookies(walk.start).get('shyft-office-flow')!;
    expect(flow.header).toMatch(/^shyft-office-flow=[^;]+; HttpOnly; SameSite=Lax; Path=\/auth; Max-Age=600$/);
    expect(setCookies(walk.start).get('shyft-office-note')?.header).toContain('Max-Age=0');

    expect(walk.callback.status).toBe(303);
    expect(walk.callback.headers.get('location')).toBe('/');
    const cookies = setCookies(walk.callback);
    expect(cookies.get('shyft-office-session')!.header).toMatch(/^shyft-office-session=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=86400$/);
    expect(cookies.get('shyft-office-flow')!.header).toContain('Max-Age=0');
    expect(cookies.get('shyft-office-note')!.header).toContain('Max-Age=0');

    expect(await meOf(office.port, walk.cookie)).toEqual({
      status: 200,
      body: { signIn: 'on', signedIn: true, memberId: ALEX, name: 'Alex Rivera' },
    });
  });

  it('lower-cases the account id', async () => {
    office = await startSignedInOffice();
    const cookie = await signInAs(office.port, 'sam');
    expect((await meOf(office.port, cookie)).body.memberId).toBe(SAM);
  });

  it('answers /api/me 401 signed out with no cookie', async () => {
    office = await startSignedInOffice();
    expect(await meOf(office.port)).toEqual({ status: 401, body: { signIn: 'on', signedIn: false } });
  });

  const expectFailed = async (walk: { callback: Response; cookie: string }, port: number) => {
    expect(walk.callback.status).toBe(303);
    expect(walk.callback.headers.get('location')).toBe('/');
    expect(walk.cookie).toBe('');
    const note = setCookies(walk.callback).get('shyft-office-note')!;
    expect(note.value).toBe('failed');
    expect(setCookies(walk.callback).get('shyft-office-flow')!.header).toContain('Max-Age=0');
    expect(await meOf(port, `shyft-office-note=${note.value}`)).toEqual({ status: 401, body: { signIn: 'on', signedIn: false, note: 'failed' } });
  };

  it('fails on a state that does not match', async () => {
    office = await startSignedInOffice();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expectFailed(await walkSignIn(office.port, 'alex', { callbackUrl: (u) => u.searchParams.set('state', 'other') }), office.port);
    expect(warn.mock.calls.map((c) => String(c[0]))).toContain('sign-in failed: state');
  });

  it('fails without the flow cookie, or with one older than 10 minutes', async () => {
    let clock = Date.now();
    office = await startSignedInOffice({ now: () => clock });
    await expectFailed(await walkSignIn(office.port, 'alex', { flowCookie: () => '' }), office.port);
    const late = await walkSignIn(office.port, 'alex', {
      callbackUrl: () => {
        clock += 11 * MIN;
      },
    });
    await expectFailed(late, office.port);
  });

  it('fails on a reused code', async () => {
    office = await startSignedInOffice();
    const walk = await walkSignIn(office.port, 'alex');
    expect(walk.cookie).not.toBe('');
    const again = await fetch(walk.callbackUrl, { redirect: 'manual', headers: { cookie: walk.flowCookie } });
    await expectFailed({ callback: again, cookie: '' }, office.port);
  });

  it('fails when the provider refuses (access_denied)', async () => {
    office = await startSignedInOffice();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expectFailed(await walkSignIn(office.port, 'deny'), office.port);
    expect(warn.mock.calls.map((c) => String(c[0]))).toContain('sign-in failed: provider-error');
  });

  it('fails when the office has the wrong client secret', async () => {
    office = await startSignedInOffice({ clientSecret: 'wrong-secret' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expectFailed(await walkSignIn(office.port, 'alex'), office.port);
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual(['sign-in failed: exchange (OAUTH_RESPONSE_BODY_ERROR invalid_client)']);
  });

  it('names only the fixed error words in the log, never the provider\'s description', async () => {
    office = await startSignedInOffice();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const walk = await walkSignIn(office.port, 'alex');
    await fetch(walk.callbackUrl, { redirect: 'manual', headers: { cookie: walk.flowCookie } });
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines).toEqual(['sign-in failed: exchange (OAUTH_RESPONSE_BODY_ERROR invalid_grant)']);
  });

  it('refuses a subject that is not a UUID with a plain page and one log line naming the fix', async () => {
    office = await startSignedInOffice();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const walk = await walkSignIn(office.port, 'hashed');
    expect(walk.callback.status).toBe(403);
    expect(await walk.callback.text()).toBe("This office needs the sign-in provider's subject mode set to user UUID.");
    expect(walk.cookie).toBe('');
    await walkSignIn(office.port, 'hashed');
    const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('subject'));
    expect(lines).toEqual(["sign-in refused: the provider's subject is not a user UUID (set the provider's subject mode to user UUID)"]);
  });

  it('leads back to the office\'s own page while the provider cannot be reached, and works once it can', async () => {
    office = await startSignedInOffice();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    office.issuer.setDown(true);
    const down = await fetch(`http://localhost:${office.port}/auth/start`, { redirect: 'manual' });
    expect(down.status).toBe(303);
    expect(down.headers.get('location')).toBe('/');
    expect(down.headers.get('cache-control')).toBe('no-store');
    expect([...setCookies(down).values()].map((c) => c.header)).toEqual([
      'shyft-office-note=unreachable; HttpOnly; SameSite=Lax; Path=/; Max-Age=120',
    ]);
    expect(await meOf(office.port, 'shyft-office-note=unreachable')).toEqual({
      status: 401,
      body: { signIn: 'on', signedIn: false, note: 'unreachable' },
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toBe('sign-in: the sign-in provider cannot be reached (discovery failed) (OAUTH_RESPONSE_IS_NOT_CONFORM)');

    office.issuer.setDown(false);
    const walk = await walkSignIn(office.port, 'alex');
    expect(setCookies(walk.callback).get('shyft-office-note')?.header).toContain('Max-Age=0');
    expect((await meOf(office.port, walk.cookie)).body.signedIn).toBe(true);
  });

  it('leads back to the office\'s own page also when the provider goes away after it has answered before', async () => {
    let clock = Date.now();
    office = await startSignedInOffice({ now: () => clock });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const start = () => fetch(`http://localhost:${office!.port}/auth/start`, { redirect: 'manual' });
    expect((await start()).headers.get('location')).toContain(`${office.issuer.url.replace(/\/$/, '')}/`);
    const inside = await connectSignedIn(office.port, await signInAs(office.port, 'sam'), 'Sam');
    const alex = await signInAs(office.port, 'alex');

    // Within five seconds of its last answer a provider that has gone is not asked again: start still leads to it.
    office.issuer.setDown(true);
    expect((await start()).headers.get('location')).toContain('/authorize?');

    clock += 6_000;
    const down = await start();
    expect(down.headers.get('location')).toBe('/');
    expect(setCookies(down).get('shyft-office-note')?.value).toBe('unreachable');
    // Who is in stays in, and who has signed in already still comes in.
    const later = await connectSignedIn(office.port, alex, 'Alex');
    await inside.next('join', (m) => m.player.id === later.id);

    office.issuer.setDown(false);
    expect((await start()).headers.get('location')).toContain('/authorize?');
    inside.close();
    later.close();
  });

  it('leads back to the office\'s own page when the provider takes the connection and says nothing, well before the library\'s own limit', async () => {
    let clock = Date.now();
    office = await startSignedInOffice({ now: () => clock, answerWaitMs: 200 });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const start = () => fetch(`http://localhost:${office!.port}/auth/start`, { redirect: 'manual' });
    expect((await start()).headers.get('location')).toContain('/authorize?');

    office.issuer.setSilent(true);
    clock += 6_000;
    const t0 = Date.now();
    const silent = await start();
    expect(silent.headers.get('location')).toBe('/');
    expect(setCookies(silent).get('shyft-office-note')?.value).toBe('unreachable');
    expect(Date.now() - t0).toBeLessThan(2_000);
  });

  it('limits /auth/start and /auth/callback to 120 a minute per address', async () => {
    office = await startSignedInOffice();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const base = `http://localhost:${office.port}`;
    for (const p of ['/auth/callback?code=x&state=y', '/auth/start']) {
      const statuses: number[] = [];
      for (let i = 0; i < 121; i++) {
        const res = await fetch(`${base}${p}`, { redirect: 'manual' });
        await res.arrayBuffer();
        statuses.push(res.status);
      }
      expect(statuses.slice(0, 120).every((s) => s !== 429), p).toBe(true);
      expect(statuses[120], p).toBe(429);
    }
  });

  it('accepts provider clocks up to 30 s apart: 20 s ahead signs in, 60 s ahead does not', async () => {
    office = await startSignedInOffice({ issuer: { clockOffsetS: 20 } });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await walkSignIn(office.port, 'alex')).cookie).not.toBe('');
    office.issuer.setClockOffset(60);
    await expectFailed(await walkSignIn(office.port, 'alex'), office.port);
  });

  it('signs in someone without name claims as "Shyft colleague", with one log line', async () => {
    office = await startSignedInOffice();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const cookie = await signInAs(office.port, 'noname');
    expect((await meOf(office.port, cookie)).body.name).toBe('Shyft colleague');
    await signInAs(office.port, 'noname');
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual(['sign-in: the provider sends no name claim (turn on "Include claims in id_token")']);
  });

  it('answers 404 for any other /auth path', async () => {
    office = await startSignedInOffice();
    expect((await fetch(`http://localhost:${office.port}/auth/elsewhere`)).status).toBe(404);
  });
});

describe('signing out', () => {
  it('needs POST and the office\'s own Origin', async () => {
    office = await startSignedInOffice();
    const cookie = await signInAs(office.port, 'alex');
    const url = `http://localhost:${office.port}/auth/sign-out`;
    expect((await fetch(url, { method: 'GET', headers: { cookie }, redirect: 'manual' })).status).toBe(405);
    expect((await fetch(url, { method: 'POST', headers: { cookie }, redirect: 'manual' })).status).toBe(403);
    expect((await fetch(url, { method: 'POST', headers: { cookie, origin: 'http://evil.example' }, redirect: 'manual' })).status).toBe(403);
    expect((await meOf(office.port, cookie)).body.signedIn).toBe(true);
  });

  it('clears the cookie, leaves a note, and the note goes at the next /auth/start', async () => {
    office = await startSignedInOffice();
    const cookie = await signInAs(office.port, 'alex');
    const res = await fetch(`http://localhost:${office.port}/auth/sign-out`, {
      method: 'POST',
      headers: { cookie, origin: `http://localhost:${office.port}` },
      redirect: 'manual',
    });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/');
    const set = setCookies(res);
    expect(set.get('shyft-office-session')!.header).toContain('Max-Age=0');
    expect(set.get('shyft-office-note')!.value).toBe('signed-out');
    // The old cookie, kept by someone, is dead too.
    expect(await meOf(office.port, `${cookie}; shyft-office-note=signed-out`)).toEqual({
      status: 401,
      body: { signIn: 'on', signedIn: false, note: 'signed-out' },
    });
    const start = await fetch(`http://localhost:${office.port}/auth/start`, { redirect: 'manual', headers: { cookie: 'shyft-office-note=signed-out' } });
    expect(setCookies(start).get('shyft-office-note')!.header).toContain('Max-Age=0');
  });
});

describe('a page left open by someone else', () => {
  it('does not save its look as the signed-in account\'s character', async () => {
    office = await startSignedInOffice();
    const alexLook = { shirt: '#112233', hair: '#111111', skin: '#8d5524' };
    const samLook = { shirt: '#445566', hair: '#222222', skin: '#f1c27d' };
    const samCookie = await signInAs(office.port, 'sam');
    const savedAs = async () => {
      const res = await fetch(`http://localhost:${office!.port}/api/character`, { headers: { cookie: samCookie } });
      return ((await res.json()) as { avatar: unknown }).avatar;
    };
    // Alex's page, reconnecting after Sam signed in on the same browser: Alex's id and look, Sam's cookie.
    const stale = await connectSignedIn(office.port, samCookie, 'Alex', { memberId: ALEX, look: alexLook, avatar: { kind: 'built-in', look: alexLook } });
    expect(await savedAs()).toBeNull();
    stale.close();
    // Sam's own page (his own id, or none) saves as before.
    const own = await connectSignedIn(office.port, samCookie, 'Sam', { memberId: SAM, look: samLook, avatar: { kind: 'built-in', look: samLook } });
    expect(await savedAs()).toEqual({ kind: 'built-in', look: samLook });
    own.close();
    const bare = await connectSignedIn(office.port, samCookie, 'Sam', { look: alexLook, avatar: { kind: 'built-in', look: alexLook } });
    expect(await savedAs()).toEqual({ kind: 'built-in', look: alexLook });
    bare.close();
  });
});
