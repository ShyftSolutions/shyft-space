import { describe, expect, it } from 'vitest';
import { clientAddress, parseTrustProxy, type TrustProxy } from '../../server/client-address';

function trust(value: string): TrustProxy {
  const parsed = parseTrustProxy(value);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.trust;
}

describe('TRUST_PROXY setting', () => {
  it('is off when unset, empty, 0 or false', () => {
    for (const value of [undefined, '', '0', 'false', ' FALSE ']) {
      const parsed = parseTrustProxy(value);
      expect(parsed).toEqual({ ok: true, trust: null });
    }
  });

  it('1, true and private trust loopback and private ranges', () => {
    for (const value of ['1', 'true', 'private', 'Private']) {
      const t = trust(value);
      expect(t).not.toBeNull();
      for (const ip of ['127.0.0.1', '127.9.9.9', '::1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.1.1', 'fd00::1', 'fe80::1']) {
        expect(clientAddress(ip, '203.0.113.9', t)).toBe('203.0.113.9');
      }
      for (const ip of ['172.32.0.1', '8.8.8.8', '2001:db8::1']) {
        expect(clientAddress(ip, '203.0.113.9', t)).toBe(ip);
      }
    }
  });

  it('accepts a comma list of IPs and CIDRs, IPv4 and IPv6', () => {
    const t = trust('10.42.0.0/16, 192.0.2.7, 2001:db8::/32, ::1');
    expect(clientAddress('10.42.3.4', '198.51.100.1', t)).toBe('198.51.100.1');
    expect(clientAddress('192.0.2.7', '198.51.100.1', t)).toBe('198.51.100.1');
    expect(clientAddress('192.0.2.8', '198.51.100.1', t)).toBe('192.0.2.8');
    expect(clientAddress('2001:db8::5', '198.51.100.1', t)).toBe('198.51.100.1');
    expect(clientAddress('::1', '198.51.100.1', t)).toBe('198.51.100.1');
    expect(clientAddress('10.43.0.1', '198.51.100.1', t)).toBe('10.43.0.1');
  });

  it('refuses malformed entries', () => {
    for (const value of ['10.0.0.0/99', 'abc', '10.0.0.1,', '::1/129', '1.2.3.4/x', '300.1.1.1']) {
      const parsed = parseTrustProxy(value);
      expect(parsed.ok, value).toBe(false);
    }
  });
});

describe('client address for the per-address limit', () => {
  const traefik = () => trust('10.42.0.0/16');

  it('ignores the header when TRUST_PROXY is off', () => {
    expect(clientAddress('10.42.0.7', '203.0.113.9', null)).toBe('10.42.0.7');
  });

  it('ignores a forged header from a peer that is not trusted', () => {
    expect(clientAddress('198.51.100.20', '203.0.113.9', traefik())).toBe('198.51.100.20');
  });

  it('takes the client from a Traefik-like chain', () => {
    expect(clientAddress('10.42.0.7', '203.0.113.9, 10.42.0.5', traefik())).toBe('203.0.113.9');
  });

  it('does not choose a spoofed left-most entry', () => {
    expect(clientAddress('10.42.0.7', '1.1.1.1, 203.0.113.9, 10.42.0.5', traefik())).toBe('203.0.113.9');
  });

  it('returns the left-most address when every hop is trusted', () => {
    expect(clientAddress('10.42.0.7', '10.42.0.1, 10.42.0.5', traefik())).toBe('10.42.0.1');
  });

  it('falls back to the peer with no header', () => {
    expect(clientAddress('10.42.0.7', undefined, traefik())).toBe('10.42.0.7');
    expect(clientAddress('10.42.0.7', '', traefik())).toBe('10.42.0.7');
  });

  it('handles IPv6 hops', () => {
    const t = trust('fd00::/8');
    expect(clientAddress('fd00::7', '2001:db8::9, fd00::5', t)).toBe('2001:db8::9');
  });

  it('normalises IPv4-mapped IPv6 addresses everywhere', () => {
    const t = traefik();
    expect(clientAddress('::ffff:10.42.0.7', '::ffff:203.0.113.9', t)).toBe('203.0.113.9');
    expect(clientAddress('::FFFF:198.51.100.20', '203.0.113.9', t)).toBe('198.51.100.20');
    expect(clientAddress('::ffff:198.51.100.20', undefined, null)).toBe('198.51.100.20');
  });

  it('stops at garbage in the header', () => {
    const t = traefik();
    expect(clientAddress('10.42.0.7', 'not-an-ip', t)).toBe('10.42.0.7');
    expect(clientAddress('10.42.0.7', '203.0.113.9, <script>, 10.42.0.5', t)).toBe('10.42.0.5');
    expect(clientAddress('10.42.0.7', 'garbage, 203.0.113.9', t)).toBe('203.0.113.9');
    expect(clientAddress('10.42.0.7', ',,,', t)).toBe('10.42.0.7');
  });

  it('joins several header values in order', () => {
    expect(clientAddress('10.42.0.7', ['1.1.1.1', '203.0.113.9, 10.42.0.5'], traefik())).toBe('203.0.113.9');
    expect(clientAddress('10.42.0.7', ['10.42.0.1', '10.42.0.5'], traefik())).toBe('10.42.0.1');
  });

  it('gives an empty key when the peer address is unknown, as today', () => {
    expect(clientAddress(undefined, '203.0.113.9', null)).toBe('');
    expect(clientAddress(undefined, '203.0.113.9', traefik())).toBe('');
  });
});
