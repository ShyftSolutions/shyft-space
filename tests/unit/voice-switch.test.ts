import { describe, expect, it } from 'vitest';
import { SWITCH_AFTER_MS, SWITCH_AFTER_POLITE_MS, SWITCH_GAP_MS, SWITCH_TRIES, VoiceSwitch } from '../../src/voice-switch';

const always = () => true;

describe('constants', () => {
  it('the side that offers first waits 2 s, the polite side 5 s, and one person leaves per 250 ms', () => {
    expect(SWITCH_AFTER_MS).toBe(2000);
    expect(SWITCH_AFTER_POLITE_MS).toBe(5000);
    expect(SWITCH_GAP_MS).toBe(250);
  });
});

describe('who is due', () => {
  it('nobody differs: nobody is due and there is nothing to wait for', () => {
    const s = new VoiceSwitch();
    expect(s.release(0, always)).toBeNull();
    expect(s.nextIn(0)).toBeNull();
    expect(s.size).toBe(0);
  });

  it('the side that offers first is due after 2 s, not before', () => {
    const s = new VoiceSwitch();
    s.set('a', true, false, 1000);
    expect(s.release(2999, always)).toBeNull();
    expect(s.release(3000, always)).toBe('a');
  });

  it('the polite side is due after 5 s, not before', () => {
    const s = new VoiceSwitch();
    s.set('a', true, true, 1000);
    expect(s.release(5999, always)).toBeNull();
    expect(s.release(6000, always)).toBe('a');
  });

  it('the answer matching again clears the person, so flapping inside 2 s gives nothing', () => {
    const s = new VoiceSwitch();
    s.set('a', true, false, 0);
    s.set('a', false, false, 1500);
    expect(s.size).toBe(0);
    expect(s.release(2000, always)).toBeNull();
    expect(s.release(10_000, always)).toBeNull();
    expect(s.nextIn(2000)).toBeNull();
  });

  it('a person who keeps differing keeps the time they started; the clock does not restart', () => {
    const s = new VoiceSwitch();
    s.set('a', true, false, 0);
    s.set('a', true, false, 1500);
    expect(s.release(2000, always)).toBe('a');
  });

  it('differing again after matching starts a new count', () => {
    const s = new VoiceSwitch();
    s.set('a', true, false, 0);
    s.set('a', false, false, 1500);
    s.set('a', true, false, 1600);
    expect(s.release(3599, always)).toBeNull();
    expect(s.release(3600, always)).toBe('a');
  });

  it('forget and clear remove people', () => {
    const s = new VoiceSwitch();
    s.set('a', true, false, 0);
    s.set('b', true, false, 0);
    s.forget('a');
    expect(s.size).toBe(1);
    s.clear();
    expect(s.size).toBe(0);
    expect(s.release(9000, always)).toBeNull();
  });
});

describe('one person at a time, 250 ms apart', () => {
  it('releases the person who has waited longest first, then the next only after the gap', () => {
    const s = new VoiceSwitch();
    s.set('late', true, false, 100);
    s.set('early', true, false, 0);
    expect(s.release(5000, always)).toBe('early');
    expect(s.release(5000, always)).toBeNull();
    expect(s.release(5000 + SWITCH_GAP_MS - 1, always)).toBeNull();
    expect(s.release(5000 + SWITCH_GAP_MS, always)).toBe('late');
  });

  it('a polite person who is due earlier than an impolite one goes first', () => {
    const s = new VoiceSwitch();
    s.set('polite', true, true, 0); // due at 5000
    s.set('first', true, false, 4000); // due at 6000
    expect(s.release(6000, always)).toBe('polite');
    expect(s.release(6250, always)).toBe('first');
  });

  it('eight people due at once leave one per 250 ms', () => {
    const s = new VoiceSwitch();
    for (let i = 0; i < 8; i++) s.set(`p${i}`, true, false, 0);
    const out: { id: string; at: number }[] = [];
    for (let t = 2000; t < 6000; t += 10) {
      const id = s.release(t, always);
      if (id) {
        out.push({ id, at: t });
        s.set(id, false, false, t); // its answer came and matched
      }
    }
    expect(out.map((o) => o.id)).toHaveLength(8);
    for (let i = 1; i < out.length; i++) expect(out[i].at - out[i - 1].at).toBeGreaterThanOrEqual(SWITCH_GAP_MS);
  });

  it('someone who is not ready stays due and does not use up the turn of someone who is', () => {
    const s = new VoiceSwitch();
    s.set('busy', true, false, 0);
    s.set('ready', true, false, 500);
    expect(s.release(2500, (id) => id === 'ready')).toBe('ready');
    // the busy one was not released, so it is still waiting and goes as soon as it is ready and the gap has passed
    expect(s.release(2500 + SWITCH_GAP_MS, (id) => id === 'ready')).toBeNull();
    expect(s.release(2500 + SWITCH_GAP_MS, always)).toBe('busy');
  });

  it('nobody ready: nothing is released and the turn is not spent', () => {
    const s = new VoiceSwitch();
    s.set('a', true, false, 0);
    expect(s.release(2000, () => false)).toBeNull();
    expect(s.release(2001, always)).toBe('a');
  });
});

describe('when to look again', () => {
  it('before the first is due: at its due time', () => {
    const s = new VoiceSwitch();
    s.set('a', true, false, 1000);
    expect(s.nextIn(1000)).toBe(2000);
    expect(s.nextIn(2500)).toBe(500);
  });

  it('the polite side counts 5 s', () => {
    const s = new VoiceSwitch();
    s.set('a', true, true, 0);
    expect(s.nextIn(0)).toBe(5000);
  });

  it('while someone is due but cannot go yet: every 250 ms', () => {
    const s = new VoiceSwitch();
    s.set('a', true, false, 0);
    expect(s.nextIn(2000)).toBe(SWITCH_GAP_MS);
    expect(s.release(2000, () => false)).toBeNull();
    expect(s.nextIn(2100)).toBe(SWITCH_GAP_MS);
  });

  it('never negative or zero, so a timer cannot spin', () => {
    const s = new VoiceSwitch();
    s.set('a', true, false, 0);
    expect(s.nextIn(50_000)).toBeGreaterThan(0);
  });
});

describe('after an offer went', () => {
  it('the count starts again from the offer, so a person still differing is looked at later, not at once', () => {
    const s = new VoiceSwitch();
    s.set('a', true, false, 0);
    expect(s.release(2000, always)).toBe('a');
    expect(s.release(2000 + SWITCH_GAP_MS, always)).toBeNull();
    expect(s.nextIn(2000)).toBe(SWITCH_AFTER_MS);
    expect(s.release(2000 + SWITCH_AFTER_MS, always)).toBe('a');
  });

  it('after a few offers that changed nothing, the person is given up on until the answer matches or changes', () => {
    const s = new VoiceSwitch();
    s.set('a', true, false, 0);
    let now = 0;
    let offers = 0;
    for (let i = 0; i < SWITCH_TRIES + 3; i++) {
      now += SWITCH_AFTER_MS;
      if (s.release(now, always)) offers++;
      s.set('a', true, false, now);
    }
    expect(offers).toBe(SWITCH_TRIES);
    expect(s.nextIn(now)).toBeNull();
    s.set('a', false, false, now);
    s.set('a', true, false, now + 10);
    expect(s.nextIn(now + 10)).toBe(SWITCH_AFTER_MS);
  });
});
