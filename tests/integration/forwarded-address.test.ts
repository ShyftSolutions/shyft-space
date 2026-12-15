import { afterEach, describe, expect, it } from 'vitest';
import type { RunningServer } from '../../server/app';
import { parseTrustProxy, type TrustProxy } from '../../server/client-address';
import { newMemberId, startTestServer } from './helpers';

// The join screen's character lookup is limited per address as well as per member id. Behind a proxy every request
// arrives from the proxy, so with TRUST_PROXY the address is read from X-Forwarded-For; never without it.

let server: RunningServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

const trust = (value: string): TrustProxy => {
  const r = parseTrustProxy(value);
  if (!r.ok) throw new Error(r.error);
  return r.trust;
};

/** Asks for a new member's character each time, so only the per-address limit can refuse. */
const lookup = (forwardedFor: string) =>
  fetch(`http://127.0.0.1:${server!.port}/api/character`, { headers: { 'x-shyft-member': newMemberId(), 'x-forwarded-for': forwardedFor } }).then((r) => r.status);

describe('the per-address limit and X-Forwarded-For', () => {
  it('ignores the header by default: three lookups from one peer, the third is refused', async () => {
    server = await startTestServer({ characterIpPerMinute: 2 });
    expect(await lookup('203.0.113.1')).toBe(200);
    expect(await lookup('203.0.113.2')).toBe(200);
    expect(await lookup('203.0.113.3')).toBe(429);
  });

  it('with a trusted proxy, counts each forwarded address on its own', async () => {
    server = await startTestServer({ characterIpPerMinute: 2, trustProxy: trust('private') }); // the test peer is 127.0.0.1
    expect(await lookup('203.0.113.1')).toBe(200);
    expect(await lookup('203.0.113.1')).toBe(200);
    expect(await lookup('203.0.113.2')).toBe(200);
    expect(await lookup('203.0.113.1')).toBe(429);
  });

  it('a forged left-most entry does not give a new key', async () => {
    server = await startTestServer({ characterIpPerMinute: 2, trustProxy: trust('private') });
    expect(await lookup('198.51.100.7, 203.0.113.1')).toBe(200);
    expect(await lookup('198.51.100.8, 203.0.113.1')).toBe(200);
    expect(await lookup('198.51.100.9, 203.0.113.1')).toBe(429);
  });

  it('a header from a peer that is not a trusted proxy changes nothing', async () => {
    server = await startTestServer({ characterIpPerMinute: 2, trustProxy: trust('10.0.0.1') });
    expect(await lookup('203.0.113.1')).toBe(200);
    expect(await lookup('203.0.113.2')).toBe(200);
    expect(await lookup('203.0.113.3')).toBe(429);
  });

  it('keeps 300 a minute when not set', async () => {
    server = await startTestServer();
    for (let i = 0; i < 5; i++) expect(await lookup('203.0.113.1')).toBe(200);
  });
});
