import { describe, expect, it } from 'vitest';
import { STATUS_MS, statusText } from '../../src/pointing/board';

describe('statusText', () => {
  const none = { refusal: null, note: null };
  it('is empty with nothing to say', () => {
    expect(statusText(none, 1000)).toBe('');
  });

  it('shows the last refusal for six seconds, in the server\'s words', () => {
    const s = { refusal: { text: 'It is not your turn.', at: 1000 }, note: null };
    expect(statusText(s, 1000 + STATUS_MS - 1)).toBe('It is not your turn.');
    expect(statusText(s, 1000 + STATUS_MS)).toBe('');
    expect(STATUS_MS).toBe(6000);
  });

  it('shows notes the same way, and the newer of the two wins', () => {
    const s = { refusal: { text: 'It is not your turn.', at: 1000 }, note: { text: 'Ana left the room: Ben is host until Ana is back', at: 2000 } };
    expect(statusText(s, 2500)).toBe('Ana left the room: Ben is host until Ana is back');
    expect(statusText({ ...s, refusal: { text: 'Too many changes at once.', at: 3000 } }, 3100)).toBe('Too many changes at once.');
  });
});
