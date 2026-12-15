import { describe, expect, it } from 'vitest';
import { OPEN_FLOOR_NAME, placeChipText } from '../../src/hudText';

describe('placeChipText', () => {
  const at = (over: Partial<Parameters<typeof placeChipText>[0]> = {}) => placeChipText({ place: 'Meeting Room B', isPrivate: false, others: 3, talking: 0, ...over });

  it('names the room and counts the office: "4 in the office" is you and three others', () => {
    expect(at()).toEqual({ name: 'Meeting Room B', count: '4 in the office', privateMark: '', label: 'Meeting Room B, 4 in the office' });
  });
  it('says "Just you" when nobody else is here', () => {
    expect(at({ others: 0 }).count).toBe('Just you');
    expect(at({ others: 0 }).label).toBe('Meeting Room B, Just you');
  });
  it('says how many are talking when you are in a conversation (you included)', () => {
    expect(at({ talking: 3 }).count).toBe('3 talking');
    expect(at({ talking: 2, others: 9 }).count).toBe('2 talking');
  });
  it('one person is not a conversation', () => {
    expect(at({ talking: 1 }).count).toBe('4 in the office');
    expect(at({ talking: 1, others: 0 }).count).toBe('Just you');
  });
  it('a private room carries "Private" in the text and in the label, in either view', () => {
    const r = at({ isPrivate: true, talking: 2 });
    expect(r.privateMark).toBe('Private');
    expect(r.label).toBe('Meeting Room B, Private, 2 talking');
    expect(at({ isPrivate: false }).privateMark).toBe('');
  });
  it('on the open floor it names the open office', () => {
    expect(at({ place: null }).name).toBe(OPEN_FLOOR_NAME);
    expect(at({ place: undefined }).name).toBe(OPEN_FLOOR_NAME);
    expect(at({ place: '   ' }).name).toBe(OPEN_FLOOR_NAME);
    expect(at({ place: null }).label).toBe(`${OPEN_FLOOR_NAME}, 4 in the office`);
  });
  it('keeps a long name whole (the style sheet cuts it with an ellipsis; the label says it all)', () => {
    const long = 'The very long name of a meeting room that nobody could fit';
    expect(at({ place: long }).name).toBe(long);
    expect(at({ place: long }).label.startsWith(long)).toBe(true);
  });
  it('trims the name and tolerates odd counts', () => {
    expect(at({ place: '  Lounge ' }).name).toBe('Lounge');
    expect(at({ others: -2 }).count).toBe('Just you');
    expect(at({ others: Number.NaN }).count).toBe('Just you');
    expect(at({ others: 29.9 }).count).toBe('30 in the office');
  });
});
