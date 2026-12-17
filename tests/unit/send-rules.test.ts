import { describe, expect, it } from 'vitest';
import { MAX_TWICE_PEOPLE, sendsCamera, sendsScreen, voiceTwice } from '../../src/send-rules';

describe('what a person sends to each linked peer', () => {
  it('sends the camera only to a conversation, and only when the big-meeting cap allows it', () => {
    expect(sendsCamera('conversation', true)).toBe(true);
    expect(sendsCamera('conversation', false)).toBe(false);
    expect(sendsCamera('ambient', true)).toBe(false); // a pod neighbour overhears the voice, never sees the camera
    expect(sendsCamera('ambient', false)).toBe(false);
    expect(sendsCamera(undefined, true)).toBe(false); // an unknown link sends nothing
  });

  it('sends a screen share only to a conversation', () => {
    expect(sendsScreen('conversation')).toBe(true);
    expect(sendsScreen('ambient')).toBe(false);
    expect(sendsScreen(undefined)).toBe(false);
  });

  it('sends the voice twice only to a conversation of at most eight people counting yourself', () => {
    expect(MAX_TWICE_PEOPLE).toBe(8);
    expect(voiceTwice('conversation', 2)).toBe(true);
    expect(voiceTwice('conversation', 8)).toBe(true);
    expect(voiceTwice('conversation', 9)).toBe(false);
  });

  it('sends the voice once to a pod neighbour who overhears it, however small the group', () => {
    expect(voiceTwice('ambient', 2)).toBe(false);
    expect(voiceTwice('ambient', 9)).toBe(false);
  });

  it('sends the voice once on an unknown link', () => {
    expect(voiceTwice(undefined, 2)).toBe(false);
  });
});
