import { describe, expect, it } from 'vitest';
import {
  AUTH_CLOSE_WINDOW_MS, AuthCloses, CARD_TEXT, EndWarning, NO_ACCESS_CLOSE, SIGNED_OUT_CLOSE, WARN_BEFORE_MS, needsProbe, readProbe, retryDelay, warningText,
  type Probe,
} from '../../src/portal-session';

const IN_BODY = { signIn: 'on', how: 'portal', signedIn: true, memberId: '11111111-2222-4333-8444-555555555555', name: 'Alex Rivera', endsInMs: 3_600_000 };

describe('reading the answer of /api/me', () => {
  it('is in for a 200 that says portal and signed in, with who and how long', () => {
    expect(readProbe(200, 'basic', IN_BODY)).toEqual({ kind: 'in', me: { memberId: IN_BODY.memberId, name: 'Alex Rivera', endsInMs: 3_600_000 } });
  });

  it('is in without an end when the answer has none (a personal token)', () => {
    const { endsInMs: _gone, ...rest } = IN_BODY;
    expect(readProbe(200, 'basic', rest)).toEqual({ kind: 'in', me: { memberId: IN_BODY.memberId, name: 'Alex Rivera' } });
  });

  it('keeps no end that is not a number, and no negative one', () => {
    expect((readProbe(200, 'basic', { ...IN_BODY, endsInMs: 'soon' }) as { me: object }).me).not.toHaveProperty('endsInMs');
    expect((readProbe(200, 'basic', { ...IN_BODY, endsInMs: -5 }) as { me: { endsInMs: number } }).me.endsInMs).toBe(0);
  });

  it('is signed out for any other 200: the portal sign-in page, another how, signedIn false, no body', () => {
    expect(readProbe(200, 'basic', undefined)).toEqual({ kind: 'out' }); // an HTML page, not JSON
    expect(readProbe(200, 'basic', null)).toEqual({ kind: 'out' });
    expect(readProbe(200, 'basic', 'ok')).toEqual({ kind: 'out' });
    expect(readProbe(200, 'basic', { signIn: 'off' })).toEqual({ kind: 'out' });
    expect(readProbe(200, 'basic', { ...IN_BODY, how: 'oidc' })).toEqual({ kind: 'out' });
    expect(readProbe(200, 'basic', { ...IN_BODY, signedIn: false })).toEqual({ kind: 'out' });
    expect(readProbe(200, 'basic', { ...IN_BODY, signedIn: 'true' })).toEqual({ kind: 'out' });
  });

  it('is signed out for 401 and for an opaque redirect (status 0)', () => {
    expect(readProbe(401, 'basic', { signIn: 'on', signedIn: false })).toEqual({ kind: 'out' });
    expect(readProbe(0, 'opaqueredirect', undefined)).toEqual({ kind: 'out' });
    expect(readProbe(302, 'opaqueredirect', undefined)).toEqual({ kind: 'out' });
  });

  it('is no access for 403', () => {
    expect(readProbe(403, 'basic', undefined)).toEqual({ kind: 'no-access' });
  });

  it('is unknown for everything else: outages, errors, a network error (status 0, type error), an odd 200', () => {
    for (const status of [404, 429, 500, 502, 503, 504, 204, 301]) expect(readProbe(status, 'basic', undefined)).toEqual({ kind: 'unknown' });
    expect(readProbe(0, 'error', undefined)).toEqual({ kind: 'unknown' });
    expect(readProbe(200, 'basic', { ...IN_BODY, memberId: '' })).toEqual({ kind: 'unknown' }); // says in, but who?
  });
});

describe('which closes are asked about first', () => {
  it('asks after 4401, after 4403 and after a socket that never opened', () => {
    expect(needsProbe({ code: SIGNED_OUT_CLOSE, opened: true })).toBe(true);
    expect(needsProbe({ code: NO_ACCESS_CLOSE, opened: true })).toBe(true);
    expect(needsProbe({ code: 1006, opened: false })).toBe(true);
    expect(needsProbe({ code: 0, opened: false })).toBe(true);
    expect(needsProbe({ code: SIGNED_OUT_CLOSE, opened: false })).toBe(true);
  });

  it('does not ask after any other close of an opened socket', () => {
    for (const code of [0, 1000, 1001, 1006, 1011, 1012, 1013, 4000, 4400, 4402, 4404]) expect(needsProbe({ code, opened: true })).toBe(false);
  });
});

describe('what to do after a close', () => {
  const IN: Probe = { kind: 'in', me: { memberId: 'm', name: 'n' } };
  const out: Probe = { kind: 'out' };
  const noAccess: Probe = { kind: 'no-access' };
  const unknown: Probe = { kind: 'unknown' };

  it('retries as today after an ordinary close of an opened socket, with no probe', () => {
    const c = new AuthCloses();
    expect(c.next({ code: 1012, opened: true }, undefined, 0)).toBe('retry');
    expect(c.next({ code: 1006, opened: true }, undefined, 1)).toBe('retry');
  });

  it('shows the card for signed out and for no access, whichever close brought us here', () => {
    for (const code of [SIGNED_OUT_CLOSE, NO_ACCESS_CLOSE, 1006]) {
      expect(new AuthCloses().next({ code, opened: code !== 1006 }, out, 0)).toBe('signed-out');
      expect(new AuthCloses().next({ code, opened: code !== 1006 }, noAccess, 0)).toBe('no-access');
    }
  });

  it('retries when the answer is unknown', () => {
    for (const code of [SIGNED_OUT_CLOSE, NO_ACCESS_CLOSE, 1006]) expect(new AuthCloses().next({ code, opened: code !== 1006 }, unknown, 0)).toBe('retry');
  });

  it('reconnects when signed in, once', () => {
    expect(new AuthCloses().next({ code: SIGNED_OUT_CLOSE, opened: true }, IN, 0)).toBe('retry');
    expect(new AuthCloses().next({ code: NO_ACCESS_CLOSE, opened: true }, IN, 0)).toBe('retry');
    expect(new AuthCloses().next({ code: 1006, opened: false }, IN, 0)).toBe('retry');
  });

  it('shows the card at a second 4401 or 4403 within 60 s, even when the answer says signed in', () => {
    const a = new AuthCloses();
    expect(a.next({ code: SIGNED_OUT_CLOSE, opened: true }, IN, 1000)).toBe('retry');
    expect(a.next({ code: SIGNED_OUT_CLOSE, opened: true }, IN, 1000 + AUTH_CLOSE_WINDOW_MS - 1)).toBe('signed-out');

    const b = new AuthCloses();
    expect(b.next({ code: NO_ACCESS_CLOSE, opened: true }, IN, 0)).toBe('retry');
    expect(b.next({ code: NO_ACCESS_CLOSE, opened: true }, IN, 5000)).toBe('no-access');

    const mixed = new AuthCloses();
    expect(mixed.next({ code: SIGNED_OUT_CLOSE, opened: true }, IN, 0)).toBe('retry');
    expect(mixed.next({ code: NO_ACCESS_CLOSE, opened: true }, IN, 10)).toBe('no-access');
  });

  it('reconnects again when the second one comes a minute or more later', () => {
    const a = new AuthCloses();
    expect(a.next({ code: SIGNED_OUT_CLOSE, opened: true }, IN, 0)).toBe('retry');
    expect(a.next({ code: SIGNED_OUT_CLOSE, opened: true }, IN, AUTH_CLOSE_WINDOW_MS)).toBe('retry');
  });

  it('does not count other closes towards the second one', () => {
    const a = new AuthCloses();
    expect(a.next({ code: SIGNED_OUT_CLOSE, opened: true }, IN, 0)).toBe('retry');
    expect(a.next({ code: 1006, opened: false }, IN, 100)).toBe('retry');
    expect(a.next({ code: 1012, opened: true }, undefined, 200)).toBe('retry');
  });
});

describe('the card words', () => {
  it('says it in plain words, with one button each', () => {
    expect(CARD_TEXT['signed-out']).toEqual({ text: "You're signed out of the office. Sign in again to come back.", button: 'Sign in again' });
    expect(CARD_TEXT['no-access']).toEqual({ text: 'Your access to the office has changed. Open it again to carry on.', button: 'Open again' });
  });
});

describe('the warning before the sign-in ends', () => {
  const MIN = 60_000;
  const FULL = "Your sign-in ends in 10 minutes. You'll be asked to sign in again, and a call you're in will end.";

  it('says 10 minutes with the exact words', () => {
    expect(warningText(10 * MIN)).toBe(FULL);
    expect(warningText(9 * MIN + 40_000)).toBe(FULL); // looked at up to 30 s late: still the 10-minute notice
  });

  it('says the real number of minutes when less is left', () => {
    expect(warningText(4 * MIN + 10_000)).toContain('ends in 5 minutes.');
    expect(warningText(2 * MIN)).toContain('ends in 2 minutes.');
    expect(warningText(45_000)).toContain('ends in 1 minute.');
    expect(warningText(45_000)).toContain("You'll be asked to sign in again, and a call you're in will end.");
  });

  it('is silent without an end', () => {
    const w = new EndWarning();
    w.set(undefined, 0);
    expect(w.due(0)).toBeNull();
    expect(w.due(100 * MIN)).toBeNull();
  });

  it('is silent until 10 minutes before, then speaks once', () => {
    const w = new EndWarning();
    w.set(60 * MIN, 1_000_000);
    const end = 1_000_000 + 60 * MIN;
    expect(w.due(end - 10 * MIN - 1)).toBeNull();
    expect(w.due(end - 10 * MIN)).toBe(FULL);
    expect(w.due(end - 10 * MIN + 30_000)).toBeNull();
    expect(w.due(end - MIN)).toBeNull();
  });

  it('keeps the end as a local time: the clock moving on is what counts, not when it was asked', () => {
    const w = new EndWarning();
    w.set(11 * MIN, 5_000); // ends at 5_000 + 11 min
    expect(w.due(5_000 + 30_000)).toBeNull();
    expect(w.due(5_000 + 60_000)).toBe(FULL);
  });

  it('names the real minutes when the page starts with less than 10 left', () => {
    const w = new EndWarning();
    w.set(3 * MIN + 20_000, 0);
    expect(w.due(0)).toContain('ends in 4 minutes.');
  });

  it('speaks at most once per end, also when the end is told again a little differently at the next connect', () => {
    const w = new EndWarning();
    w.set(10 * MIN, 0);
    expect(w.due(0)).toBe(FULL);
    w.set(570_000, 32_000); // the end was at 600 000; now told as 602 000: the same end, a moment later
    expect(w.due(40_000)).toBeNull();
    w.set(540_000, 63_000); // 603 000
    expect(w.due(100_000)).toBeNull();
  });

  it('speaks again for a new sign-in end', () => {
    const w = new EndWarning();
    w.set(5 * MIN, 0);
    expect(w.due(0)).not.toBeNull();
    w.set(8 * 60 * MIN, 10_000); // signed in again: 8 hours
    expect(w.due(10_000)).toBeNull();
    expect(w.due(10_000 + 8 * 60 * MIN - WARN_BEFORE_MS)).toBe(FULL);
  });

  it('is silent once the end has passed (the card is the answer then)', () => {
    const w = new EndWarning();
    w.set(MIN, 0);
    expect(w.due(MIN)).toBeNull();
    expect(w.due(2 * MIN)).toBeNull();
  });
});

describe('the pause before asking again at page start', () => {
  it('doubles up to 10 s and waits half to all of the step', () => {
    expect(retryDelay(500, () => 0)).toEqual({ wait: 250, next: 1000 });
    expect(retryDelay(500, () => 1)).toEqual({ wait: 500, next: 1000 });
    expect(retryDelay(8000, () => 1)).toEqual({ wait: 8000, next: 10_000 });
    expect(retryDelay(10_000, () => 0).next).toBe(10_000);
  });
});
