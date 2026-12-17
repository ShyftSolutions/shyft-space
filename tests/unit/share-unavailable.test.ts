import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_SHARES_NOTE, shareUnavailable, type ShareUnavailableInput } from '../../src/hudText';

const main = fs.readFileSync(path.resolve(__dirname, '../..', 'src/main.ts'), 'utf8');
const ok: ShareUnavailableInput = { secure: true, canCapture: true, inConversation: true, atDeskOrRoom: false, shares: 0, inMatch: false, statusOff: null };
const at = (over: Partial<ShareUnavailableInput> = {}) => shareUnavailable({ ...ok, ...over });

describe('shareUnavailable (why the Share screen button is greyed, or null)', () => {
  it('is null in a conversation', () => {
    expect(at()).toBeNull();
  });
  it('is greyed alone on the open floor: no conversation, no desk view, no room view', () => {
    expect(at({ inConversation: false })).toBe('Walk up to someone to share');
  });
  it('is idle alone at your desk and alone in a meeting room, as on main (the call panel shows there and the server accepts it)', () => {
    expect(at({ inConversation: false, atDeskOrRoom: true })).toBeNull();
  });
  it('keeps the other reasons: https, the browser, three shares running', () => {
    expect(at({ secure: false })).toBe('Screen sharing needs a secure (https) address');
    expect(at({ canCapture: false })).toBe("Your browser can't share screens");
    expect(at({ shares: 3 })).toBe(MAX_SHARES_NOTE);
    expect(at({ inConversation: false, atDeskOrRoom: true, shares: 3 })).toBe(MAX_SHARES_NOTE);
  });
  it('a match wins over every other reason', () => {
    expect(at({ inMatch: true })).toBe('Not during a match');
    expect(at({ inMatch: true, secure: false, inConversation: false })).toBe('Not during a match');
  });
});

describe('shareUnavailable while a status keeps devices off', () => {
  it('says why for Do Not Disturb and for the away statuses', () => {
    expect(at({ statusOff: 'dnd' })).toBe('Screen sharing is off in Do Not Disturb');
    expect(at({ statusOff: 'away' })).toBe("Screen sharing is off while you're away");
  });
  it('comes after the match, https and browser reasons and before the rest', () => {
    expect(at({ statusOff: 'away', inMatch: true })).toBe('Not during a match');
    expect(at({ statusOff: 'away', secure: false })).toBe('Screen sharing needs a secure (https) address');
    expect(at({ statusOff: 'away', canCapture: false })).toBe("Your browser can't share screens");
    expect(at({ statusOff: 'dnd', inConversation: false })).toBe('Screen sharing is off in Do Not Disturb');
    expect(at({ statusOff: 'dnd', shares: 3 })).toBe('Screen sharing is off in Do Not Disturb');
  });
  it('is available again at once when the status is not one that turns devices off', () => {
    expect(at({ statusOff: null })).toBeNull();
  });
});

describe('the Share button in src/main.ts', () => {
  it('passes the status that keeps devices off, from devicesOff and the do-not-disturb kind', () => {
    expect(main).toMatch(/shareUnavailable\(\{[^}]*statusOff: devicesOff\(me\.status\) \? \(me\.status\.kind === 'dnd' \? 'dnd' : 'away'\) : null/);
  });
  it('is refreshed when my status changes, and says so when an away status ends a running share', () => {
    const at = main.indexOf('function setMyStatus(');
    expect(at).toBeGreaterThan(-1);
    expect(main.slice(at, at + 700)).toMatch(/refreshShare\(\)/);
    expect(main).toMatch(/status: "Screen sharing stopped because you're away\."/);
  });
  it('asks shareUnavailable, with the desk view and the room view counted as a place to share', () => {
    expect(main).toMatch(/shareUnavailable\(\{[^}]*atDeskOrRoom: !!deskView \|\| !!roomView/);
  });
  it('is refreshed when the desk view or the room view opens or closes', () => {
    const at = main.indexOf('if (view !== deskView || room !== roomView) {');
    expect(at).toBeGreaterThan(-1);
    expect(main.slice(at, at + 400)).toMatch(/refreshShare\(\)/);
  });
});
