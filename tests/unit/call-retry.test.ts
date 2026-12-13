import { describe, expect, it } from 'vitest';
import {
  FollowLimit,
  MAX_REBUILDS,
  RETRY_WAITS_MS,
  RebuildQueue,
  acceptSignal,
  makeGen,
  retryDelay,
  tagSignal,
  watchdogStep,
  type AcceptInput,
  type WatchdogInput,
} from '../../src/call-retry';

const offer = { type: 'offer' as const, sdp: 'x' };
const answer = { type: 'answer' as const, sdp: 'x' };

function accept(over: Partial<AcceptInput> & Pick<AcceptInput, 'msg'>) {
  return acceptSignal({ myGen: 'mine', remoteGen: undefined, polite: true, hasRemote: false, stable: true, makingOffer: false, answerPending: false, ...over });
}

describe('connection tags', () => {
  it('makes a short random tag', () => {
    const tags = new Set(Array.from({ length: 50 }, () => makeGen()));
    expect(tags.size).toBe(50);
    for (const t of tags) expect(t).toMatch(/^[a-z0-9]{8}$/);
  });

  it('adds my tag, and the other side\'s once it is known, at the top level', () => {
    expect(tagSignal({ description: offer }, 'mine')).toEqual({ description: offer, gen: 'mine' });
    expect(tagSignal({ candidate: { candidate: 'c' } }, 'mine', 'theirs')).toEqual({ candidate: { candidate: 'c' }, gen: 'mine', to: 'theirs' });
  });
});

describe('acceptSignal: what to do with an incoming call-setup message', () => {
  it('hands a message without a tag to the old handling', () => {
    expect(accept({ msg: { description: offer } })).toBe('legacy');
    expect(accept({ msg: { candidate: { candidate: 'c' } } })).toBe('legacy');
  });

  it('drops a tag that is not a string of 1 to 32 characters', () => {
    for (const gen of ['', 'x'.repeat(33), 5, null, {}, []]) expect(accept({ msg: { gen, description: offer } })).toBe('drop');
    for (const to of ['', 'x'.repeat(33), 5, null]) expect(accept({ msg: { gen: 'g', to, description: answer } })).toBe('drop');
    expect(accept({ msg: { gen: 'x'.repeat(32), description: offer } })).toBe('accept');
  });

  it('drops anything that is neither a description nor a candidate', () => {
    expect(accept({ msg: { gen: 'g' } })).toBe('drop');
    expect(accept({ msg: { gen: 'g', description: { type: 'rollback' } } })).toBe('drop');
  });

  it('drops a message addressed to an older connection of mine', () => {
    expect(accept({ msg: { gen: 'g', to: 'old', description: offer } })).toBe('drop');
    expect(accept({ msg: { gen: 'g', to: 'old', description: answer } })).toBe('drop');
    expect(accept({ msg: { gen: 'g', to: 'old', candidate: {} }, remoteGen: 'g' })).toBe('drop');
  });

  it('accepts a first offer, with or without the address', () => {
    expect(accept({ msg: { gen: 'g', description: offer } })).toBe('accept');
    expect(accept({ msg: { gen: 'g', to: 'mine', description: offer } })).toBe('accept');
  });

  it('accepts a renegotiation offer from the connection it already knows, follows one from a new connection', () => {
    expect(accept({ msg: { gen: 'g', description: offer }, remoteGen: 'g', hasRemote: true })).toBe('accept');
    expect(accept({ msg: { gen: 'g2', description: offer }, remoteGen: 'g', hasRemote: true })).toBe('follow');
    expect(accept({ msg: { gen: 'g2', description: offer }, remoteGen: 'g', hasRemote: true, polite: false })).toBe('follow');
  });

  it('ignores a colliding offer on the impolite side, as before', () => {
    expect(accept({ msg: { gen: 'g', description: offer }, polite: false, stable: false })).toBe('ignore');
    expect(accept({ msg: { gen: 'g', description: offer }, polite: false, makingOffer: true })).toBe('ignore');
    expect(accept({ msg: { gen: 'g2', description: offer }, polite: false, stable: false, remoteGen: 'g', hasRemote: true })).toBe('ignore');
  });

  it('takes an offer that arrives while the answer to my own offer is still being applied (answer pending)', () => {
    const base = { msg: { gen: 'g', description: offer }, polite: false, stable: false, remoteGen: 'g', hasRemote: true };
    expect(accept({ ...base, answerPending: true })).toBe('accept');
    expect(accept({ ...base, answerPending: false })).toBe('ignore');
    expect(accept({ ...base, answerPending: true, makingOffer: true })).toBe('ignore'); // a real collision
    expect(accept({ ...base, answerPending: true, msg: { gen: 'g2', description: offer } })).toBe('follow'); // new tag: follow as usual
  });

  it('does not rebuild a polite connection whose answer to its own first offer is being applied', () => {
    const base = { msg: { gen: 'new', description: offer }, polite: true, hasRemote: false, stable: false };
    expect(accept({ ...base, answerPending: true })).toBe('accept'); // the offer queues behind the answer
    expect(accept({ ...base, answerPending: false })).toBe('follow');
  });

  it('follows, never rolls back, a first offer that meets a polite connection with an offer of its own pending (E1)', () => {
    // never seen this tag before, no remote description yet, own fallback offer already sent
    expect(accept({ msg: { gen: 'new', description: offer }, polite: true, hasRemote: false, stable: false })).toBe('follow');
    expect(accept({ msg: { gen: 'new', description: offer }, polite: true, hasRemote: false, stable: true, makingOffer: true })).toBe('follow');
  });

  it('keeps the usual collision rule for a polite connection that already has a remote description', () => {
    expect(accept({ msg: { gen: 'g', description: offer }, remoteGen: 'g', hasRemote: true, stable: false })).toBe('accept');
  });

  it('accepts an answer only when it is addressed to this connection', () => {
    expect(accept({ msg: { gen: 'g', to: 'mine', description: answer } })).toBe('accept');
    expect(accept({ msg: { gen: 'g', description: answer } })).toBe('drop');
  });

  it('accepts a candidate only from the connection whose offer or answer was taken', () => {
    expect(accept({ msg: { gen: 'g', candidate: {} }, remoteGen: 'g' })).toBe('accept');
    expect(accept({ msg: { gen: 'g', to: 'mine', candidate: {} }, remoteGen: 'g' })).toBe('accept');
    expect(accept({ msg: { gen: 'other', candidate: {} }, remoteGen: 'g' })).toBe('drop');
    expect(accept({ msg: { gen: 'g', candidate: {} } })).toBe('drop');
  });
});

describe('FollowLimit', () => {
  it('allows 5 follows per peer in 10 s, then allows again after the window', () => {
    const f = new FollowLimit();
    for (let i = 0; i < 5; i++) expect(f.allow('p', i * 100)).toBe(true);
    expect(f.allow('p', 600)).toBe(false);
    expect(f.allow('q', 600)).toBe(true); // another peer has its own count
    expect(f.allow('p', 9999)).toBe(false);
    expect(f.allow('p', 10000)).toBe(true); // the first one left the window
    expect(f.allow('p', 10001)).toBe(false); // a refused follow does not count, but the window is full again
  });
});

describe('RebuildQueue', () => {
  it('releases in arrival order, at most 4 in any second', () => {
    const q = new RebuildQueue();
    for (let i = 0; i < 45; i++) q.push(`p${i}`);
    q.push('p0'); // already queued
    expect(q.size).toBe(45);
    const out: { id: string; at: number }[] = [];
    for (let t = 0; t <= 20000; t += 50) for (const id of q.due(t)) out.push({ id, at: t });
    expect(out.map((o) => o.id)).toEqual(Array.from({ length: 45 }, (_, i) => `p${i}`));
    for (const { at } of out) expect(out.filter((o) => o.at >= at && o.at < at + 1000).length).toBeLessThanOrEqual(4);
    expect(q.size).toBe(0);
  });

  it('drops a peer that is unlinked, and everything on clear', () => {
    const q = new RebuildQueue();
    q.push('a');
    q.push('b');
    q.remove('a');
    expect(q.due(0)).toEqual(['b']);
    q.push('c');
    q.clear();
    expect(q.size).toBe(0);
    expect(q.due(5000)).toEqual([]);
  });
});

describe('retryDelay', () => {
  it('waits 6, 12, 24, 24 s, then stays at 24, plus 0 to 25 % jitter', () => {
    expect(RETRY_WAITS_MS).toEqual([6000, 12000, 24000, 24000]);
    expect(MAX_REBUILDS).toBe(4);
    expect([0, 1, 2, 3, 4, 9].map((a) => retryDelay(a, 0))).toEqual([6000, 12000, 24000, 24000, 24000, 24000]);
    expect(retryDelay(0, 1)).toBe(7500);
    expect(retryDelay(2, 0.5)).toBe(27000);
  });
});

describe('watchdogStep', () => {
  const base: WatchdogInput = { ice: 'checking', polite: false, attempt: 0, wasConnected: false, restarted: false, hasRemote: false, legacy: false };
  const step = (over: Partial<WatchdogInput>) => watchdogStep({ ...base, ...over });

  it('does nothing for a connection that is up', () => {
    expect(step({ ice: 'connected' })).toBe('ok');
    expect(step({ ice: 'completed', attempt: 3 })).toBe('ok');
    expect(step({ ice: 'connected', polite: true })).toBe('ok');
  });

  it('never rebuilds on the polite side', () => {
    for (const ice of ['new', 'checking', 'disconnected', 'failed'] as const) expect(step({ ice, polite: true, wasConnected: true })).toBe('wait');
  });

  it('rebuilds at once a connection that never connected', () => {
    expect(step({ ice: 'new' })).toBe('rebuild');
    expect(step({ ice: 'checking', hasRemote: true })).toBe('rebuild'); // a new peer that shows tags
    expect(step({ ice: 'checking', attempt: 3 })).toBe('rebuild');
  });

  it('gives up after 4 attempts', () => {
    expect(step({ attempt: 4 })).toBe('give-up');
    expect(step({ attempt: 4, wasConnected: true })).toBe('give-up');
  });

  it('first tries restartIce on a connection that was up, then rebuilds', () => {
    expect(step({ ice: 'disconnected', wasConnected: true })).toBe('restart');
    expect(step({ ice: 'failed', wasConnected: true, restarted: true, attempt: 1 })).toBe('rebuild');
  });

  it('walks a connection that was up through restart at 6 s, then rebuilds at +12, +24, +24, then gives up', () => {
    const steps = [
      step({ ice: 'failed', wasConnected: true, restarted: false, attempt: 0 }),
      step({ ice: 'failed', wasConnected: true, restarted: true, attempt: 1 }),
      step({ ice: 'failed', attempt: 2 }), // the rebuilt connection never connected
      step({ ice: 'failed', attempt: 3 }),
      step({ ice: 'failed', attempt: 4 }),
    ];
    expect(steps).toEqual(['restart', 'rebuild', 'rebuild', 'rebuild', 'give-up']);
  });

  it('never rebuilds a legacy peer mid-call: at most 4 restarts, then give-up (E3, M1)', () => {
    const seen: string[] = [];
    let attempt = 0;
    for (let i = 0; i < 8; i++) {
      const s = step({ ice: 'disconnected', legacy: true, hasRemote: true, wasConnected: true, restarted: true, attempt });
      seen.push(s);
      if (s === 'restart') attempt++;
    }
    expect(seen.filter((s) => s === 'restart')).toHaveLength(4);
    expect(seen).not.toContain('rebuild');
    expect(seen.slice(4)).toEqual(['give-up', 'give-up', 'give-up', 'give-up']);
  });

  it('may rebuild a legacy peer that has no remote description yet (stuck today anyway)', () => {
    expect(step({ ice: 'new', legacy: true, hasRemote: false })).toBe('rebuild');
  });
});
