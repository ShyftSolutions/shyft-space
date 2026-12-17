// The page as an office with sign-in serves it: its one tag says how people sign in, and nothing about who is asking.
import { afterEach, describe, expect, it } from 'vitest';
import type { RunningServer } from '../../server/app';
import { startTestServer } from './helpers';
import { distFolder } from './portal-helpers';
import { ALEX, meOf, signInAs, startSignedInOffice, type SignedInOffice } from './sign-in-helpers';

let office: SignedInOffice | undefined;
let off: RunningServer | undefined;
afterEach(async () => {
  await office?.close();
  await off?.close();
  office = off = undefined;
});

const page = async (port: number, cookie?: string) => {
  const res = await fetch(`http://localhost:${port}/`, { headers: cookie ? { cookie } : {} });
  return { status: res.status, cache: res.headers.get('cache-control'), html: await res.text() };
};

describe('the page of an office with sign-in', () => {
  it('says oidc in its tag, and is byte for byte the same signed in or not', async () => {
    office = await startSignedInOffice({ server: { distDir: distFolder() } });
    const cookie = await signInAs(office.port, 'alex');
    expect((await meOf(office.port, cookie)).body.memberId).toBe(ALEX);

    const signedOut = await page(office.port);
    expect(signedOut.status).toBe(200);
    expect(signedOut.cache).toBe('no-cache');
    expect(signedOut.html).toContain('<meta name="office" data-base="" data-sign-in="oidc" />');
    expect(await page(office.port, cookie)).toEqual(signedOut);
  });

  it('keeps the tag empty with sign-in off', async () => {
    off = await startTestServer({ distDir: distFolder() });
    const got = await page(off.port);
    expect(got.cache).toBe('no-cache');
    expect(got.html).toContain('<meta name="office" data-base="" data-sign-in="" />');
  });
});
