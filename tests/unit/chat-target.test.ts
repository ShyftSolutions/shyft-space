import { describe, expect, it } from 'vitest';
import { CHAT_HOLD_TEXT, JOINING_MS, chatEnter, linkState } from '../../src/chat-target';

describe('linkState (how far a fresh connection is from knowing who is nearby)', () => {
  it('is off while the page is not online, whatever else is known', () => {
    expect(linkState({ online: false, firstLinksAt: null, now: 5000 })).toBe('off');
    expect(linkState({ online: false, firstLinksAt: 100, now: 5000 })).toBe('off');
  });

  it('is joining while no links message has come on this connection', () => {
    expect(linkState({ online: true, firstLinksAt: null, now: 0 })).toBe('joining');
    expect(linkState({ online: true, firstLinksAt: null, now: 60_000 })).toBe('joining');
  });

  it('is joining until 1,000 ms after the first links message, and on from then', () => {
    expect(JOINING_MS).toBe(1000);
    expect(linkState({ online: true, firstLinksAt: 2000, now: 2000 })).toBe('joining');
    expect(linkState({ online: true, firstLinksAt: 2000, now: 2999 })).toBe('joining');
    expect(linkState({ online: true, firstLinksAt: 2000, now: 3000 })).toBe('on');
    expect(linkState({ online: true, firstLinksAt: 2000, now: 90_000 })).toBe('on');
  });

  it('goes back to joining when the time is reset on a loss and a new connection starts', () => {
    expect(linkState({ online: true, firstLinksAt: 2000, now: 10_000 })).toBe('on');
    expect(linkState({ online: false, firstLinksAt: 2000, now: 10_100 })).toBe('off');
    expect(linkState({ online: true, firstLinksAt: null, now: 10_200 })).toBe('joining');
  });
});

describe('chatEnter (what Enter in the chat box does)', () => {
  it('holds the line while joining: text and focus stay, nothing is sent, the notice shows', () => {
    expect(chatEnter('joining', 'hello')).toEqual({ kind: 'hold', notice: CHAT_HOLD_TEXT });
  });

  it('says the exact sentence', () => {
    expect(CHAT_HOLD_TEXT).toBe('Still connecting. Your line is here; press Enter again in a moment.');
  });

  it('sends once the links are known, and shows a line only to yourself while off', () => {
    expect(chatEnter('on', 'hello')).toEqual({ kind: 'send' });
    expect(chatEnter('off', 'hello')).toEqual({ kind: 'local' });
  });

  it('an empty box just closes, in every state, and takes the notice away', () => {
    for (const s of ['off', 'joining', 'on'] as const) {
      expect(chatEnter(s, '')).toEqual({ kind: 'close' });
    }
  });
});
