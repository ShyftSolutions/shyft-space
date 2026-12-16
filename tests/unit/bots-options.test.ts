import { describe, expect, it } from 'vitest';
import {
  COOKIE_VARIABLE, HELP, TOKEN_VARIABLE, closedLine, originOfSocketUrl, portalAccess, portalRefusal, refusalLine, refusalStatus,
} from '../../tools/bots-options';

const URL_OK = 'wss://portal.example/apps/office/ws';

describe('bots: the credential from the environment', () => {
  it('is none when neither setting has a value, so the bots behave as before', () => {
    expect(portalAccess({}, URL_OK)).toBeUndefined();
    expect(portalAccess({ [TOKEN_VARIABLE]: '', [COOKIE_VARIABLE]: '   ' }, URL_OK)).toBeUndefined();
    expect(portalAccess({}, undefined)).toBeUndefined();
  });

  it('sends a token as a bearer header, with the origin of the address', () => {
    expect(portalAccess({ [TOKEN_VARIABLE]: ' abc.def.ghi ' }, URL_OK)).toEqual({
      via: 'token',
      headers: { Authorization: 'Bearer abc.def.ghi', Origin: 'https://portal.example' },
    });
  });

  it('sends a cookie as the Cookie header, with the origin of the address', () => {
    expect(portalAccess({ [COOKIE_VARIABLE]: 'session=xyz' }, 'ws://127.0.0.1:3400/apps/office/ws')).toEqual({
      via: 'cookie',
      headers: { Cookie: 'session=xyz', Origin: 'http://127.0.0.1:3400' },
    });
  });

  it('refuses both at once, naming both settings and no value', () => {
    const answer = portalAccess({ [TOKEN_VARIABLE]: 'secret-token-1', [COOKIE_VARIABLE]: 'secret-cookie-2' }, URL_OK);
    expect(answer).toEqual({ error: expect.stringContaining(TOKEN_VARIABLE) });
    expect(JSON.stringify(answer)).toContain(COOKIE_VARIABLE);
    expect(JSON.stringify(answer)).not.toMatch(/secret/);
  });

  it('refuses a line break in the value, without repeating the value', () => {
    const answer = portalAccess({ [TOKEN_VARIABLE]: 'secret\r\nX-Evil: 1' }, URL_OK);
    expect(answer).toEqual({ error: expect.stringContaining(TOKEN_VARIABLE) });
    expect(JSON.stringify(answer)).not.toMatch(/secret|Evil/);
  });

  it('is for --url only', () => {
    const answer = portalAccess({ [COOKIE_VARIABLE]: 'secret-cookie' }, undefined);
    expect(answer).toEqual({ error: expect.stringContaining('--url') });
    expect(JSON.stringify(answer)).not.toMatch(/secret/);
  });

  it('refuses an address that is not a socket address', () => {
    expect(portalAccess({ [TOKEN_VARIABLE]: 't' }, 'https://portal.example/ws')).toEqual({ error: expect.stringContaining('ws://') });
    expect(portalAccess({ [TOKEN_VARIABLE]: 't' }, 'not a url')).toEqual({ error: expect.stringContaining('--url') });
  });

  it('turns ws into http and wss into https, keeping a port and dropping the path', () => {
    expect(originOfSocketUrl('ws://localhost:3001/ws')).toBe('http://localhost:3001');
    expect(originOfSocketUrl('wss://Portal.Example/apps/office/ws')).toBe('https://portal.example');
    expect(originOfSocketUrl('wss://portal.example:8443/apps/x/ws')).toBe('https://portal.example:8443');
  });
});

describe('bots: what a portal run cannot do', () => {
  it('refuses pets and the door check with one line each, saying why', () => {
    expect(portalRefusal({ pets: false, door: false })).toBeUndefined();
    expect(portalRefusal({ pets: true, door: false })).toMatch(/--pets.*same person/);
    expect(portalRefusal({ pets: false, door: true })).toMatch(/--door.*same person/);
    expect(portalRefusal({ pets: true, door: true })?.split('\n')).toHaveLength(1);
  });

  it('explains a 429 as one person, and an upgrade refused for a bad credential without naming it', () => {
    expect(refusalLine(429, 101)).toMatch(/Bot 101 .*429.*same person.*MAX_SOCKETS_PER_ADDRESS.*as one/);
    expect(refusalLine(401, 1)).toMatch(/401.*credential/);
    expect(refusalLine(502, 3)).toMatch(/portal answered 502.*MAX_SOCKETS_PER_ADDRESS/);
    expect(refusalLine(404, 3)).toMatch(/office answered 404/);
    expect(closedLine(4401, 2)).toMatch(/4401.*credential/);
    expect(closedLine(4403, 2)).toMatch(/4403/);
    expect(closedLine(1011, 2)).toMatch(/1011/);
  });

  it('reads the status out of what ws says', () => {
    expect(refusalStatus('Unexpected server response: 429')).toBe(429);
    expect(refusalStatus('connect ECONNREFUSED 127.0.0.1:1')).toBeUndefined();
  });

  it('says in its help how to run, where the credential comes from and how the limit counts', () => {
    expect(HELP).toContain(TOKEN_VARIABLE);
    expect(HELP).toContain(COOKIE_VARIABLE);
    expect(HELP).toMatch(/environment only/);
    expect(HELP).toMatch(/ONE person.*MAX_SOCKETS_PER_ADDRESS/s);
    expect(HELP).toMatch(/--pets and --door/);
  });
});
