import { describe, expect, it } from 'vitest';
import { foldText, shareTooFar, stageStatus, thumbText } from '../../src/shareStage';

// Three people in a row on the open floor: the one at the end hears of a share from the other end, but is not linked to the sharer.
describe('a share that cannot reach you', () => {
  const links = [{ peer: 'ana' }];
  const item = (sharer: string, now: readonly { peer: string }[]) => ({ name: 'Bo', self: false, tooFar: shareTooFar(sharer, 'me', now) });

  it('a linked sharer says Connecting until the first frame, then nothing, then paused', () => {
    const c = item('ana', links);
    expect(c.tooFar).toBe(false);
    expect(stageStatus(c, null)).toBe("Connecting to Bo's screen…");
    expect(stageStatus(c, 100)).toBe('');
    expect(stageStatus(c, 3001)).toBe("Bo's screen is paused");
  });

  it('a sharer who is not linked says Move closer, never Connecting or paused', () => {
    const c = item('bo', links);
    expect(c.tooFar).toBe(true);
    for (const ago of [null, 100, 60_000]) expect(stageStatus(c, ago)).toBe('Move closer to Bo to see their screen');
  });

  it('once linked it is Connecting, then the picture', () => {
    const c = item('bo', [...links, { peer: 'bo' }]);
    expect(stageStatus(c, null)).toBe("Connecting to Bo's screen…");
    expect(stageStatus(c, 20)).toBe('');
  });

  it('your own share is never too far', () => {
    expect(shareTooFar('me', 'me', [])).toBe(false);
  });

  it('the folded line and the small pictures say it too', () => {
    const far = item('bo', links);
    const near = item('bo', [{ peer: 'bo' }]);
    expect(foldText(far)).toBe('Bo is sharing, move closer to see it');
    expect(foldText(near)).toBe('Bo is sharing');
    expect(thumbText(far)).toBe('Bo · move closer');
    expect(thumbText(near)).toBe('Bo');
  });
});
