// Principle III behind a company portal: who you are comes from the portal's token and from nothing the page says, one
// person's session token is no use to another, and what the token says besides the name reaches nobody and no log.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PORTAL_USERS } from '../../tools/fake-portal';
import { sessionOf, type TestClient } from './helpers';
import { bearer, distFolder, joinDirect, joinThrough, startPortalOffice, upgrade, type PortalOffice } from './portal-helpers';
import { ALEX, SAM } from './sign-in-helpers';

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
const look = (shirt: string) => ({ shirt, hair: '#111111', skin: '#8d5524' });

describe('who you are', () => {
  it('is the token\'s person, whatever name and member id the page sends', async () => {
    office = await startPortalOffice();
    const sam = await keep(joinDirect(office, office.portal.mint('sam')));
    for (const [name, memberId] of [['Sam Chen', SAM], ['', SAM], ['Guest', undefined]] as const) {
      const alex = await keep(joinDirect(office, office.portal.mint('alex'), name, memberId ? { memberId } : {}));
      expect((await sam.next('join', (m) => m.player.id === alex.id)).player).toMatchObject({ memberId: ALEX, name: 'Alex Rivera' });
    }
  });

  it('is not changed by X-Forwarded-User or X-Shyft-Member', async () => {
    office = await startPortalOffice();
    const alexLook = look('#112233');
    const samLook = look('#445566');
    await keep(joinDirect(office, office.portal.mint('alex'), '', { look: alexLook, avatar: { kind: 'built-in', look: alexLook } }));
    await keep(joinDirect(office, office.portal.mint('sam'), '', { look: samLook, avatar: { kind: 'built-in', look: samLook } }));
    const headers = { ...bearer(office.portal.mint('alex')), 'x-forwarded-user': PORTAL_USERS.sam.email, 'x-shyft-member': SAM };
    expect(await (await fetch(`${office.direct}/api/character`, { headers })).json()).toEqual({ avatar: { kind: 'built-in', look: alexLook } });
    expect(await (await fetch(`${office.direct}/api/me`, { headers })).json()).toMatchObject({ memberId: ALEX });
  });
});

describe('a session token', () => {
  it('works only for the person it was given to: anyone else gets 403 not-your-session', async () => {
    office = await startPortalOffice();
    const alex = await keep(joinDirect(office, office.portal.mint('alex')));
    const ask = (user: string, method = 'GET', path = '/api/layout') =>
      fetch(office!.direct + path, { method, headers: { ...bearer(office!.portal.mint(user)), 'x-shyft-session': sessionOf(alex) }, ...(method === 'GET' ? {} : { body: '{}' }) });
    expect((await ask('alex')).status).toBe(200);
    for (const [method, path] of [['GET', '/api/layout'], ['GET', '/api/draft'], ['PUT', '/api/draft'], ['POST', '/api/publish'], ['POST', '/api/items']]) {
      const res = await ask('sam', method, path);
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(await res.json()).toEqual({ error: 'not-your-session' });
    }
  });
});

describe('what the token says', () => {
  it('reaches no frame, answer or log line but the id and the name', async () => {
    const seen: string[] = [];
    for (const kind of ['log', 'warn', 'error', 'info'] as const) {
      vi.spyOn(console, kind).mockImplementation((...args: unknown[]) => {
        seen.push(`log: ${args.map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : String(a))).join(' ')}`);
      });
    }
    office = await startPortalOffice({ adminRole: 'office-admin', server: { distDir: distFolder() } });
    const { portal, direct } = office;
    const cookie = portal.login('alex');
    const personal = portal.personalToken('alex');
    const sam = await keep(joinThrough(office, portal.login('sam')));
    const alex = await keep(joinThrough(office, cookie));
    await sam.next('join', (m) => m.player.id === alex.id);
    alex.send({ t: 'chat', text: 'hi' });

    const note = async (res: Response) => seen.push(`answer: ${res.status} ${JSON.stringify([...res.headers])} ${await res.text()}`);
    const token = portal.mint('alex');
    const forwarded = { 'x-forwarded-user': PORTAL_USERS.alex.email };
    for (const p of ['/', '/api/me', '/api/layout', '/api/character', '/api/items', '/api/nope', '/sprites/index.json', '/.well-known/app-roles', '/health']) {
      await note(await fetch(`${portal.url}/apps/office${p}`, { headers: { cookie, 'x-shyft-session': sessionOf(alex) } }));
      await note(await fetch(`${portal.url}/apps/office${p}`, { headers: bearer(personal) }));
      await note(await fetch(direct + p, { headers: { ...bearer(token), ...forwarded } }));
      for (const fault of ['audience', 'expired', 'bad-user-id', 'forged', 'no-exp'] as const) await note(await fetch(direct + p, { headers: { ...bearer(portal.mint('alex', fault)), ...forwarded } }));
    }
    const refused = await upgrade(office, { ...bearer(portal.mint('alex', 'bad-user-id')), ...forwarded });
    await refused.closed;
    // An account without a name may carry its address as one.
    const nameless = await keep(joinDirect(office, portal.mint('alex', undefined, { name: PORTAL_USERS.alex.email })));
    expect((await sam.next('join', (m) => m.player.id === nameless.id)).player.name).toBe('Shyft colleague');
    portal.setKeysDown(true);
    portal.endSession('alex');
    await sam.next('leave', (m) => m.id === alex.id);

    for (const c of clients) seen.push(...c.log().map((m) => `frame: ${JSON.stringify(m)}`));
    seen.push(...refused.frames);
    for (const kind of ['log: ', 'answer: ', 'frame: ']) expect(seen.some((s) => s.startsWith(kind)), kind).toBe(true);
    expect(seen.join('\n')).toContain('Alex Rivera'); // the search looks at the right things

    const { alex: a, sam: s } = PORTAL_USERS;
    // `eyJ` starts every token; the rest are claims and headers that must stay behind.
    const secrets = [a.email, s.email, ...a.groups, ...s.groups, 'eyJ', 'script of', 'api_token', 'token_id', 'jti', 'session_exp', personal, cookie.split('=')[1]];
    for (const line of seen) for (const secret of secrets) expect(line.toLowerCase()).not.toContain(secret.toLowerCase());
  });
});
