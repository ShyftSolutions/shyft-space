// Who the character card is for: the name it starts with, the name that is entered, and whose saved name and look it may use.
// Where people sign in at a provider the saved profile belongs to the account that saved it; with sign-in off, or behind a portal,
// the profile is read and written as it always was.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyOfficeTag } from '../../src/base';
import { enteredName, firstName, getMemberId, loadProfile, saveProfile, useMemberId, type Profile } from '../../src/join';

const LOOK = { shirt: '#112233', hair: '#111111', skin: '#8d5524' };
const profile = (name: string, look = LOOK): Profile => ({ name, look, avatar: { kind: 'built-in', look } });
const ALEX = '0d1f5c3e-6a2b-4c8d-9e7f-1a2b3c4d5e6f';
const SAM = '7a9b2c4d-1e3f-4a5b-8c6d-0e1f2a3b4c5d';

describe('the name the card starts with', () => {
  it('is the saved name, else the account\'s, else empty', () => {
    expect(firstName('Lex', 'Alex')).toBe('Lex');
    expect(firstName(undefined, 'Alex')).toBe('Alex');
    expect(firstName('', 'Alex')).toBe('Alex');
    expect(firstName(undefined, undefined)).toBe('');
    expect(firstName('Lex', undefined)).toBe('Lex');
    expect(firstName('', undefined)).toBe('');
  });

  it('cuts a long account name to 24 units, between whole characters', () => {
    expect(firstName(undefined, 'A'.repeat(40))).toBe('A'.repeat(24));
    const family = '\u{1F468}‍\u{1F469}‍\u{1F467}'; // one character, 8 units
    expect(firstName(undefined, family.repeat(4))).toBe(family.repeat(3));
  });
});

describe('the name that is entered', () => {
  it('is the typed name, else the account\'s, else Guest', () => {
    expect(enteredName('  Lex  ', 'Alex')).toBe('Lex');
    expect(enteredName('', 'Alex')).toBe('Alex'); // an emptied field is the account's name, never Guest
    expect(enteredName('   ', 'Alex')).toBe('Alex');
    expect(enteredName('', undefined)).toBe('Guest');
    expect(enteredName('x'.repeat(30), 'Alex')).toBe('x'.repeat(24));
  });
});

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});
afterEach(() => {
  applyOfficeTag({ base: '', portal: false });
  vi.unstubAllGlobals();
});

describe('the saved name and look', () => {
  it('belong to the account that saved them', () => {
    applyOfficeTag({ base: '', portal: false, oidc: true });
    useMemberId(ALEX);
    saveProfile(profile('Lex'));
    expect(JSON.parse(store.get('shyft-office:profile')!).account).toBe(ALEX);
    expect(loadProfile()).toMatchObject({ name: 'Lex', look: LOOK });
    useMemberId(SAM);
    expect(loadProfile()).toBeNull(); // Alex's name and look are not Sam's
    useMemberId(ALEX);
    expect(loadProfile()?.name).toBe('Lex');
  });

  it('never hand the account on: what is read is the profile alone', () => {
    applyOfficeTag({ base: '', portal: false, oidc: true });
    useMemberId(ALEX);
    saveProfile(profile('Lex'));
    expect(Object.keys(loadProfile()!).sort()).toEqual(['avatar', 'look', 'name']);
  });

  it('count for whoever comes first when saved before sign-in came', () => {
    store.set('shyft-office:profile', JSON.stringify(profile('Old')));
    applyOfficeTag({ base: '', portal: false, oidc: true });
    useMemberId(SAM);
    expect(loadProfile()?.name).toBe('Old');
    saveProfile(profile('Sammy'));
    expect(JSON.parse(store.get('shyft-office:profile')!).account).toBe(SAM);
  });

  it('are read and written as today with sign-in off', () => {
    saveProfile(profile('Lex'));
    expect(JSON.parse(store.get('shyft-office:profile')!)).toEqual(profile('Lex')); // no account beside it
    expect(loadProfile()).toEqual(profile('Lex'));
    store.set('shyft-office:profile', JSON.stringify({ ...profile('Other'), account: ALEX }));
    expect(loadProfile()?.name).toBe('Other'); // with sign-in off nothing is compared
  });

  it('are read and written as today behind a portal', () => {
    applyOfficeTag({ base: '/apps/o', portal: true });
    saveProfile(profile('Lex'));
    expect(JSON.parse(store.get('/apps/o:shyft-office:profile')!)).toEqual(profile('Lex'));
  });

  it('a damaged entry is no profile', () => {
    applyOfficeTag({ base: '', portal: false, oidc: true });
    store.set('shyft-office:profile', '{nope');
    expect(loadProfile()).toBeNull();
  });
});

describe('the id of the browser', () => {
  it('is never read or written where people sign in at a provider', () => {
    store.set('shyft-office:member', 'stored-by-an-old-visit');
    applyOfficeTag({ base: '', portal: false, oidc: true });
    useMemberId(ALEX);
    expect(getMemberId()).toBe(ALEX);
    expect(store.get('shyft-office:member')).toBe('stored-by-an-old-visit');
    expect([...store.keys()]).toEqual(['shyft-office:member']);
  });

  it('is not the stored one either when no account has given an id: a fresh one, and the store as it was', async () => {
    vi.resetModules();
    const fresh = await import('../../src/join');
    const base = await import('../../src/base');
    store.set('shyft-office:member', 'stored-by-an-old-visit');
    base.applyOfficeTag({ base: '', portal: false, oidc: true });
    const id = fresh.getMemberId(); // no useMemberId before it
    expect(id).not.toBe('stored-by-an-old-visit');
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(fresh.getMemberId()).toBe(id);
    expect([...store.entries()]).toEqual([['shyft-office:member', 'stored-by-an-old-visit']]);
  });
});
