import { describe, expect, it } from 'vitest';
import { cleanName } from '../../server/app';

const EMOJI = '\u{1F600}'; // 2 UTF-16 units
const FAMILY = '\u{1F468}‍\u{1F469}‍\u{1F467}'; // 8 UTF-16 units, one character
const loneSurrogate = (s: string) => /\p{Cs}/u.test(s);

describe('cleanName', () => {
  it('keeps a plain name', () => {
    expect(cleanName('Ann')).toBe('Ann');
  });

  it('trims spaces', () => {
    expect(cleanName('  Ann  ')).toBe('Ann');
  });

  it('cuts a long ASCII name to 24', () => {
    expect(cleanName('a'.repeat(40))).toBe('a'.repeat(24));
  });

  it('drops an emoji that would be cut in half at 24', () => {
    const out = cleanName('a'.repeat(23) + EMOJI);
    expect(out).toBe('a'.repeat(23));
    expect(loneSurrogate(out)).toBe(false);
  });

  it('keeps a whole emoji that fits in 24', () => {
    const out = cleanName('a'.repeat(22) + EMOJI);
    expect(out).toBe('a'.repeat(22) + EMOJI);
    expect(out.length).toBe(24);
  });

  it('drops a joined family emoji whole when it does not fit', () => {
    expect(FAMILY.length).toBe(8);
    const out = cleanName('a'.repeat(20) + FAMILY);
    expect(out).toBe('a'.repeat(20));
    expect(loneSurrogate(out)).toBe(false);
  });

  it('removes line breaks, tabs and other control characters', () => {
    expect(cleanName('A\nB\tC\u0007')).toBe('ABC');
    expect(cleanName('\nAnn\n')).toBe('Ann');
    expect(cleanName('An\u0085n')).toBe('Ann');
  });

  it('removes a lone emoji half left by the page cutting the name first', () => {
    expect(cleanName('a'.repeat(23) + '\ud83e')).toBe('a'.repeat(23));
    expect(cleanName('\ud83e')).toBe('Guest');
  });

  it('removes line and paragraph separators', () => {
    expect(cleanName('A\u2028B\u2029C')).toBe('ABC');
  });

  it('keeps twelve whole emoji (24 units)', () => {
    expect(cleanName(EMOJI.repeat(12))).toBe(EMOJI.repeat(12));
  });

  it('removes direction characters, so a name cannot reverse what follows it', () => {
    expect(cleanName('Ann\u202EnimdA')).toBe('AnnnimdA');
    for (const c of ['\u202A', '\u202B', '\u202C', '\u202D', '\u2066', '\u2067', '\u2068', '\u2069', '\u200E', '\u200F', '\u061C']) {
      expect(cleanName('A' + c + 'B')).toBe('AB');
    }
    expect(cleanName('\u202E')).toBe('Guest');
  });

  it('keeps a joined emoji whole and an Arabic name unchanged', () => {
    const family = '\u{1F468}‍\u{1F469}‍\u{1F467}';
    expect(cleanName(family)).toBe(family);
    expect(cleanName('سارة')).toBe('سارة');
  });

  it('falls back to Guest when nothing is left', () => {
    expect(cleanName('\n\n')).toBe('Guest');
    expect(cleanName('')).toBe('Guest');
  });

  it('falls back to another name when one is given, and only when nothing is left', () => {
    expect(cleanName('‮\n', 'Alex Rivera')).toBe('Alex Rivera');
    expect(cleanName(undefined, 'Alex Rivera')).toBe('Alex Rivera');
    expect(cleanName(' Lex ', 'Alex Rivera')).toBe('Lex');
  });

  it('handles non-string input', () => {
    expect(cleanName(undefined)).toBe('Guest');
    expect(cleanName(null)).toBe('Guest');
    expect(cleanName(42)).toBe('42');
  });
});
