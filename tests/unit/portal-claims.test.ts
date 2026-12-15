// What the office takes from a checked portal token, and what it leaves behind.
import { describe, expect, it } from 'vitest';
import { appRoles, MAX_STAY_MS, portalIdentity, portalMe, type Identity } from '../../server/sign-in';

const IAT = 1_790_000_000;
const ID = '0d1f5c3e-6a2b-4c8d-9e7f-1a2b3c4d5e6f';
const EMAIL = 'alex.rivera@example.com';
const claims = {
  iss: 'https://portal.example', aud: 'office', sub: EMAIL, user_id: ID, iat: IAT, exp: IAT + 60, jti: 'sentinel-jti', name: 'Alex Rivera', email: EMAIL,
  groups: ['sentinel-group'], app_role: 'member', auth_method: 'session', token_id: 'sentinel-token', actor_label: 'sentinel-actor', session_exp: IAT + 8 * 3600,
};
const who = (over: Record<string, unknown> = {}, adminRole?: string) => {
  const r = portalIdentity({ ...claims, ...over }, adminRole);
  if (typeof r === 'string') throw new Error(r);
  return r;
};

describe('who a portal token is about', () => {
  it('takes the id, the name and the times, and nothing else', () => {
    expect(who()).toEqual({ memberId: ID, name: 'Alex Rivera', sid: '', iat: IAT * 1000, exp: (IAT + 8 * 3600) * 1000, endsAt: (IAT + 8 * 3600) * 1000 });
    expect(JSON.stringify(who({}, 'member-admin'))).not.toMatch(/sentinel|@/);
  });

  it('lower-cases the id', () => {
    expect(who({ user_id: ID.toUpperCase() }).memberId).toBe(ID);
  });

  it('refuses claims without an email-or-other subject, a time or a UUID user id', () => {
    for (const sub of [undefined, '', 7]) expect(portalIdentity({ ...claims, sub }, undefined)).toBe('subject');
    for (const iat of [undefined, '1', NaN]) expect(portalIdentity({ ...claims, iat }, undefined)).toBe('issued-at');
    for (const id of [undefined, '', 'user-1', ID.replaceAll('-', ''), 5]) expect(portalIdentity({ ...claims, user_id: id }, undefined)).toBe('user-id');
  });

  it('lasts a day and names no end when the portal gives none (a personal token)', () => {
    for (const session_exp of [undefined, 'soon', null]) {
      const i = who({ session_exp });
      expect(i.exp).toBe(IAT * 1000 + MAX_STAY_MS);
      expect(i).not.toHaveProperty('endsAt');
    }
  });

  it('cleans the name as any display name, and never shows an address in its place', () => {
    expect(who({ name: '  Alex‮\n Rivera  ' }).name).toBe('Alex Rivera');
    expect(who({ name: 'A'.repeat(80) }).name).toBe('A'.repeat(24));
    for (const name of [undefined, '', 5, EMAIL, ` ${EMAIL.toUpperCase()} `]) expect(who({ name, preferred_username: EMAIL }).name).toBe('Shyft colleague');
  });

  it('shows no address as a name, also when it is not the token\'s own', () => {
    for (const name of ['a.rivera@corp.example', ' A.Rivera@Corp.Example ', 'Alex <a.rivera@corp.example>']) expect(who({ name }).name, name).toBe('Shyft colleague');
    for (const name of ['Alex @ Work', 'J. R. Rivera', '@lex Rivera']) expect(who({ name }).name).toBe(name);
  });

  it('makes an admin only of the role the setting names', () => {
    expect(who({ app_role: 'admin' })).not.toHaveProperty('admin');
    expect(who({ app_role: 'admin' }, 'admin').admin).toBe(true);
    for (const app_role of ['member', 'Admin', ['admin'], undefined]) expect(who({ app_role }, 'admin')).not.toHaveProperty('admin');
    expect(who({ app_role: undefined }, undefined)).not.toHaveProperty('admin');
  });
});

describe('what /api/me answers behind a portal', () => {
  const now = IAT * 1000 + 5000;
  it('gives the person their own id, name and the time left', () => {
    expect(portalMe(who(), now)).toEqual({
      status: 200,
      body: { signIn: 'on', how: 'portal', signedIn: true, memberId: ID, name: 'Alex Rivera', endsInMs: 8 * 3600_000 - 5000 },
    });
  });
  it('leaves the time out when there is no end, and never goes below 0', () => {
    expect(portalMe(who({ session_exp: undefined }), now).body).not.toHaveProperty('endsInMs');
    expect(portalMe(who({ session_exp: IAT }), now).body).toMatchObject({ endsInMs: 0 });
  });
  it('answers 401 signed out for nobody', () => {
    expect(portalMe(null, now)).toEqual({ status: 401, body: { signIn: 'on', signedIn: false } });
  });
  it('says nothing about being an admin', () => {
    expect(portalMe({ ...(who() as Identity), admin: true }, now).body).not.toHaveProperty('admin');
  });
});

describe('the roles the portal can give', () => {
  it('are member, and the admin role when one is set', () => {
    expect(appRoles('office', undefined)).toMatchObject({ slug: 'office', version: 1, roles: [{ name: 'member' }] });
    expect(appRoles('office', 'admin').roles.map((r) => r.name)).toEqual(['member', 'admin']);
  });
});
