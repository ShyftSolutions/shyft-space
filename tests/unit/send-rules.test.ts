import { describe, expect, it } from 'vitest';
import { sendsCamera, sendsScreen } from '../../src/send-rules';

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
});
