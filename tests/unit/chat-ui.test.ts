import { describe, expect, it } from 'vitest';
import { chatBadgeDelta, type ChatLineKind } from '../../src/hudText';

describe('chatBadgeDelta (the unread badge on the Chat button)', () => {
  it('counts other people\'s lines while the chat is closed', () => {
    expect(chatBadgeDelta('person', false)).toBe(1);
  });
  it('does not count your own lines', () => {
    expect(chatBadgeDelta('own', false)).toBe(0);
    expect(chatBadgeDelta('own', true)).toBe(0);
  });
  it('does not count system lines (welcome, joined/left, the blocked camera or microphone help)', () => {
    expect(chatBadgeDelta('system', false)).toBe(0);
    expect(chatBadgeDelta('system', true)).toBe(0);
  });
  it('does not count anything that arrives while the chat is open (it is being read)', () => {
    expect(chatBadgeDelta('person', true)).toBe(0);
  });
  it('is 0 or 1 for every kind and state', () => {
    for (const kind of ['person', 'own', 'system'] as ChatLineKind[]) for (const open of [true, false]) {
      expect([0, 1]).toContain(chatBadgeDelta(kind, open));
    }
  });
  it('three lines from someone else while closed make a badge of 3, a "joined" line in between makes no difference', () => {
    let badge = 0;
    for (const kind of ['person', 'system', 'person', 'person'] as ChatLineKind[]) badge += chatBadgeDelta(kind, false);
    expect(badge).toBe(3);
  });
});
