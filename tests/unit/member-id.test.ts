import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isUuid } from '../../shared/member';
import { getMemberId as getMemberIdFromJoin, newMemberUuid } from '../../src/join';
import { getMemberId, savedBoardHello } from '../../src/member';
import { readLocal, writeLocal } from '../../src/storage';

// The test runner has no localStorage, which is exactly a browser that blocks site data.
describe('getMemberId without storage', () => {
  it('gives the same id every time in one page, so the player and the join message agree', () => {
    const first = getMemberId();
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(getMemberId()).toBe(first);
    expect(getMemberId()).toBe(first);
  });
});

describe('storage helpers', () => {
  it('read null and ignore writes when there is no storage, without throwing', () => {
    expect(() => writeLocal('k', 'v')).not.toThrow();
    expect(readLocal('k')).toBeNull();
    expect(() => writeLocal('k', null)).not.toThrow();
  });
});

// A plain http page at a LAN address is not a secure context: crypto.randomUUID does not exist there.
describe('newMemberUuid without crypto.randomUUID', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('still makes a version 4 id the server accepts, and a different one each time', () => {
    vi.stubGlobal('crypto', { getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto), randomUUID: undefined });
    const a = newMemberUuid();
    const b = newMemberUuid();
    expect(isUuid(a)).toBe(true);
    expect(a[14]).toBe('4');
    expect('89ab').toContain(a[19]);
    expect(a).toBe(a.toLowerCase());
    expect(b).not.toBe(a);
  });
});

// The board page reads what the office saved on this device, and never makes or writes an id of its own.
describe('src/member.ts', () => {
  const read = (p: string) => readFileSync(p, 'utf8');

  it('holds the member id and profile code, and imports nothing from art, render, media or main', () => {
    const src = read('src/member.ts');
    const imports = [...src.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    for (const bad of ['art', 'render2d', 'render3d', 'mesh3d', 'media', 'main', 'session', 'join']) {
      expect(imports.filter((i) => i.endsWith(`/${bad}`)), bad).toEqual([]);
    }
    expect(src).toMatch(/export function getMemberId/);
    expect(src).toMatch(/export function loadProfile/);
  });

  it('is re-exported by join.ts so every importer is unchanged', () => {
    const join = read('src/join.ts');
    expect(join).toMatch(/from '\.\/member'/);
    expect(join).not.toMatch(/function getMemberId|function loadProfile/);
    expect(getMemberIdFromJoin).toBe(getMemberId);
  });
});

describe('savedBoardHello', () => {
  const UUID = 'AAAAAAAA-1111-4222-8333-444444444444';
  const keep = new Map<string, string>();
  const stubStorage = () =>
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => keep.get(k) ?? null,
      setItem: (k: string, v: string) => void keep.set(k, v),
      removeItem: (k: string) => void keep.delete(k),
    });
  afterEach(() => {
    vi.unstubAllGlobals();
    keep.clear();
  });

  it('is null with no storage at all', () => {
    expect(savedBoardHello()).toBeNull();
  });

  it('is the saved member id (lower-cased) and name when both are there', () => {
    keep.set('shyft-office:member', UUID);
    keep.set('shyft-office:profile', JSON.stringify({ name: ' Maya ', look: {} }));
    stubStorage();
    expect(savedBoardHello()).toEqual({ memberId: UUID.toLowerCase(), name: 'Maya' });
  });

  it('is null when the id is missing, not a uuid, or the name is missing or empty', () => {
    stubStorage();
    keep.set('shyft-office:profile', JSON.stringify({ name: 'Maya' }));
    expect(savedBoardHello()).toBeNull();
    keep.set('shyft-office:member', 'not-a-uuid');
    expect(savedBoardHello()).toBeNull();
    keep.set('shyft-office:member', UUID);
    keep.set('shyft-office:profile', JSON.stringify({ name: '   ' }));
    expect(savedBoardHello()).toBeNull();
    keep.set('shyft-office:profile', '{damaged');
    expect(savedBoardHello()).toBeNull();
    keep.delete('shyft-office:profile');
    expect(savedBoardHello()).toBeNull();
  });

  it('never creates or writes an id', () => {
    stubStorage();
    const writes = vi.spyOn(localStorage, 'setItem');
    expect(savedBoardHello()).toBeNull();
    expect(writes).not.toHaveBeenCalled();
    expect(keep.has('shyft-office:member')).toBe(false);
  });
});
