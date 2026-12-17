import { describe, expect, it } from 'vitest';
import { presenceLine } from '../../src/presence-lines';
import { RejoinQuiet } from '../../src/rejoin';

/** The page's join handler in miniature: the quiet window decides `returning`, the line comes from the function. */
const joined = (q: RejoinQuiet, memberId: string, name: string, now: number) =>
  presenceLine({ t: 'join', name, returning: q.isReturning(memberId, now) });

describe('presenceLine (the joined and left lines in the chat)', () => {
  it('a join and then a leave of the same member read "Ada joined", "Ada left"', () => {
    const q = new RejoinQuiet();
    expect(joined(q, 'm-ada', 'Ada', 1000)).toBe('Ada joined');
    q.forget('m-ada'); // the leave handler forgets the member first
    expect(presenceLine({ t: 'leave', name: 'Ada' })).toBe('Ada left');
  });

  it('a person who was here before a loss and comes back within the window gets no "joined" line, once', () => {
    const q = new RejoinQuiet();
    q.lost(['m-ada'], 0);
    q.back(100);
    expect(joined(q, 'm-ada', 'Ada', 5000)).toBeNull();
    expect(joined(q, 'm-ada', 'Ada', 6000)).toBe('Ada joined'); // the second time is news
  });

  it('someone who was not here before the loss reads "joined" during the window', () => {
    const q = new RejoinQuiet();
    q.lost(['m-ada'], 0);
    q.back(100);
    expect(joined(q, 'm-bea', 'Bea', 5000)).toBe('Bea joined');
  });

  it('a leave of a person the page never knew writes nothing', () => {
    expect(presenceLine({ t: 'leave', name: undefined })).toBeNull();
  });
});
