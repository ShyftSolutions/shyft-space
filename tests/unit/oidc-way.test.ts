// Sign-in at a provider (the tag says `oidc`): reading the tag, reading the answer of /api/me, and the words of each card.
import { afterEach, describe, expect, it } from 'vitest';
import { applyOfficeTag, oidc, readOfficeTag } from '../../src/base';
import { OIDC_CARDS, oidcStartCard, readOidcProbe } from '../../src/oidc-way';

const tagDoc = (attrs: Record<string, string>) => ({
  querySelector: () => ({ getAttribute: (n: string) => attrs[n] ?? null }),
}) as unknown as Pick<Document, 'querySelector'>;

afterEach(() => applyOfficeTag({ base: '', portal: false }));

describe('the tag', () => {
  it('says oidc only when the tag says oidc', () => {
    expect(readOfficeTag(tagDoc({ 'data-base': '', 'data-sign-in': 'oidc' }))).toEqual({ base: '', portal: false, oidc: true });
    expect(readOfficeTag(tagDoc({ 'data-base': '', 'data-sign-in': '' }))).toEqual({ base: '', portal: false });
    expect(readOfficeTag(tagDoc({ 'data-base': '/apps/o', 'data-sign-in': 'portal' }))).toEqual({ base: '/apps/o', portal: true });
  });

  it('is applied, and taken away again', () => {
    applyOfficeTag({ base: '', portal: false, oidc: true });
    expect(oidc).toBe(true);
    applyOfficeTag({ base: '', portal: false });
    expect(oidc).toBe(false);
  });
});

const ON = { signIn: 'on', signedIn: true, memberId: 'm-1', name: 'Alex' };

describe('reading the answer of /api/me', () => {
  it('401 is out, with the note when it is one of the three', () => {
    expect(readOidcProbe(401, 'basic', { signIn: 'on', signedIn: false })).toEqual({ kind: 'out' });
    for (const note of ['signed-out', 'failed', 'unreachable']) {
      expect(readOidcProbe(401, 'basic', { signIn: 'on', signedIn: false, note })).toEqual({ kind: 'out', note });
    }
    expect(readOidcProbe(401, 'basic', { signIn: 'on', signedIn: false, note: 'dunno' })).toEqual({ kind: 'out' });
    expect(readOidcProbe(401, 'basic', undefined)).toEqual({ kind: 'out' });
    expect(readOidcProbe(401, 'basic', { note: 7 })).toEqual({ kind: 'out' });
  });

  it('a 200 that says signed in is the person, and never has an end', () => {
    expect(readOidcProbe(200, 'basic', ON)).toEqual({ kind: 'in', me: { memberId: 'm-1', name: 'Alex' } });
    const p = readOidcProbe(200, 'basic', { ...ON, endsInMs: 5000 });
    expect(p.kind).toBe('in');
    if (p.kind === 'in') expect('endsInMs' in p.me).toBe(false);
  });

  it('everything else is unknown', () => {
    const cases: [number, string, unknown][] = [
      [200, 'basic', { signIn: 'off' }],
      [200, 'basic', { ...ON, signIn: 'off' }],
      [200, 'basic', { ...ON, signedIn: false }],
      [200, 'basic', { ...ON, memberId: '' }],
      [200, 'basic', { ...ON, memberId: 3 }],
      [200, 'basic', { ...ON, name: undefined }],
      [200, 'basic', undefined],
      [200, 'basic', null],
      [200, 'basic', 'text'],
      [403, 'basic', {}],
      [429, 'basic', {}],
      [500, 'basic', {}],
      [503, 'basic', {}],
      [302, 'basic', {}],
      [0, 'opaqueredirect', undefined],
      [401, 'opaqueredirect', undefined],
      [0, 'error', undefined],
    ];
    for (const [status, type, body] of cases) expect(readOidcProbe(status, type, body), `${status} ${type}`).toEqual({ kind: 'unknown' });
  });
});

describe('the cards', () => {
  it('have the words of the plan', () => {
    expect(OIDC_CARDS.welcome).toMatchObject({ title: 'Shyft Office', text: 'Sign in with your Shyft account to come in.', button: 'Sign in with Shyft', href: '/auth/start', role: 'dialog' });
    expect(OIDC_CARDS['signed-out']).toMatchObject({ title: 'Signed out', text: "You're signed out of the office. Sign in again to come back.", button: 'Sign in with Shyft', href: '/auth/start', role: 'alertdialog' });
    expect(OIDC_CARDS.failed).toMatchObject({ title: "Sign-in didn't work", text: 'Try again. If it keeps happening, ask your office admin.', button: 'Try again', href: '/auth/start', role: 'alertdialog' });
    expect(OIDC_CARDS.unreachable).toMatchObject({ title: 'Sign-in is unavailable', text: "Shyft sign-in can't be reached right now. Try again in a minute.", button: 'Try again', href: '/auth/start', role: 'alertdialog' });
    expect(OIDC_CARDS['back-to-call']).toMatchObject({ title: "You're signed in again", text: 'Go back to the tab with your call. You can close this one.', button: 'Use this tab instead', href: '/', role: 'alertdialog', focus: 'box' });
  });

  it('only back-to-call keeps the focus on the box', () => {
    for (const [name, words] of Object.entries(OIDC_CARDS)) expect('focus' in words, name).toBe(name === 'back-to-call');
  });

  it('the start card follows the note, and is welcome without a known one', () => {
    expect(oidcStartCard({ kind: 'out' })).toBe(OIDC_CARDS.welcome);
    expect(oidcStartCard({ kind: 'out', note: 'failed' })).toBe(OIDC_CARDS.failed);
    expect(oidcStartCard({ kind: 'out', note: 'unreachable' })).toBe(OIDC_CARDS.unreachable);
    expect(oidcStartCard({ kind: 'out', note: 'signed-out' })).toBe(OIDC_CARDS['signed-out']);
    expect(oidcStartCard({ kind: 'out', note: 'other' })).toBe(OIDC_CARDS.welcome);
    expect(oidcStartCard({ kind: 'no-access' })).toBe(OIDC_CARDS.welcome);
  });
});
