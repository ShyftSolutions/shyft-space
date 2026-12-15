import { describe, expect, it } from 'vitest';
import { relayIce, relayLogin } from '../../server/turn';

describe('time-limited relay logins', () => {
  it('matches the shared-secret scheme the relay checks', () => {
    expect(relayLogin('north-wind-secret', 1765843200, '5f3a9c1e')).toEqual({
      username: '1765843200:5f3a9c1e',
      credential: 'StqQU52ucf9ML74qVcXd5AhO/+8=',
    });
  });

  it('stops working one lifetime after now, in whole seconds', () => {
    const turn = { urls: ['turn:relay.example:3478'], secret: 's', ttlS: 3600 };
    const entry = relayIce(turn, 1_765_843_200_999, 'abcdef01');
    // Exactly these three fields: nothing else of the relay settings, the secret least of all, goes to a browser.
    expect(entry).toEqual({ urls: 'turn:relay.example:3478', ...relayLogin('s', 1_765_843_200 + 3600, 'abcdef01') });
    expect(entry.username).toBe(`${1_765_843_200 + 3600}:abcdef01`);
  });

  it('keeps one address as a string and several as a list', () => {
    expect(relayIce({ urls: ['turn:a.example:3478'], secret: 's', ttlS: 600 }, 0, '00000000').urls).toBe('turn:a.example:3478');
    expect(relayIce({ urls: ['turn:a.example:3478', 'turns:a.example:5349'], secret: 's', ttlS: 600 }, 0, '00000000').urls).toEqual([
      'turn:a.example:3478',
      'turns:a.example:5349',
    ]);
  });

  it('gives each login its own random tag', () => {
    const turn = { urls: ['turn:a.example:3478'], secret: 's', ttlS: 600 };
    const a = relayIce(turn, 1000);
    const b = relayIce(turn, 1000);
    expect(a.username).toMatch(/^\d+:[0-9a-f]{8}$/);
    expect(b.username).toMatch(/^\d+:[0-9a-f]{8}$/);
    expect(a.username).not.toBe(b.username);
    expect(a.credential).not.toBe(b.credential);
  });
});
