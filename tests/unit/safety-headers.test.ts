import { describe, expect, it } from 'vitest';
import { parseFrameAncestors, safetyHeaders } from '../../server/safety-headers';

describe('safety headers', () => {
  it('always sends the same four, framing allowed only from the office itself', () => {
    const h = safetyHeaders({ frameAncestors: [] });
    expect(h['X-Content-Type-Options']).toBe('nosniff');
    expect(h['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(h['Permissions-Policy']).toBe('camera=(self), microphone=(self), display-capture=(self)');
    expect(h['Content-Security-Policy']).toBe("frame-ancestors 'self'; base-uri 'self'; object-src 'none'");
  });

  it('adds the FRAME_ANCESTORS origins after the office itself', () => {
    const h = safetyHeaders({ frameAncestors: ['https://portal.example', 'http://intranet.example:8080'] });
    expect(h['Content-Security-Policy']).toBe(
      "frame-ancestors 'self' https://portal.example http://intranet.example:8080; base-uri 'self'; object-src 'none'",
    );
  });

  it('sends HSTS only when PUBLIC_URL is https', () => {
    expect(safetyHeaders({ publicUrl: 'https://office.example/', frameAncestors: [] })['Strict-Transport-Security']).toBe('max-age=15552000');
    expect(safetyHeaders({ publicUrl: 'http://office.example/', frameAncestors: [] })['Strict-Transport-Security']).toBeUndefined();
    expect(safetyHeaders({ frameAncestors: [] })['Strict-Transport-Security']).toBeUndefined();
  });

  it('sets no script, style, font or connect rule', () => {
    const csp = safetyHeaders({ frameAncestors: [] })['Content-Security-Policy'];
    for (const rule of ['script-src', 'style-src', 'font-src', 'connect-src', 'default-src']) expect(csp).not.toContain(rule);
  });
});

describe('FRAME_ANCESTORS', () => {
  it('unset, empty or only spaces is the office itself only', () => {
    for (const v of [undefined, '', '   ']) expect(parseFrameAncestors(v)).toEqual({ ok: true, origins: [] });
  });

  it('takes plain origins separated by spaces, normalised and each once', () => {
    expect(parseFrameAncestors(' https://Portal.Example  http://intranet.example:8080 https://portal.example:443 ')).toEqual({
      ok: true,
      origins: ['https://portal.example', 'http://intranet.example:8080'],
    });
  });

  it('accepts an IPv6 origin and a non-ASCII host, normalised', () => {
    expect(parseFrameAncestors('http://[::1]:8080 https://b\u00fccher.example')).toEqual({
      ok: true,
      origins: ['http://[::1]:8080', 'https://xn--bcher-kva.example'],
    });
  });

  const bad = [
    'portal.example',
    'ftp://portal.example',
    'https://portal.example/app',
    'https://portal.example/',
    'https://portal.example?x=1',
    'https://portal.example#x',
    'https://*.portal.example',
    'https://user@portal.example',
    'https://user:pass@portal.example',
    "'self'",
    '*',
    'https://portal.example,https://other.example',
    'https://ok.example nonsense',
    'https://portal.example;script-src',
    'https://portal.example;',
    'https://a;b.example',
    'https://por_tal.example',
    'https://portal.example$',
    'https://portal.example!',
  ];
  for (const value of bad) {
    it(`refuses ${JSON.stringify(value)} with one line naming the setting and not repeating it`, () => {
      const result = parseFrameAncestors(value);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toContain('FRAME_ANCESTORS');
      expect(result.error).not.toContain('\n');
      expect(result.error).not.toContain('pass');
    });
  }
});
