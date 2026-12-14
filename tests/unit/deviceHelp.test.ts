import { describe, expect, it } from 'vitest';
import { deviceHelp, postDeviceHelp } from '../../src/deviceHelp';

/** A stand-in for the chat log: system lines are the only thing the helper touches. */
function chat() {
  const lines: string[] = [];
  return { lines, last: () => lines[lines.length - 1], add: (t: string) => lines.push(t) };
}

describe('deviceHelp', () => {
  it('explains a blocked camera or microphone', () => {
    expect(deviceHelp('NotAllowedError')).toContain('blocked');
  });
});

describe('postDeviceHelp', () => {
  it('puts the message in chat once for one blocked attempt', () => {
    const c = chat();
    postDeviceHelp('NotAllowedError', c.last(), c.add);
    expect(c.lines).toHaveLength(1);
  });

  it('does not repeat the same message when the mic and then the camera are blocked back to back', () => {
    const c = chat();
    postDeviceHelp('NotAllowedError', c.last(), c.add); // mic
    postDeviceHelp('NotAllowedError', c.last(), c.add); // camera
    expect(c.lines).toHaveLength(1);
  });

  it('posts again once something else was said in between', () => {
    const c = chat();
    postDeviceHelp('NotAllowedError', c.last(), c.add);
    c.add('sanjay: hi');
    postDeviceHelp('NotAllowedError', c.last(), c.add);
    expect(c.lines).toHaveLength(3);
  });

  it('tells the caller whether it was posted, so a toast can stand in for the skipped line', () => {
    const c = chat();
    expect(postDeviceHelp('NotAllowedError', c.last(), c.add)).toBe(true);
    expect(postDeviceHelp('NotAllowedError', c.last(), c.add)).toBe(false);
  });
});
