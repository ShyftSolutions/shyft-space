// The sign-in settings as the entry point reads them (server/config.ts) and the start line's sign-in segment.
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readConfig, type Config } from '../../server/config';
import { formatStartLine } from '../../server/log-format';

const root = path.resolve(import.meta.dirname, '../..');

const CLIENT_SECRET = 'client-secret-value-1234';
const SESSION_SECRET = 'session-secret-value-0123456789abcdef';
const ISSUER = 'https://auth.example/application/o/office/';
const on = {
  SIGN_IN: 'oidc',
  OIDC_ISSUER_URL: ISSUER,
  OIDC_CLIENT_ID: 'office',
  OIDC_CLIENT_SECRET: CLIENT_SECRET,
  SESSION_SECRET,
  PUBLIC_URL: 'https://office.example',
};

function ok(env: Record<string, string | undefined>): Config {
  const result = readConfig(env, root);
  if (!result.ok) throw new Error(result.errors.join('\n'));
  return result.config;
}

function errors(env: Record<string, string | undefined>): string[] {
  const result = readConfig(env, root);
  if (result.ok) throw new Error('expected errors');
  return result.errors;
}

describe('sign-in settings', () => {
  it('is off by default: unset, empty and off give the same settings, with no signIn', () => {
    const base = { PORT: '4000', PUBLIC_URL: 'https://office.example' };
    const unset = ok(base);
    expect(unset.signIn).toBeUndefined();
    expect(ok({ ...base, SIGN_IN: 'off' })).toEqual(unset);
    expect(ok({ ...base, SIGN_IN: '' })).toEqual(unset);
    expect(ok({})).toEqual(ok({ SIGN_IN: 'off' }));
    // The companions are ignored while off, even when they are wrong.
    expect(ok({ ...base, SIGN_IN: 'off', SESSION_SECRET: 'short', OIDC_ISSUER_URL: 'x' })).toEqual(unset);
  });

  it('reads a full oidc set, with the normalised PUBLIC_URL', () => {
    expect(ok(on).signIn).toEqual({
      mode: 'oidc',
      issuerUrl: ISSUER,
      clientId: 'office',
      clientSecret: CLIENT_SECRET,
      sessionSecret: SESSION_SECRET,
      publicUrl: 'https://office.example/',
    });
  });

  it('gives exactly one error per missing or bad companion, naming it', () => {
    const cases: [Record<string, string | undefined>, string][] = [
      [{ OIDC_ISSUER_URL: undefined }, 'OIDC_ISSUER_URL'],
      [{ OIDC_ISSUER_URL: 'http://auth.example/' }, 'OIDC_ISSUER_URL'],
      [{ OIDC_CLIENT_ID: '' }, 'OIDC_CLIENT_ID'],
      [{ OIDC_CLIENT_SECRET: undefined }, 'OIDC_CLIENT_SECRET'],
      [{ SESSION_SECRET: 'too-short' }, 'SESSION_SECRET'],
      [{ PUBLIC_URL: undefined }, 'PUBLIC_URL'],
      [{ PUBLIC_URL: 'http://office.example' }, 'PUBLIC_URL'],
      [{ PUBLIC_URL: 'not a url' }, 'PUBLIC_URL'],
    ];
    for (const [over, name] of cases) {
      const list = errors({ ...on, ...over });
      expect(list, name).toHaveLength(1);
      expect(list[0]).toContain(name);
    }
  });

  it('reports four missing companions together', () => {
    const list = errors({ SIGN_IN: 'oidc', PUBLIC_URL: 'https://office.example', OIDC_ISSUER_URL: ISSUER });
    expect(list).toHaveLength(3);
    expect(errors({ SIGN_IN: 'oidc', PUBLIC_URL: 'https://office.example' })).toHaveLength(4);
  });

  it('never repeats a secret or the issuer URL in an error', () => {
    const bad = [
      { ...on, OIDC_ISSUER_URL: 'https://user:pw@auth.example/' },
      { ...on, SESSION_SECRET: 'short-secret-x' },
      { ...on, OIDC_CLIENT_ID: 'bad id' },
      { ...on, PUBLIC_URL: undefined },
      { ...on, SIGN_IN: 'saml' },
    ];
    for (const env of bad) {
      for (const line of errors(env)) {
        for (const secret of [CLIENT_SECRET, SESSION_SECRET, 'short-secret-x', ISSUER, 'user:pw', 'https://user:pw@auth.example/']) {
          expect(line).not.toContain(secret);
        }
      }
    }
  });
});

describe('the start line', () => {
  it('says sign-in off or on, never a secret', () => {
    const off = formatStartLine(ok({}), { port: 3001, version: '1', helper: false });
    expect(off).toContain('sign-in off');
    const lineOn = formatStartLine(ok(on), { port: 3001, version: '1', helper: false });
    expect(lineOn).toContain('sign-in on');
    expect(lineOn).not.toContain(CLIENT_SECRET);
    expect(lineOn).not.toContain(SESSION_SECRET);
    expect(lineOn.indexOf('sign-in on')).toBeGreaterThan(lineOn.indexOf('admin token'));
  });
});
