import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readConfig, type Config } from '../../server/config';
import { clientAddress } from '../../server/client-address';
import { DEFAULT_APPS } from '../../shared/reservations';

const root = path.resolve(import.meta.dirname, '../..');
/** A relay secret long enough to be accepted (32 characters). */
const SECRET = 'north-wind-secret-0123456789abcd';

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

describe('server settings from the environment', () => {
  it('an empty environment gives exactly today\'s values', () => {
    const config = ok({});
    expect(config.port).toBe(3001);
    expect(config.dataDir).toBe(path.join(root, 'data'));
    expect(config.spritesDir).toBe(path.join(root, 'sprites'));
    expect(config.quakeDir).toBe(path.join(root, 'quake'));
    expect(config.ice).toEqual([{ urls: 'stun:stun.l.google.com:19302' }]);
    expect(config.startOffice).toBe('default');
    expect(config.hemisphere).toBe('north');
    expect(config.adminToken).toBeUndefined();
    expect(config.logNames).toBe(true);
    expect(config.trustProxy).toBeNull();
    expect(config.publicUrl).toBeUndefined();
    expect(config.publicOrigin).toBeUndefined();
    expect(config.allowedOrigins).toEqual([]);
    expect(config.revision).toBe('unknown');
    expect(config.fakeDate).toBeUndefined();
    expect(config.turn).toBeUndefined();
    expect(config.frameAncestors).toEqual([]);
    expect(config.maxSockets).toBe(500);
    expect(config.maxSocketsPerAddress).toBe(100);
  });

  it('treats an empty PORT as unset', () => {
    expect(ok({ PORT: '' }).port).toBe(3001);
    expect(ok({ PORT: '0' }).port).toBe(0);
    expect(ok({ PORT: '8080' }).port).toBe(8080);
    expect(ok({ PORT: '65535' }).port).toBe(65535);
  });

  it('resolves QUAKE_DIR; a folder that does not exist is no error, the game is optional', () => {
    expect(ok({ QUAKE_DIR: '/no/such/quake' }).quakeDir).toBe('/no/such/quake');
    expect(ok({ QUAKE_DIR: 'games/quake' }).quakeDir).toBe(path.resolve('games/quake'));
    expect(ok({ QUAKE_DIR: '' }).quakeDir).toBe(path.join(root, 'quake'));
  });

  it('resolves DATA_DIR and SPRITES_DIR', () => {
    expect(ok({ DATA_DIR: '/var/office' }).dataDir).toBe('/var/office');
    expect(ok({ DATA_DIR: 'rel/data' }).dataDir).toBe(path.resolve('rel/data'));
    expect(ok({ SPRITES_DIR: path.join(root, 'tests') }).spritesDir).toBe(path.join(root, 'tests'));
  });

  it('reads PUBLIC_URL and adds its origin to the allowed origins once', () => {
    const config = ok({ PUBLIC_URL: 'https://office.example/', ALLOWED_ORIGINS: 'https://office.example, http://other.example:8080' });
    expect(config.publicUrl).toBe('https://office.example/');
    expect(config.publicOrigin).toBe('https://office.example');
    expect(config.allowedOrigins).toEqual(['https://office.example', 'http://other.example:8080']);
    expect(ok({ PUBLIC_URL: 'http://office.example:8080/app' }).allowedOrigins).toEqual(['http://office.example:8080']);
  });

  it('keeps today\'s ALLOWED_ORIGINS parsing', () => {
    expect(ok({ ALLOWED_ORIGINS: 'https://a.example, nonsense, https://A.example' }).allowedOrigins).toEqual(['https://a.example']);
  });

  it('builds the ICE list as today', () => {
    expect(ok({ TURN_URL: 'turn:turn.example:3478', TURN_USER: 'u', TURN_PASS: 'p' }).ice).toEqual([
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'turn:turn.example:3478', username: 'u', credential: 'p' },
    ]);
    expect(ok({ TURN_URL: ' turns:turn.example:5349 ', TURN_USER: 'u', TURN_PASS: 'p' }).ice[1].urls).toBe(' turns:turn.example:5349 ');
    expect(ok({ TURN_URL: '', TURN_USER: 'u' }).ice).toEqual([{ urls: 'stun:stun.l.google.com:19302' }]);
    expect(ok({ TURN_URL: 'turn:turn.example:3478', TURN_USER: 'u', TURN_PASS: 'p' }).turn).toBeUndefined();
  });

  it('takes a STUN-only TURN_URL without a login, as before', () => {
    expect(ok({ TURN_URL: 'stun:stun.example.org:3478' }).ice).toEqual([
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun.example.org:3478', username: undefined, credential: undefined },
    ]);
    expect(ok({ TURN_URL: 'stun:a.example:3478,stuns:a.example:5349' }).ice[1].urls).toEqual(['stun:a.example:3478', 'stuns:a.example:5349']);
  });

  it('refuses a relay address without a login, naming both ways to give one', () => {
    for (const env of [
      { TURN_URL: 'turn:a.example:3478' },
      { TURN_URL: 'turns:a.example:5349', TURN_USER: 'u' },
      { TURN_URL: 'stun:a.example:3478,turn:a.example:3478', TURN_PASS: 'p' },
      { TURN_URL: 'turn:a.example:3478', TURN_SECRET: '' },
      { TURN_URL: 'turn:a.example:3478', TURN_SECRET: '   ' },
    ]) {
      const list = errors(env);
      expect(list).toHaveLength(1);
      expect(list[0]).toContain('TURN_URL');
      expect(list[0]).toContain('TURN_USER');
      expect(list[0]).toContain('TURN_PASS');
      expect(list[0]).toContain('TURN_SECRET');
    }
  });

  it('takes several relay addresses separated by commas', () => {
    expect(ok({ TURN_URL: 'turn:a.example:3478 , turns:a.example:5349', TURN_USER: 'u', TURN_PASS: 'p' }).ice).toEqual([
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: ['turn:a.example:3478', 'turns:a.example:5349'], username: 'u', credential: 'p' },
    ]);
  });

  it('with TURN_SECRET, keeps only STUN in the list and hands the relay over for fresh logins', () => {
    const config = ok({ TURN_SECRET: `  ${SECRET} `, TURN_URL: 'turn:a.example:3478,turns:a.example:5349' });
    expect(config.ice).toEqual([{ urls: 'stun:stun.l.google.com:19302' }]);
    expect(config.turn).toEqual({ urls: ['turn:a.example:3478', 'turns:a.example:5349'], secret: SECRET, ttlS: 86400 });
    expect(ok({ TURN_SECRET: SECRET, TURN_URL: 'turn:a.example:3478' }).turn?.urls).toEqual(['turn:a.example:3478']);
  });

  it('with TURN_SECRET, takes only relay addresses', () => {
    const list = errors({ TURN_SECRET: SECRET, TURN_URL: 'turn:a.example:3478,stun:a.example:3478' });
    expect(list).toHaveLength(1);
    expect(list[0]).toContain('TURN_URL');
    expect(list[0]).toContain('TURN_SECRET');
  });

  it('needs a TURN_SECRET of at least 32 characters and never repeats it', () => {
    const short = SECRET.slice(0, 31);
    const list = errors({ TURN_SECRET: short, TURN_URL: 'turn:a.example:3478' });
    expect(list).toHaveLength(1);
    expect(list[0]).toContain('TURN_SECRET');
    expect(list[0]).toContain('32');
    expect(list[0]).toContain('openssl rand -hex 32');
    expect(list[0]).not.toContain(short);
    expect(ok({ TURN_SECRET: ` ${SECRET.slice(0, 32)} `, TURN_URL: 'turn:a.example:3478' }).turn?.secret).toBe(SECRET.slice(0, 32));
  });

  it('reads TURN_TTL_S from 600 to 172800 seconds, only with TURN_SECRET', () => {
    const base = { TURN_SECRET: SECRET, TURN_URL: 'turn:a.example:3478' };
    expect(ok({ ...base, TURN_TTL_S: '600' }).turn?.ttlS).toBe(600);
    expect(ok({ ...base, TURN_TTL_S: ' 172800 ' }).turn?.ttlS).toBe(172800);
    expect(ok({ ...base, TURN_TTL_S: '' }).turn?.ttlS).toBe(86400);
    expect(ok({ TURN_TTL_S: 'nonsense' }).turn).toBeUndefined();
    expect(ok({ TURN_SECRET: '   ', TURN_TTL_S: 'nonsense', TURN_USER: 'u' }).turn).toBeUndefined();
  });

  it('with TURN_SECRET, needs TURN_URL and refuses a fixed login too', () => {
    const missing = errors({ TURN_SECRET: SECRET });
    expect(missing).toHaveLength(1);
    expect(missing[0]).toContain('TURN_SECRET');
    expect(missing[0]).toContain('TURN_URL');
    for (const extra of [{ TURN_USER: 'u' }, { TURN_PASS: 'p' }, { TURN_USER: 'u', TURN_PASS: 'p' }]) {
      const list = errors({ TURN_SECRET: SECRET, TURN_URL: 'turn:a.example:3478', ...extra });
      expect(list).toHaveLength(1);
      expect(list[0]).toContain('TURN_SECRET');
      expect(list[0]).toContain('TURN_USER');
    }
  });

  it('reads the admin token, the clock and the hemisphere as today', () => {
    const config = ok({ ADMIN_TOKEN: 'secret', OFFICE_FAKE_DATE: '2026-06-21T12:00:00Z', OFFICE_HEMISPHERE: 'south' });
    expect(config.adminToken).toBe('secret');
    expect(config.fakeDate).toBe(Date.parse('2026-06-21T12:00:00Z'));
    expect(config.hemisphere).toBe('south');
    expect(ok({ OFFICE_HEMISPHERE: 'South' }).hemisphere).toBe('north');
    expect(ok({ OFFICE_FAKE_DATE: '' }).fakeDate).toBeUndefined();
  });

  it('reads LOG_NAMES, APP_REVISION and TRUST_PROXY', () => {
    for (const v of ['1', 'true', 'yes', 'YES', '']) expect(ok({ LOG_NAMES: v }).logNames).toBe(true);
    for (const v of ['0', 'false', 'no', 'No']) expect(ok({ LOG_NAMES: v }).logNames).toBe(false);
    expect(ok({ APP_REVISION: 'abc1234' }).revision).toBe('abc1234');
    expect(ok({ APP_REVISION: 'v1.2.3_rc-1' }).revision).toBe('v1.2.3_rc-1');
    const trust = ok({ TRUST_PROXY: '10.42.0.0/16' }).trustProxy;
    expect(clientAddress('10.42.0.7', '203.0.113.9', trust)).toBe('203.0.113.9');
  });

  it('reads FRAME_ANCESTORS as plain origins separated by spaces', () => {
    expect(ok({ FRAME_ANCESTORS: '' }).frameAncestors).toEqual([]);
    expect(ok({ FRAME_ANCESTORS: 'https://portal.example http://intranet.example:8080' }).frameAncestors).toEqual([
      'https://portal.example',
      'http://intranet.example:8080',
    ]);
  });

  it('reads START_OFFICE as default or big, and stops on anything else', () => {
    expect(ok({ START_OFFICE: '' }).startOffice).toBe('default');
    expect(ok({ START_OFFICE: 'default' }).startOffice).toBe('default');
    expect(ok({ START_OFFICE: ' big ' }).startOffice).toBe('big');
    expect(errors({ START_OFFICE: 'huge' })).toEqual(['START_OFFICE must be default or big, not "huge"']);
  });

  it('reads RESERVATION_APPS: unset is the six, off turns the board off, else id:Name pairs', () => {
    expect(ok({}).reservationApps).toEqual(DEFAULT_APPS);
    expect(ok({ RESERVATION_APPS: '' }).reservationApps).toEqual(DEFAULT_APPS);
    expect(ok({ RESERVATION_APPS: 'off' }).reservationApps).toBeNull();
    expect(ok({ RESERVATION_APPS: ' OFF ' }).reservationApps).toBeNull();
    expect(ok({ RESERVATION_APPS: 'a1:Alpha,b2:Beta' }).reservationApps).toEqual([
      { id: 'a1', name: 'Alpha' },
      { id: 'b2', name: 'Beta' },
    ]);
  });

  it('stops on a bad RESERVATION_APPS with one line per problem', () => {
    const one = (text: string) => {
      const lines = errors({ RESERVATION_APPS: text });
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/^RESERVATION_APPS /);
      return lines[0];
    };
    expect(one('a1:Alpha,a1:Again')).toMatch(/more than once/);
    expect(one('Bad-Id:Alpha')).toMatch(/ids must be/);
    expect(one('a1:  ')).toMatch(/names must be/);
    expect(one(Array.from({ length: 13 }, (_, i) => `a${i}:App ${i}`).join(','))).toMatch(/at most 12/);
    expect(one('x')).toMatch(/id:Name/);
    expect(errors({ RESERVATION_APPS: 'x,a1:Alpha,a1:Again' })).toHaveLength(2);
  });

  it('reads MAX_SOCKETS and MAX_SOCKETS_PER_ADDRESS as whole numbers from 1 to 10000', () => {
    expect(ok({ MAX_SOCKETS: '', MAX_SOCKETS_PER_ADDRESS: '' })).toMatchObject({ maxSockets: 500, maxSocketsPerAddress: 100 });
    expect(ok({ MAX_SOCKETS: '1', MAX_SOCKETS_PER_ADDRESS: '10000' })).toMatchObject({ maxSockets: 1, maxSocketsPerAddress: 10000 });
    expect(ok({ MAX_SOCKETS: ' 3 ', MAX_SOCKETS_PER_ADDRESS: '2' })).toMatchObject({ maxSockets: 3, maxSocketsPerAddress: 2 });
  });

  it('does not read the names reserved for sign-in with SIGN_IN=off', () => {
    const config = ok({ SIGN_IN: 'off', OIDC_ISSUER_URL: 'not a url', SESSION_SECRET: 'x', OFFICE_ADMIN_GROUP: 'g' });
    expect(JSON.stringify(config)).not.toContain('not a url');
  });

  const bad: [string, Record<string, string>][] = [
    ['PORT abc', { PORT: 'abc' }],
    ['PORT 70000', { PORT: '70000' }],
    ['PORT -1', { PORT: '-1' }],
    ['PORT 3.5', { PORT: '3.5' }],
    ['PUBLIC_URL ftp', { PUBLIC_URL: 'ftp://x' }],
    ['PUBLIC_URL not a url', { PUBLIC_URL: 'not a url' }],
    ['PUBLIC_URL credentials', { PUBLIC_URL: 'https://u:p@h' }],
    ['PUBLIC_URL query', { PUBLIC_URL: 'https://h/?a=1' }],
    ['PUBLIC_URL hash', { PUBLIC_URL: 'https://h/#x' }],
    ['TRUST_PROXY', { TRUST_PROXY: '10.0.0.0/99' }],
    ['LOG_NAMES', { LOG_NAMES: 'maybe' }],
    ['APP_REVISION line break', { APP_REVISION: 'a\nb' }],
    ['APP_REVISION slash', { APP_REVISION: 'x/y' }],
    ['APP_REVISION too long', { APP_REVISION: 'a'.repeat(65) }],
    ['OFFICE_FAKE_DATE', { OFFICE_FAKE_DATE: 'soon' }],
    ['MAX_SOCKETS 0', { MAX_SOCKETS: '0' }],
    ['MAX_SOCKETS 10001', { MAX_SOCKETS: '10001' }],
    ['MAX_SOCKETS 2.5', { MAX_SOCKETS: '2.5' }],
    ['MAX_SOCKETS words', { MAX_SOCKETS: 'lots' }],
    ['MAX_SOCKETS_PER_ADDRESS 0', { MAX_SOCKETS_PER_ADDRESS: '0' }],
    ['MAX_SOCKETS_PER_ADDRESS -5', { MAX_SOCKETS_PER_ADDRESS: '-5' }],
    ['MAX_SOCKETS_PER_ADDRESS 99999', { MAX_SOCKETS_PER_ADDRESS: '99999' }],
    ['FRAME_ANCESTORS with a path', { FRAME_ANCESTORS: 'https://portal.example/app' }],
    ['FRAME_ANCESTORS wildcard', { FRAME_ANCESTORS: 'https://*.portal.example' }],
    ['SPRITES_DIR missing', { SPRITES_DIR: path.join(root, 'no-such-folder') }],
    ['SPRITES_DIR a file', { SPRITES_DIR: path.join(root, 'package.json') }],
    ['TURN_URL not a relay', { TURN_URL: 'https://a.example:3478' }],
    ['TURN_URL one bad in a list', { TURN_URL: 'turn:a.example:3478,https://a.example' }],
    ['TURN_URL empty entry', { TURN_URL: 'turn:a.example:3478,,turns:a.example:5349' }],
    ['TURN_TTL_S too short', { TURN_TTL_S: '599', TURN_SECRET: SECRET, TURN_URL: 'turn:a.example' }],
    ['TURN_TTL_S too long', { TURN_TTL_S: '172801', TURN_SECRET: SECRET, TURN_URL: 'turn:a.example' }],
    ['TURN_TTL_S not whole', { TURN_TTL_S: '3600.5', TURN_SECRET: SECRET, TURN_URL: 'turn:a.example' }],
    ['TURN_TTL_S words', { TURN_TTL_S: 'a day', TURN_SECRET: SECRET, TURN_URL: 'turn:a.example' }],
  ];
  for (const [label, env] of bad) {
    it(`refuses ${label} with one error naming the setting`, () => {
      const list = errors(env);
      expect(list).toHaveLength(1);
      expect(list[0]).toContain(Object.keys(env)[0]);
      expect(list[0]).not.toContain('\n');
    });
  }

  it('collects every error', () => {
    const list = errors({ PORT: 'abc', LOG_NAMES: 'maybe', APP_REVISION: 'x/y', OFFICE_FAKE_DATE: 'soon' });
    expect(list).toHaveLength(4);
  });

  it('never puts a secret or a URL credential into an error', () => {
    const env: Record<string, string> = {
      ADMIN_TOKEN: 'sentinel-admin-token',
      TURN_URL: 'turn:sentinel-turn-url',
      TURN_USER: 'sentinel-turn-user',
      TURN_PASS: 'sentinel-turn-pass',
      TURN_SECRET: 'sentinel-turn-secret',
      TURN_TTL_S: 'sentinel-ttl',
      SESSION_SECRET: 'sentinel-session-secret',
      ITEM_AI_KEY: 'sentinel-item-key',
      OTHER_PASS: 'sentinel-other-pass',
      OTHER_TOKEN: 'sentinel-other-token',
      PUBLIC_URL: 'https://u:p@h',
      PORT: 'abc',
      LOG_NAMES: 'maybe',
      APP_REVISION: 'sentinel/rev',
      TRUST_PROXY: 'nope',
      FRAME_ANCESTORS: 'https://fa-user:fa-pass@portal.example',
    };
    const text = errors(env).join('\n');
    for (const [key, value] of Object.entries(env)) {
      if (/(_SECRET|_KEY|_PASS|_TOKEN)$/.test(key)) expect(text).not.toContain(value);
    }
    expect(text).not.toContain('u:p');
    expect(text).not.toContain('fa-pass');
    expect(text).not.toContain('https://u');
    expect(errors({ PUBLIC_URL: 'not a url' })[0]).not.toContain('not a url');
    expect(errors({ PUBLIC_URL: 'ftp://x' })[0]).not.toContain('ftp://x');
    expect(errors({ TURN_URL: 'https://sentinel-user:sentinel-pass@a.example' })[0]).not.toContain('sentinel');
    expect(errors({ TURN_SECRET: 'sentinel-turn-secret' })[0]).not.toContain('sentinel');
    expect(errors({ TURN_SECRET: 'sentinel-turn-secret', TURN_URL: 'turn:a', TURN_USER: 'sentinel-u' })[0]).not.toContain('sentinel');
  });
});
