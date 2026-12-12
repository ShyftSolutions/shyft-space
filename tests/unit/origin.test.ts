import { describe, expect, it } from 'vitest';
import { originAllowed, parseAllowedOrigins } from '../../server/origin';

describe('which pages may open a connection', () => {
  it('accepts a connection with no Origin (bots, tests, command-line tools)', () => {
    expect(originAllowed(undefined, 'office.example', [])).toBe(true);
  });

  it('accepts a page from the same host and port, ignoring case and default ports', () => {
    expect(originAllowed('https://office.example', 'office.example', [])).toBe(true);
    expect(originAllowed('https://Office.Example', 'OFFICE.example:443', [])).toBe(true);
    expect(originAllowed('http://office.example:80', 'office.example', [])).toBe(true);
    expect(originAllowed('http://10.0.0.5:3001', '10.0.0.5:3001', [])).toBe(true);
    expect(originAllowed('http://[::1]:5173', '[::1]:5173', [])).toBe(true);
  });

  it('refuses another site, another port on the same host, and a sandboxed page', () => {
    expect(originAllowed('https://evil.example', 'office.example', [])).toBe(false);
    expect(originAllowed('https://office.example:8443', 'office.example', [])).toBe(false);
    expect(originAllowed('http://office.example', 'office.example:3001', [])).toBe(false);
    expect(originAllowed('null', 'office.example', [])).toBe(false);
    expect(originAllowed('not a url', 'office.example', [])).toBe(false);
    expect(originAllowed('chrome-extension://abc', 'office.example', [])).toBe(false);
    expect(originAllowed('https://office.example', undefined, [])).toBe(false);
  });

  it('lets any local port in only when the server itself was reached on a loopback name', () => {
    expect(originAllowed('http://localhost:5173', 'localhost:3001', [])).toBe(true);
    expect(originAllowed('http://127.0.0.1:5173', 'localhost:3001', [])).toBe(true);
    expect(originAllowed('http://[::1]:9999', '127.0.0.1:3001', [])).toBe(true);
    expect(originAllowed('http://localhost:5173', 'office.example', [])).toBe(false);
    expect(originAllowed('http://localhost:5173', '10.0.0.5:3001', [])).toBe(false);
    expect(originAllowed('https://evil.example', 'localhost:3001', [])).toBe(false);
  });

  it('accepts the origins listed in ALLOWED_ORIGINS, as written or normalised', () => {
    const allowed = parseAllowedOrigins(' https://Office.Example , http://proxy.internal:8080/ ,, nonsense');
    expect(allowed).toEqual(['https://office.example', 'http://proxy.internal:8080']);
    expect(originAllowed('https://office.example', 'upstream:3001', allowed)).toBe(true);
    expect(originAllowed('https://office.example:443', 'upstream:3001', allowed)).toBe(true);
    expect(originAllowed('http://proxy.internal:8080', 'upstream:3001', allowed)).toBe(true);
    expect(originAllowed('https://evil.example', 'upstream:3001', allowed)).toBe(false);
    expect(parseAllowedOrigins(undefined)).toEqual([]);
    expect(parseAllowedOrigins('null')).toEqual([]);
  });
});
