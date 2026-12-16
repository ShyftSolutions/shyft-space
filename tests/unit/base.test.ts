import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyOfficeTag, at, base, portal, readOfficeTag, storageName } from '../../src/base';
import { deviceStorage, readLocal, writeLocal } from '../../src/storage';

const tagDoc = (attrs: Record<string, string> | null) => ({
  querySelector: () => (attrs === null ? null : { getAttribute: (n: string) => attrs[n] ?? null }),
}) as unknown as Pick<Document, 'querySelector'>;

afterEach(() => {
  applyOfficeTag({ base: '', portal: false });
  vi.unstubAllGlobals();
});

describe('reading the tag', () => {
  it('has no prefix and no portal without a document or a tag', () => {
    expect(readOfficeTag(undefined)).toEqual({ base: '', portal: false });
    expect(readOfficeTag(tagDoc(null))).toEqual({ base: '', portal: false });
  });

  it('takes a stand-in document without querySelector (a test) as no tag', () => {
    expect(readOfficeTag({} as unknown as Pick<Document, 'querySelector'>)).toEqual({ base: '', portal: false });
  });

  it('reads an empty tag as the plain office', () => {
    expect(readOfficeTag(tagDoc({ 'data-base': '', 'data-sign-in': '' }))).toEqual({ base: '', portal: false });
  });

  it('reads the prefix and the portal flag', () => {
    expect(readOfficeTag(tagDoc({ 'data-base': '/apps/office', 'data-sign-in': 'portal' }))).toEqual({ base: '/apps/office', portal: true });
  });

  it('ignores a prefix that is not plain path segments', () => {
    for (const bad of ['apps/office', '/apps/office/', '//evil.test', '/a/../b', 'https://x.test/apps', '/apps/a b', '/apps/"x']) {
      expect(readOfficeTag(tagDoc({ 'data-base': bad })).base).toBe('');
    }
  });

  it('is the plain office in unit tests, where there is no document', () => {
    expect(base).toBe('');
    expect(portal).toBe(false);
  });
});

describe('at()', () => {
  it('changes nothing without a prefix', () => {
    for (const p of ['/ws', '/api/me', 'rel/x.png', 'https://a.test/x']) expect(at(p)).toBe(p);
  });

  it('puts the prefix before a path that starts with one slash', () => {
    applyOfficeTag({ base: '/apps/office', portal: true });
    expect(at('/ws')).toBe('/apps/office/ws');
    expect(at('/api/layout?rev=3')).toBe('/apps/office/api/layout?rev=3');
    expect(at('/')).toBe('/apps/office/');
  });

  it('never prefixes twice', () => {
    applyOfficeTag({ base: '/apps/office', portal: true });
    expect(at(at('/ws'))).toBe('/apps/office/ws');
    expect(at('/apps/office')).toBe('/apps/office');
    expect(at('/apps/office?x=1')).toBe('/apps/office?x=1');
    // another app's name that merely starts the same is not ours
    expect(at('/apps/office-dev/x')).toBe('/apps/office/apps/office-dev/x');
  });

  it('leaves blob:, data:, full addresses, protocol-relative ones and relative paths alone', () => {
    applyOfficeTag({ base: '/apps/office', portal: true });
    for (const p of ['blob:https://a.test/1', 'data:image/png;base64,AAAA', 'http://a.test/x', 'https://a.test/x', '//cdn.test/x.png', 'sprites/a.png', '']) {
      expect(at(p)).toBe(p);
    }
  });
});

describe('storageName()', () => {
  it('is the name as it is without a prefix', () => {
    expect(storageName('shyft.perf')).toBe('shyft.perf');
  });

  it('puts the prefix in front behind a portal', () => {
    applyOfficeTag({ base: '/apps/office', portal: true });
    expect(storageName('shyft.perf')).toBe('/apps/office:shyft.perf');
  });
});

describe('the device storage', () => {
  function fakeStorage() {
    const data = new Map<string, string>();
    return {
      data,
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    };
  }

  it('keeps the plain names at the root', () => {
    const s = fakeStorage();
    vi.stubGlobal('localStorage', s);
    writeLocal('shyft-office:member', 'abc');
    expect([...s.data.keys()]).toEqual(['shyft-office:member']);
    expect(readLocal('shyft-office:member')).toBe('abc');
  });

  it('keeps the prefixed names behind a portal, for every way in', () => {
    const s = fakeStorage();
    vi.stubGlobal('localStorage', s);
    applyOfficeTag({ base: '/apps/office', portal: true });
    writeLocal('a', '1');
    deviceStorage()!.setItem('b', '2');
    expect([...s.data.keys()].sort()).toEqual(['/apps/office:a', '/apps/office:b']);
    expect(deviceStorage()!.getItem('b')).toBe('2');
    writeLocal('a', null);
    expect(readLocal('a')).toBeNull();
    expect([...s.data.keys()]).toEqual(['/apps/office:b']);
  });

  it('is undefined when there is no storage', () => {
    expect(deviceStorage()).toBeUndefined();
  });
});
