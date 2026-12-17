import { describe, expect, it } from 'vitest';
import { hasRed, tuneVoice } from '../../src/voice-sdp';
import { eightAnswerFromA, eightOfferFromB, fourAnswerFromB, fourOfferFromA } from './fixtures/voice-sdp';

// The session part and each m= section, each with its own line endings, so a test can say "only this one changed".
const parts = (sdp: string): string[] => sdp.split(/(?=^m=)/m);
const lines = (text: string): string[] => text.split(/\r?\n/);
const OPUS_FIRST = 'm=audio 9 UDP/TLS/RTP/SAVPF 111 63 9 0 8 13 110 126';
const RED_FIRST = 'm=audio 9 UDP/TLS/RTP/SAVPF 63 111 9 0 8 13 110 126';
const ALL = [
  ['four, offer from A', fourOfferFromA],
  ['four, answer from B', fourAnswerFromB],
  ['eight, offer from B', eightOfferFromB],
  ['eight, answer from A', eightAnswerFromA],
] as const;

// Rewrite only the lines of one section (index in parts(), 1 = first m= line).
const editSection = (sdp: string, index: number, edit: (line: string) => string | null): string => {
  const p = parts(sdp);
  p[index] = p[index]
    .split('\r\n')
    .map((l) => (l === '' ? l : edit(l)))
    .filter((l): l is string => l !== null)
    .join('\r\n');
  return p.join('');
};
const withoutRed = (sdp: string, index: number): string =>
  editSection(sdp, index, (l) => {
    if (/^a=(rtpmap|fmtp):63 /.test(l)) return null;
    return l.startsWith('m=audio') ? l.replace(' 63 ', ' ') : l;
  });

describe('the fixtures are real two-person descriptions', () => {
  it('have four sections for the four-slot ones and eight for the eight-slot ones', () => {
    expect(parts(fourOfferFromA)).toHaveLength(5);
    expect(parts(fourAnswerFromB)).toHaveLength(5);
    expect(parts(eightOfferFromB)).toHaveLength(9);
    expect(parts(eightAnswerFromA)).toHaveLength(9);
  });
});

describe('tuning the voice of one audio slot', () => {
  it('adds usedtx and puts red first in the slot asked for, in a four-slot description', () => {
    const out = parts(tuneVoice(fourOfferFromA, '0', { twice: true }));
    const before = parts(fourOfferFromA);
    expect(out[1].split('\r\n')[0]).toBe(RED_FIRST);
    expect(lines(out[1])).toContain('a=fmtp:111 minptime=10;useinbandfec=1;usedtx=1');
    // the session part and every other section are the very same text
    expect(out[0]).toBe(before[0]);
    expect(out.slice(2)).toEqual(before.slice(2));
  });

  it('changes only the one audio slot even though the other audio slot has the same payload numbers', () => {
    const out = parts(tuneVoice(fourOfferFromA, '3', { twice: true }));
    const before = parts(fourOfferFromA);
    expect(out.slice(0, 4)).toEqual(before.slice(0, 4));
    expect(out[4].split('\r\n')[0]).toBe(RED_FIRST);
    expect(lines(out[4])).toContain('a=fmtp:111 minptime=10;useinbandfec=1;usedtx=1');
    expect(out[4]).not.toBe(before[4]);
  });

  it('works in an eight-slot description for the other person\'s slots (mid 4) and leaves the first four alone', () => {
    const out = parts(tuneVoice(eightOfferFromB, '4', { twice: true }));
    const before = parts(eightOfferFromB);
    expect(out[5].split('\r\n')[0]).toBe(RED_FIRST);
    expect(lines(out[5])).toContain('a=fmtp:111 minptime=10;useinbandfec=1;usedtx=1');
    for (const i of [0, 1, 2, 3, 4, 6, 7, 8]) expect(out[i]).toBe(before[i]);
  });

  it('works on answers as well as offers, in both sizes', () => {
    const four = parts(tuneVoice(fourAnswerFromB, '0', { twice: true }));
    expect(four[1].split('\r\n')[0]).toBe(RED_FIRST);
    const eight = parts(tuneVoice(eightAnswerFromA, '0', { twice: false }));
    expect(lines(eight[1])).toContain('a=fmtp:111 minptime=10;useinbandfec=1;usedtx=1');
    expect(eight.slice(2)).toEqual(parts(eightAnswerFromA).slice(2));
  });

  it('keeps opus first and only adds the silence setting when voice is not sent twice', () => {
    const out = parts(tuneVoice(fourOfferFromA, '0', { twice: false }));
    expect(out[1].split('\r\n')[0]).toBe(OPUS_FIRST);
    expect(lines(out[1])).toContain('a=fmtp:111 minptime=10;useinbandfec=1;usedtx=1');
  });

  it('turns red-first back into opus-first when twice goes from true to false', () => {
    const on = tuneVoice(fourOfferFromA, '0', { twice: true });
    const off = tuneVoice(on, '0', { twice: false });
    expect(parts(off)[1].split('\r\n')[0]).toBe(OPUS_FIRST);
    expect(off).toBe(tuneVoice(fourOfferFromA, '0', { twice: false })); // the same as if it had never been on
  });

  it('writes the m= line even when it was already red-first, so it can be put back', () => {
    const redFirst = editSection(fourOfferFromA, 1, (l) => (l.startsWith('m=audio') ? RED_FIRST : l));
    expect(parts(tuneVoice(redFirst, '0', { twice: false }))[1].split('\r\n')[0]).toBe(OPUS_FIRST);
  });

  it('keeps every other payload in its old order, whichever one opus or red stood at', () => {
    const shuffled = editSection(fourOfferFromA, 1, (l) => (l.startsWith('m=audio') ? 'm=audio 9 UDP/TLS/RTP/SAVPF 9 63 0 111 8 13 110 126' : l));
    expect(parts(tuneVoice(shuffled, '0', { twice: true }))[1].split('\r\n')[0]).toBe('m=audio 9 UDP/TLS/RTP/SAVPF 63 9 0 111 8 13 110 126');
    expect(parts(tuneVoice(shuffled, '0', { twice: false }))[1].split('\r\n')[0]).toBe('m=audio 9 UDP/TLS/RTP/SAVPF 111 9 63 0 8 13 110 126');
  });

  it('leaves opus first and adds the silence setting when the slot has no red', () => {
    const noRed = withoutRed(fourOfferFromA, 1);
    const out = parts(tuneVoice(noRed, '0', { twice: true }));
    expect(out[1].split('\r\n')[0]).toBe('m=audio 9 UDP/TLS/RTP/SAVPF 111 9 0 8 13 110 126');
    expect(lines(out[1])).toContain('a=fmtp:111 minptime=10;useinbandfec=1;usedtx=1');
  });

  it('ignores a red line whose number is not on the m= line', () => {
    const off = editSection(fourOfferFromA, 1, (l) => (l.startsWith('m=audio') ? l.replace(' 63 ', ' ') : l));
    expect(parts(tuneVoice(off, '0', { twice: true }))[1].split('\r\n')[0]).toBe('m=audio 9 UDP/TLS/RTP/SAVPF 111 9 0 8 13 110 126');
  });

  it('adds an fmtp line right after the opus line when opus has none', () => {
    const noFmtp = editSection(fourOfferFromA, 1, (l) => (l === 'a=fmtp:111 minptime=10;useinbandfec=1' ? null : l));
    const out = lines(parts(tuneVoice(noFmtp, '0', { twice: false }))[1]);
    const at = out.indexOf('a=rtpmap:111 opus/48000/2');
    expect(out[at + 1]).toBe('a=fmtp:111 usedtx=1');
    expect(out.filter((l) => l.startsWith('a=fmtp:111'))).toHaveLength(1);
  });

  it('turns usedtx=0 into usedtx=1 where it stands, and does not add a second one', () => {
    const off = editSection(fourOfferFromA, 1, (l) => (l.startsWith('a=fmtp:111') ? 'a=fmtp:111 minptime=10;usedtx=0;useinbandfec=1' : l));
    const out = lines(parts(tuneVoice(off, '0', { twice: false }))[1]);
    expect(out).toContain('a=fmtp:111 minptime=10;usedtx=1;useinbandfec=1');
    expect(out.join('\n')).not.toContain('usedtx=0');
    expect(out.join('\n').match(/usedtx/g)).toHaveLength(1);
  });

  it('leaves usedtx=1 as it is', () => {
    const on = editSection(fourOfferFromA, 1, (l) => (l.startsWith('a=fmtp:111') ? 'a=fmtp:111 usedtx=1;minptime=10' : l));
    expect(tuneVoice(on, '0', { twice: false })).toBe(on);
  });

  it('takes the opus number from the slot\'s own rtpmap, not from the first audio slot', () => {
    // slot 3 uses opus 109 and red 100 here, slot 0 keeps 111 and 63
    const renumbered = editSection(fourOfferFromA, 4, (l) => {
      if (l.startsWith('m=audio')) return 'm=audio 9 UDP/TLS/RTP/SAVPF 109 100 9 0 8 13 110 126';
      if (/^a=(rtpmap|fmtp|rtcp-fb):(111|63) /.test(l)) return l.replace(':111 ', ':109 ').replace(':63 ', ':100 ').replace('111/111', '109/109');
      return l;
    });
    const out = parts(tuneVoice(renumbered, '3', { twice: true }));
    expect(out[4].split('\r\n')[0]).toBe('m=audio 9 UDP/TLS/RTP/SAVPF 100 109 9 0 8 13 110 126');
    expect(lines(out[4])).toContain('a=fmtp:109 minptime=10;useinbandfec=1;usedtx=1');
    expect(out.slice(0, 4)).toEqual(parts(renumbered).slice(0, 4));
  });

  it('reads the codec name in any letter case', () => {
    const upper = editSection(fourOfferFromA, 1, (l) => (l === 'a=rtpmap:111 opus/48000/2' ? 'a=rtpmap:111 OPUS/48000/2' : l === 'a=rtpmap:63 red/48000/2' ? 'a=rtpmap:63 RED/48000/2' : l));
    const out = parts(tuneVoice(upper, '0', { twice: true }));
    expect(out[1].split('\r\n')[0]).toBe(RED_FIRST);
    expect(lines(out[1])).toContain('a=fmtp:111 minptime=10;useinbandfec=1;usedtx=1');
  });
});

describe('finding the slot', () => {
  it('returns the same text for a mid that is not in the description', () => {
    expect(tuneVoice(fourOfferFromA, '9', { twice: true })).toBe(fourOfferFromA);
  });

  it('returns the same text when there is no mid yet', () => {
    expect(tuneVoice(fourOfferFromA, null, { twice: true })).toBe(fourOfferFromA);
    expect(tuneVoice(fourOfferFromA, '', { twice: true })).toBe(fourOfferFromA);
  });

  it('matches the whole mid: 3 does not match 30, and 30 does not match 3', () => {
    const tens = fourOfferFromA.replace('a=mid:3', 'a=mid:30');
    expect(tuneVoice(tens, '3', { twice: true })).toBe(tens);
    expect(tuneVoice(tens, '30', { twice: true })).not.toBe(tens);
    const one = fourOfferFromA.replace('a=mid:0', 'a=mid:10');
    expect(tuneVoice(one, '1', { twice: true })).toBe(one); // 1 is a video slot here anyway, and 10 is not 1
  });

  it('leaves a video slot alone, even though it also offers red', () => {
    expect(tuneVoice(fourOfferFromA, '1', { twice: true })).toBe(fourOfferFromA);
    expect(tuneVoice(eightOfferFromB, '6', { twice: false })).toBe(eightOfferFromB);
  });

  it('ignores an a=mid line that stands in the session part', () => {
    const odd = fourOfferFromA.replace('v=0\r\n', 'v=0\r\na=mid:7\r\n');
    expect(tuneVoice(odd, '7', { twice: true })).toBe(odd);
  });

  it('returns the same text when the slot has no opus', () => {
    const none = editSection(fourOfferFromA, 1, (l) => (/^a=(rtpmap|fmtp|rtcp-fb):111 /.test(l) ? null : l));
    expect(tuneVoice(none, '0', { twice: true })).toBe(none);
  });

  it('returns the same text when the opus number is not on the m= line', () => {
    const off = editSection(fourOfferFromA, 1, (l) => (l.startsWith('m=audio') ? l.replace(' 111 ', ' ') : l));
    expect(tuneVoice(off, '0', { twice: true })).toBe(off);
  });

  it('returns the same text for empty or unreadable text, and never throws', () => {
    for (const junk of ['', '\n', 'hello', 'm=audio', 'm=audio\r\na=mid:0', '\u0000\u0001\r\n\r\n', 'a=mid:0\r\nm=audio 9 X 111\r\na=rtpmap:111 opus/48000/2']) {
      expect(() => tuneVoice(junk, '0', { twice: true })).not.toThrow();
      expect(tuneVoice(junk, '0', { twice: true })).toBe(junk);
    }
  });

  it('does not throw for a value that is not text', () => {
    // a caller bug must not break a call; the cast is how the test hands in the wrong type
    const notText = undefined as unknown as string;
    expect(tuneVoice(notText, '0', { twice: true })).toBe(notText);
  });
});

describe('line endings and repeats', () => {
  it('keeps CRLF endings, with no bare line feed added', () => {
    const out = tuneVoice(fourOfferFromA, '0', { twice: true });
    expect(out.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
  });

  it('keeps LF endings and gives the same lines as the CRLF text', () => {
    const lf = fourOfferFromA.replace(/\r\n/g, '\n');
    const out = tuneVoice(lf, '0', { twice: true });
    expect(out).not.toContain('\r');
    expect(out).toBe(tuneVoice(fourOfferFromA, '0', { twice: true }).replace(/\r\n/g, '\n'));
  });

  it('keeps a description that has no final line ending without one', () => {
    const bare = fourOfferFromA.replace(/\r\n$/, '');
    const out = tuneVoice(bare, '0', { twice: true });
    expect(out.endsWith('\r\n')).toBe(false);
    expect(out + '\r\n').toBe(tuneVoice(fourOfferFromA, '0', { twice: true }));
  });

  for (const [name, text] of ALL) {
    for (const mid of ['0', '3', '4', '7']) {
      for (const twice of [true, false]) {
        it(`gives the same text when applied twice (${name}, mid ${mid}, twice ${twice})`, () => {
          const once = tuneVoice(text, mid, { twice });
          expect(tuneVoice(once, mid, { twice })).toBe(once);
        });
      }
    }
  }

  it('gives the same text when applied twice with no red, with no fmtp and with usedtx=0', () => {
    const noRed = withoutRed(fourOfferFromA, 1);
    const noFmtp = editSection(fourOfferFromA, 1, (l) => (l.startsWith('a=fmtp:111') ? null : l));
    const zero = editSection(fourOfferFromA, 1, (l) => (l.startsWith('a=fmtp:111') ? 'a=fmtp:111 usedtx=0' : l));
    for (const text of [noRed, noFmtp, zero]) {
      for (const twice of [true, false]) {
        const once = tuneVoice(text, '0', { twice });
        expect(tuneVoice(once, '0', { twice })).toBe(once);
      }
    }
  });
});

describe('does a slot offer red', () => {
  it('says yes for an audio slot that lists red and has it on the m= line', () => {
    for (const [, text] of ALL) expect(hasRed(text, '0')).toBe(true);
    expect(hasRed(eightOfferFromB, '4')).toBe(true);
    expect(hasRed(eightOfferFromB, '7')).toBe(true);
  });

  it('says no for a slot without red, even when another audio slot has it', () => {
    const noRed = withoutRed(fourOfferFromA, 1);
    expect(hasRed(noRed, '0')).toBe(false);
    expect(hasRed(noRed, '3')).toBe(true);
  });

  it('says no for a red line whose number is not on the m= line', () => {
    const off = editSection(fourOfferFromA, 1, (l) => (l.startsWith('m=audio') ? l.replace(' 63 ', ' ') : l));
    expect(hasRed(off, '0')).toBe(false);
  });

  it('says no for a video slot (its red is a different codec), an unknown mid, no mid and unreadable text', () => {
    expect(hasRed(fourOfferFromA, '1')).toBe(false);
    expect(hasRed(fourOfferFromA, '9')).toBe(false);
    expect(hasRed(fourOfferFromA, null)).toBe(false);
    expect(hasRed('', '0')).toBe(false);
    expect(hasRed('garbage', '0')).toBe(false);
    expect(hasRed(fourOfferFromA.replace('a=mid:3', 'a=mid:30'), '3')).toBe(false);
  });

  it('is the same answer after the text was tuned', () => {
    expect(hasRed(tuneVoice(fourOfferFromA, '0', { twice: true }), '0')).toBe(true);
    expect(hasRed(tuneVoice(withoutRed(fourOfferFromA, 1), '0', { twice: true }), '0')).toBe(false);
  });
});
