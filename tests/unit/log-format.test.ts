import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readConfig, type Config } from '../../server/config';
import { formatStartLine, who } from '../../server/log-format';

const root = path.resolve(import.meta.dirname, '../..');
const SECRET = 'sentinel-turn-secret-0123456789ab';

function config(env: Record<string, string | undefined>): Config {
  const result = readConfig(env, root);
  if (!result.ok) throw new Error(result.errors.join('\n'));
  return result.config;
}

describe('the start line', () => {
  it('says where the office runs and how it is set up, with today\'s defaults', () => {
    const line = formatStartLine(config({}), { port: 3001, version: '0.1.0', helper: false });
    expect(line).toContain('Shyft Office server on http://localhost:3001');
    expect(line).toContain('version 0.1.0 (commit unknown)');
    expect(line).toContain(path.join(root, 'data'));
    expect(line).toContain(path.join(root, 'sprites'));
    expect(line).toContain('trust proxy off');
    expect(line).toContain('names in logs on');
    expect(line).toContain('admin token no');
    expect(line).toContain('TURN relay no');
    expect(line).toContain('item helper no');
    expect(line).toContain('allowed origins 0');
    expect(line).not.toContain('\n');
  });

  it('names the office a new folder was given only when it is not the default one', () => {
    const run = { port: 3001, version: '1', helper: false };
    expect(formatStartLine(config({}), { ...run, startedWith: 'big' })).toContain(' · new office big · ');
    expect(formatStartLine(config({}), { ...run, startedWith: 'default' })).toBe(formatStartLine(config({}), run));
    expect(formatStartLine(config({ START_OFFICE: 'big' }), run)).not.toContain('new office');
  });

  it('uses the actual port and PUBLIC_URL when set', () => {
    expect(formatStartLine(config({ PORT: '0' }), { port: 41234, version: '1', helper: false })).toContain('http://localhost:41234');
    const line = formatStartLine(config({ PUBLIC_URL: 'https://office.example', TRUST_PROXY: '1', LOG_NAMES: '0', APP_REVISION: 'abc123' }), {
      port: 3001,
      version: '1.0.0',
      helper: true,
    });
    expect(line).toContain('Shyft Office server on https://office.example/');
    expect(line).toContain('commit abc123');
    expect(line).toContain('trust proxy on');
    expect(line).toContain('names in logs off');
    expect(line).toContain('item helper yes');
    expect(line).toContain('allowed origins 1');
  });

  it('never shows a secret and stays one line', () => {
    const env = {
      ADMIN_TOKEN: 'sentinel-admin-token',
      TURN_URL: 'turn:turn.example:3478',
      TURN_USER: 'sentinel-turn-user',
      TURN_PASS: 'sentinel-turn-pass',
      ITEM_AI_KEY: 'sentinel-item-key',
      PUBLIC_URL: 'https://office.example/a\nb',
      DATA_DIR: '/tmp/data\nfake line',
    };
    const line = formatStartLine(config(env), { port: 3001, version: '1.0.0', helper: true });
    for (const secret of ['sentinel-admin-token', 'sentinel-turn-user', 'sentinel-turn-pass', 'sentinel-item-key']) {
      expect(line).not.toContain(secret);
    }
    expect(line).toContain('admin token yes');
    expect(line).toContain('TURN relay yes (fixed login)');
    expect(line).not.toContain('\n');
    expect(line).not.toContain('\r');
  });
});

describe('the start line with time-limited relay logins', () => {
  it('says so with the lifetime and never shows the secret', () => {
    const line = formatStartLine(config({ TURN_SECRET: SECRET, TURN_URL: 'turn:a.example:3478' }), { port: 3001, version: '1', helper: false });
    expect(line).toContain('TURN relay yes (time-limited, 24 h)');
    expect(line).not.toContain(SECRET);
    expect(formatStartLine(config({ TURN_SECRET: SECRET, TURN_URL: 'turn:a', TURN_TTL_S: '5400' }), { port: 1, version: '1', helper: false })).toContain(
      'TURN relay yes (time-limited, 90 min)',
    );
    expect(formatStartLine(config({ TURN_SECRET: SECRET, TURN_URL: 'turn:a', TURN_TTL_S: '601' }), { port: 1, version: '1', helper: false })).toContain(
      'TURN relay yes (time-limited, 601 s)',
    );
  });
});

describe('the start line without a relay login', () => {
  it('says no relay for STUN-only TURN_URL, even with a login set', () => {
    for (const env of [{ TURN_URL: 'stun:a.example:3478' }, { TURN_URL: 'stun:a.example:3478', TURN_USER: 'u', TURN_PASS: 'p' }]) {
      const line = formatStartLine(config(env), { port: 1, version: '1', helper: false });
      expect(line).toContain('TURN relay no');
      expect(line).not.toContain('fixed login');
    }
    expect(formatStartLine(config({ TURN_URL: 'stun:a,turns:a', TURN_USER: 'u', TURN_PASS: 'p' }), { port: 1, version: '1', helper: false })).toContain(
      'TURN relay yes (fixed login)',
    );
  });
});

describe('who a log line names', () => {
  it('shows the name and id when names are on', () => {
    expect(who({ id: 'abc', name: 'Ana "A"' }, true)).toBe('"Ana \\"A\\"" (abc)');
  });

  it('shows only the id when names are off', () => {
    expect(who({ id: 'abc', name: 'Ana' }, false)).toBe('abc');
  });
});
