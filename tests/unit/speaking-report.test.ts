import { describe, expect, it } from 'vitest';
import { SpeakingReport } from '../../src/speaking-report';

/** A clock and timers that only move when the test says so. */
function setup() {
  let t = 10_000;
  const sent: boolean[] = [];
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const report = new SpeakingReport({
    send: (speaking) => sent.push(speaking),
    now: () => t,
    setTimer: (fn, ms) => {
      timers.set(nextId, { at: t + ms, fn });
      return nextId++;
    },
    clearTimer: (id) => void timers.delete(id),
  });
  /** Moves the clock and runs the timers that came due, oldest first. */
  const advance = (ms: number) => {
    t += ms;
    for (const [id, tm] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
      if (tm.at <= t) {
        timers.delete(id);
        tm.fn();
      }
    }
  };
  return { report, sent, advance, timers, now: () => t };
}

describe('SpeakingReport: a change goes out at most once a second', () => {
  it('sends the first change at once', () => {
    const s = setup();
    s.report.want(true);
    expect(s.sent).toEqual([true]);
  });
  it('holds a quick change until a second after the last one, then sends the latest state only', () => {
    const s = setup();
    s.report.want(true);
    s.advance(300);
    s.report.want(false);
    s.advance(300);
    s.report.want(true); // back to what was sent: nothing to say
    s.advance(1000);
    expect(s.sent).toEqual([true]);
    s.report.want(false); // more than a second since the last report: goes out at once
    expect(s.sent).toEqual([true, false]);
    s.advance(400);
    s.report.want(true); // held
    s.advance(599);
    expect(s.sent).toEqual([true, false]);
    s.advance(1);
    expect(s.sent).toEqual([true, false, true]);
  });
  it('sends nothing when nothing changed', () => {
    const s = setup();
    s.report.want(false);
    s.report.want(false);
    expect(s.sent).toEqual([]);
  });
});

describe('SpeakingReport.reconnected: the server has forgotten us', () => {
  it('talking with the mic on is sent again at once, once, without the one-second wait', () => {
    const s = setup();
    s.report.want(true);
    s.advance(100); // well inside the second since the last send
    s.report.reconnected(true);
    expect(s.sent).toEqual([true, true]);
    s.advance(5000);
    expect(s.sent).toEqual([true, true]);
  });
  it('not talking sends nothing', () => {
    const s = setup();
    s.report.want(true);
    s.advance(1000);
    s.report.want(false);
    s.report.reconnected(true);
    expect(s.sent).toEqual([true, false]);
    s.advance(5000);
    expect(s.sent).toEqual([true, false]);
  });
  it('the mic off sends nothing', () => {
    const s = setup();
    s.report.want(true);
    s.report.reconnected(false);
    expect(s.sent).toEqual([true]);
  });
  it('a timer left from before the loss sends nothing twice', () => {
    const s = setup();
    s.report.want(true);
    s.advance(200);
    s.report.want(false); // held: a timer waits to send `false`
    s.report.want(true); // back to talking before it fires
    s.report.reconnected(true);
    expect(s.sent).toEqual([true, true]);
    s.advance(5000);
    expect(s.sent).toEqual([true, true]);
  });
  it('keeps the once-a-second limit after the resend', () => {
    const s = setup();
    s.report.want(true);
    s.report.reconnected(true);
    s.report.want(false);
    expect(s.sent).toEqual([true, true]);
    s.advance(1000);
    expect(s.sent).toEqual([true, true, false]);
  });
});

describe('src/main.ts', () => {
  it('calls reconnected() on the line before the media message of the welcome', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const main = readFileSync(resolve(__dirname, '../..', 'src/main.ts'), 'utf8');
    const line = "if (me.mic || me.cam) net.send({ t: 'media', mic: me.mic, cam: me.cam });";
    const at = main.indexOf(line);
    expect(at).toBeGreaterThan(-1);
    const before = main.slice(0, at).trimEnd().split('\n').pop() ?? '';
    expect(before).toMatch(/speakingReport\.reconnected\(me\.mic\)/);
  });
});
