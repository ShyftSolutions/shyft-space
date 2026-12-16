import { describe, expect, it } from 'vitest';
import { acceptsGzip } from '../../server/quake';
import { MAX_SAVE_CHARS, MAX_SAVES, MAX_SAVES_CHARS, checkSave, fitsSaves, readQuakeIndex } from '../../shared/quake';

const index = () => ({
  installed: true,
  version: '0123456789ab',
  files: [{ name: 'pak0.pak', size: 5 }, { name: 'licence.txt', size: 3 }],
  credits: [{ name: 'LibreQuake', what: 'the levels', source: 'https://example.org/src', licences: [{ label: 'BSD', file: 'licence.txt' }] }],
});

describe('readQuakeIndex', () => {
  it('reads both shapes and keeps only the known fields', () => {
    expect(readQuakeIndex({ installed: false, extra: 1 })).toEqual({ installed: false });
    expect(readQuakeIndex({ ...index(), extra: 1 })).toEqual(index());
  });

  it.each([
    ['nothing', null],
    ['a list', []],
    ['no installed', {}],
    ['a bad version', { ...index(), version: '../x' }],
    ['no files', { ...index(), files: [] }],
    ['a bad file name', { ...index(), files: [{ name: '../x', size: 1 }], credits: [] }],
    ['the same file twice', { ...index(), files: [{ name: 'a', size: 1 }, { name: 'a', size: 1 }], credits: [] }],
    ['a bad size', { ...index(), files: [{ name: 'a', size: -1 }], credits: [] }],
    ['no credits', { ...index(), credits: undefined }],
    ['a source that is not https', { ...index(), credits: [{ ...index().credits[0], source: 'javascript:alert(1)' }] }],
    ['a licence that is not one of the files', { ...index(), credits: [{ ...index().credits[0], licences: [{ label: 'x', file: 'y' }] }] }],
  ])('refuses %s', (_what, json) => {
    expect(readQuakeIndex(json)).toBeNull();
  });
});

describe('checkSave', () => {
  it('takes saved games and settings of the engine', () => {
    for (const name of ['fte/quick.sav', 'fte/lq_quick.sav', 'id1/fte.cfg', 'fte/My Save-2.v1.sav', 'fte/my save-1.2.sav', `fte/${'a'.repeat(64)}.sav`]) {
      expect(checkSave(name, 'x\u0000ÿ'), name).toEqual({ ok: true });
    }
    expect(checkSave('fte/a.sav', 'x'.repeat(MAX_SAVE_CHARS)).ok).toBe(true);
  });

  it.each([
    'quick.sav', '/fte/a.sav', 'fte/../a.sav', 'fte/a..sav', 'fte/.a.sav', 'fte/a/b.sav', 'fte\\a.sav', 'fte/a.exe', 'fte/.sav',
    `fte/${'a'.repeat(65)}.sav`, 'fte/a.sav\n', 'id1/a.sav', 'id1/other.cfg', 'id1/fte.sav', 'id1/fte.cfg\n', 'id1/sub/fte.cfg', 'fte/x/y.sav', 'xid1/fte.cfg', 'fte/fte.cfg', 'fte/config.cfg', 'fte/autoexec.cfg', 'fte/default.cfg', '__proto__', '', 7, undefined,
  ])('refuses the name %j in plain words', (name) => {
    const r = checkSave(name, 'x');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toMatch(/name/);
  });

  it('refuses a text that is too long, not a text, or holds more than bytes', () => {
    expect(checkSave('fte/a.sav', 'x'.repeat(MAX_SAVE_CHARS + 1))).toEqual({ ok: false, reason: 'It is too big: one save can be at most 2 MB.' });
    expect(checkSave('fte/a.sav', 7).ok).toBe(false);
    expect(checkSave('fte/a.sav', 'aĀ').ok).toBe(false);
  });
});

describe('fitsSaves', () => {
  const saves = (count: number, size = 1) => Array.from({ length: count }, (_, i) => ({ name: `fte/${i}.sav`, size }));

  it('takes the 64th save and refuses the 65th; saving over an old one still works', () => {
    expect(fitsSaves(saves(MAX_SAVES - 1), 'fte/new.sav', 1)).toEqual({ ok: true });
    expect(fitsSaves(saves(MAX_SAVES), 'fte/new.sav', 1)).toEqual({
      ok: false,
      reason: 'You have 64 saves, the most the office keeps. Save over one of them instead.',
    });
    expect(fitsSaves(saves(MAX_SAVES), 'fte/3.sav', 1)).toEqual({ ok: true });
  });

  it('counts all saves together, and only the difference when one is replaced', () => {
    const full = saves(16, MAX_SAVES_CHARS / 16);
    expect(fitsSaves(full.slice(1), 'fte/new.sav', MAX_SAVES_CHARS / 16).ok).toBe(true);
    expect(fitsSaves(full, 'fte/new.sav', 1).ok).toBe(false);
    expect(fitsSaves(full, 'fte/3.sav', MAX_SAVES_CHARS / 16).ok).toBe(true);
    expect(fitsSaves(full, 'fte/3.sav', MAX_SAVES_CHARS / 16 + 1).ok).toBe(false);
  });
});

describe('acceptsGzip', () => {
  it.each([
    ['gzip', true], ['gzip, deflate, br', true], ['br;q=1.0, GZIP;q=0.5', true], ['*', true], ['*;q=0, gzip', true],
    ['gzip;q=0', false], ['gzip; q=0.000, *', false], ['br', false], ['identity', false], ['', false], ['gzip;q=x', false], [undefined, false],
  ])('%j: %s', (header, yes) => {
    expect(acceptsGzip(header)).toBe(yes);
  });
});
