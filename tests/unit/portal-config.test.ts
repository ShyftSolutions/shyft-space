// The settings of signing in through a company portal (SIGN_IN=portal), and the rule for both ways of signing in that
// half-set settings stop the start: an office must never run open while it looks protected.
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readConfig, type Config } from '../../server/config';
import { formatStartLine } from '../../server/log-format';
import { ignoredSettings } from '../../server/sign-in';

const root = path.resolve(import.meta.dirname, '../..');
const portal = {
  SIGN_IN: 'portal',
  SHYFT_PORTAL_ISSUER: 'https://portal.example',
  SHYFT_PORTAL_JWKS_URL: 'https://portal.example/.well-known/jwks.json',
  SHYFT_APP_AUD: 'office',
};
const oidc = {
  SIGN_IN: 'oidc',
  OIDC_ISSUER_URL: 'https://auth.example/o/office/',
  OIDC_CLIENT_ID: 'sentinel-client-id',
  OIDC_CLIENT_SECRET: 'sentinel-client-secret',
  SESSION_SECRET: 'sentinel-session-secret-0123456789abcdef',
  PUBLIC_URL: 'https://office.example',
};
/** Every sign-in setting, with a value that must never show up in an error. */
const COMPANIONS: Record<string, string> = {
  OIDC_ISSUER_URL: 'https://sentinel-issuer.example/',
  OIDC_CLIENT_ID: 'sentinel-client-id',
  OIDC_CLIENT_SECRET: 'sentinel-client-secret',
  SESSION_SECRET: 'sentinel-session-secret-0123456789abcdef',
  SHYFT_PORTAL_ISSUER: 'https://sentinel-portal.example',
  SHYFT_PORTAL_JWKS_URL: 'https://sentinel-portal.example/jwks.json',
  SHYFT_APP_AUD: 'sentinel-slug',
  PORTAL_ADMIN_ROLE: 'sentinel-role',
};

type Env = Record<string, string | undefined>;
function ok(env: Env): Config {
  const r = readConfig(env, root);
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.config;
}
function errors(env: Env): string[] {
  const r = readConfig(env, root);
  if (r.ok) throw new Error('expected errors');
  return r.errors;
}

describe('the switch is missing', () => {
  it.each(Object.keys(COMPANIONS))('refuses to start with only %s set, naming it and both ways out, never its value', (name) => {
    for (const SIGN_IN of [undefined, '', '  ']) {
      const list = errors({ SIGN_IN, [name]: COMPANIONS[name] });
      expect(list).toHaveLength(1);
      expect(list[0]).toContain(name);
      expect(list[0]).toContain('SIGN_IN to oidc or portal');
      expect(list[0]).toContain('SIGN_IN=off');
      expect(list[0]).not.toContain('\n');
      expect(list[0]).not.toContain('sentinel');
    }
  });

  it('gives one line for all of them together', () => {
    const list = errors(COMPANIONS);
    expect(list).toHaveLength(1);
    for (const name of Object.keys(COMPANIONS)) expect(list[0]).toContain(name);
    expect(list[0]).not.toContain('sentinel');
  });

  it('counts empty values as unset', () => {
    const empty = Object.fromEntries(Object.keys(COMPANIONS).map((k) => [k, '']));
    expect(ok(empty)).toEqual(ok({}));
    expect(ok({ ...empty, SIGN_IN: '' }).signIn).toBeUndefined();
    const list = errors({ ...empty, SESSION_SECRET: 'sentinel' });
    expect(list[0]).toContain('SESSION_SECRET');
    expect(list[0]).not.toContain('OIDC_CLIENT_ID');
  });

  it('SIGN_IN=off written out is a choice: it starts and ignores the rest', () => {
    for (const SIGN_IN of ['off', ' OFF ']) expect(ok({ ...COMPANIONS, SIGN_IN })).toEqual(ok({}));
  });
});

describe('both ways at once', () => {
  it.each(['SHYFT_PORTAL_ISSUER', 'SHYFT_PORTAL_JWKS_URL', 'SHYFT_APP_AUD', 'PORTAL_ADMIN_ROLE'])('refuses SIGN_IN=oidc with %s', (name) => {
    const list = errors({ ...oidc, [name]: COMPANIONS[name] });
    expect(list).toHaveLength(1);
    expect(list[0]).toContain(name);
    expect(list[0]).not.toContain('sentinel');
    expect(ok({ ...oidc, [name]: '' }).signIn?.mode).toBe('oidc');
  });

  it.each(['OIDC_ISSUER_URL', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'SESSION_SECRET'])('refuses SIGN_IN=portal with %s', (name) => {
    const list = errors({ ...portal, [name]: COMPANIONS[name] });
    expect(list).toHaveLength(1);
    expect(list[0]).toContain(name);
    expect(list[0]).not.toContain('sentinel');
    expect(ok({ ...portal, [name]: '' }).signIn?.mode).toBe('portal');
  });
});

describe('SIGN_IN=portal', () => {
  it('reads its settings, with and without an admin role, and needs no PUBLIC_URL', () => {
    const signIn = { mode: 'portal', issuerUrl: 'https://portal.example', jwksUrl: 'https://portal.example/.well-known/jwks.json', slug: 'office' };
    expect(ok(portal).signIn).toEqual(signIn);
    expect(ok({ ...portal, SIGN_IN: ' Portal ', PORTAL_ADMIN_ROLE: 'admin' }).signIn).toEqual({ ...signIn, adminRole: 'admin' });
    // The issuer is compared with the one in each token, so it stays exactly as given.
    expect(ok({ ...portal, SHYFT_PORTAL_ISSUER: 'http://localhost:8000/' }).signIn).toMatchObject({ issuerUrl: 'http://localhost:8000/' });
  });

  it('gives one error per missing setting', () => {
    for (const name of ['SHYFT_PORTAL_ISSUER', 'SHYFT_PORTAL_JWKS_URL', 'SHYFT_APP_AUD']) {
      const list = errors({ ...portal, [name]: undefined });
      expect(list).toHaveLength(1);
      expect(list[0]).toContain(name);
    }
    expect(errors({ SIGN_IN: 'portal' })).toHaveLength(3);
  });

  it.each([
    ['SHYFT_PORTAL_ISSUER', 'http://portal.example'],
    ['SHYFT_PORTAL_ISSUER', 'https://sentinel:pw@portal.example'],
    ['SHYFT_PORTAL_JWKS_URL', 'http://portal.example/jwks'],
    ['SHYFT_PORTAL_JWKS_URL', 'sentinel'],
    ['SHYFT_PORTAL_JWKS_URL', 'https://portal.example/jwks?x=sentinel'],
    ['SHYFT_APP_AUD', 'Sentinel'],
    ['SHYFT_APP_AUD', '-sentinel'],
    ['SHYFT_APP_AUD', 'sentinel/x'],
    ['SHYFT_APP_AUD', '../sentinel'],
    ['SHYFT_APP_AUD', 'sentinel"><script>'],
    ['SHYFT_APP_AUD', 'x'.repeat(64)],
    ['PORTAL_ADMIN_ROLE', 'member'],
    ['PORTAL_ADMIN_ROLE', 'x'.repeat(65)],
    ['PORTAL_ADMIN_ROLE', 'sen\ntinel'],
  ])('refuses %s=%j with one line and without repeating it', (name, value) => {
    const list = errors({ ...portal, [name]: value });
    expect(list).toHaveLength(1);
    expect(list[0]).toContain(name);
    expect(list[0].toLowerCase()).not.toContain('sentinel');
  });

  it('the start line names what SIGN_IN=off ignores, never a value, and nothing when there is nothing', () => {
    const line = (env: Env) => formatStartLine(ok(env), { port: 3001, version: '1', helper: false, ignored: ignoredSettings(env) });
    const all = line({ ...COMPANIONS, SIGN_IN: ' OFF ' });
    expect(all).toContain(`sign-in off (SIGN_IN=off, ignoring ${Object.keys(COMPANIONS).join(', ')}) ·`);
    for (const value of Object.values(COMPANIONS)) expect(all).not.toContain(value);
    expect(line({ SIGN_IN: 'off', OIDC_CLIENT_ID: 'sentinel', SESSION_SECRET: ' ' })).toContain('sign-in off (SIGN_IN=off, ignoring OIDC_CLIENT_ID) ·');
    for (const env of [{}, { SIGN_IN: 'off' }]) expect(line(env)).toContain('sign-in off ·');
    expect(ignoredSettings(portal)).toEqual([]);
  });

  it('the start line says sign-in portal', () => {
    expect(formatStartLine(ok(portal), { port: 3001, version: '1', helper: false })).toContain('sign-in portal');
  });
});
