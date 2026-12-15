import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { chatBadgeDelta, chatBadgeText, chatButtonLabel, deviceHelpNeedsNotice, type ChatLineKind } from '../../src/hudText';
import { postDeviceHelp } from '../../src/deviceHelp';

describe('chatBadgeDelta (the unread badge on the Chat button)', () => {
  it('counts other people\'s lines while the chat is closed', () => {
    expect(chatBadgeDelta('person', false)).toBe(1);
  });
  it('does not count your own lines', () => {
    expect(chatBadgeDelta('own', false)).toBe(0);
    expect(chatBadgeDelta('own', true)).toBe(0);
  });
  it('does not count system lines (welcome, joined/left, the blocked camera or microphone help)', () => {
    expect(chatBadgeDelta('system', false)).toBe(0);
    expect(chatBadgeDelta('system', true)).toBe(0);
  });
  it('does not count anything that arrives while the chat is open (it is being read)', () => {
    expect(chatBadgeDelta('person', true)).toBe(0);
  });
  it('is 0 or 1 for every kind and state', () => {
    for (const kind of ['person', 'own', 'system'] as ChatLineKind[]) for (const open of [true, false]) {
      expect([0, 1]).toContain(chatBadgeDelta(kind, open));
    }
  });
  it('three lines from someone else while closed make a badge of 3, a "joined" line in between makes no difference', () => {
    let badge = 0;
    for (const kind of ['person', 'system', 'person', 'person'] as ChatLineKind[]) badge += chatBadgeDelta(kind, false);
    expect(badge).toBe(3);
  });
});

describe('the Chat button\'s badge and name', () => {
  it('shows nothing for 0, the count, and "99+" past 99', () => {
    expect([0, 1, 3, 99, 100, 5000].map(chatBadgeText)).toEqual(['', '1', '3', '99', '99+', '99+']);
    expect(chatBadgeText(-4)).toBe('');
    expect(chatBadgeText(Number.NaN)).toBe('');
  });
  it('names itself "Chat, 3 unread" when there are unread lines', () => {
    expect(chatButtonLabel(0)).toBe('Chat');
    expect(chatButtonLabel(1)).toBe('Chat, 1 unread');
    expect(chatButtonLabel(3)).toBe('Chat, 3 unread');
  });
});

describe('the blocked camera or microphone help while the chat is closed', () => {
  it('is a notice too when the chat is closed (two lines would push it out unseen), also when it was added to the chat', () => {
    expect(deviceHelpNeedsNotice(true, false)).toBe(true);
    expect(deviceHelpNeedsNotice(false, false)).toBe(true);
  });
  it('is not a notice when the chat is open and the line was added (it is on screen)', () => {
    expect(deviceHelpNeedsNotice(true, true)).toBe(false);
  });
  it('is a notice when the line was not added again (already the last line), as before', () => {
    expect(deviceHelpNeedsNotice(false, true)).toBe(true);
  });
  it('still does not repeat itself in the chat when it is already the last line (8ca43bf)', () => {
    const lines: string[] = [];
    expect(postDeviceHelp('NotAllowedError', undefined, (t) => lines.push(t))).toBe(true);
    expect(postDeviceHelp('NotAllowedError', lines[0], (t) => lines.push(t))).toBe(false);
    expect(lines).toHaveLength(1);
  });
});

// ---- The chat in the page (index.html, src/style.css, src/main.ts) ----
const root = path.resolve(__dirname, '../..');
const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
const html = read('index.html').replace(/<!--[\s\S]*?-->/g, '');
const css = read('src/style.css').replace(/\/\*[\s\S]*?\*\//g, '');
const main = read('src/main.ts');
const rule = (selector: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(',').some((x) => x.trim() === selector)).map((m) => m[2]).join(';');
const tag = (id: string) => new RegExp(`<[a-z]+[^>]*\\bid="${id}"[^>]*>`).exec(html)?.[0] ?? '';

describe('the closed chat log is clipped, never hidden (screen readers keep hearing new lines)', () => {
  it('is clipped to two lines with max-height and overflow while the chat is closed', () => {
    const r = rule('#chat[data-open="false"] #chatLog');
    expect(r).toMatch(/max-height\s*:/);
    expect(r).toMatch(/overflow(-y)?\s*:\s*hidden/);
  });
  it('uses none of the four hiding forms on the log or its box, closed or open', () => {
    for (const sel of ['#chat', '#chatLog', '#chat[data-open="false"]', '#chat[data-open="false"] #chatLog', '#chat[data-open="true"] #chatLog']) {
      const r = rule(sel);
      expect(r, sel).not.toMatch(/display\s*:\s*none/);
      expect(r, sel).not.toMatch(/visibility\s*:\s*hidden/);
    }
    expect(tag('chatLog')).toMatch(/role="log"/);
    expect(tag('chatLog')).not.toMatch(/\bhidden\b|aria-hidden/);
    expect(tag('chat')).not.toMatch(/\bhidden\b|aria-hidden/);
    expect(main).not.toMatch(/chatLog\.(hidden|style\.display)|chatLog\.setAttribute\('aria-hidden'/);
  });
  it('hides only the input row while it is closed', () => {
    expect(rule('#chat[data-open="false"] .chatRow')).toMatch(/display\s*:\s*none/);
  });
  it('starts closed (Q6: one flag in the code, one attribute in the page)', () => {
    expect(tag('chat')).toMatch(/data-open="false"/);
    expect(main).toMatch(/let chatOpen = false;/);
  });
});

describe('the Chat button and the chat in src/main.ts', () => {
  it('is a button that says whether the chat is open, and carries the unread count in its name', () => {
    const t = tag('chatBtn');
    expect(t).toMatch(/aria-expanded="false"/);
    expect(t).toMatch(/aria-controls="chat"/);
    expect(main).toMatch(/chatButtonLabel\(/);
    expect(main).toMatch(/chatBadgeText\(/);
  });
  it('counts a new line through chatBadgeDelta by its kind: people\'s lines, your own, the app\'s', () => {
    expect(main).toMatch(/chatBadgeDelta\(/);
    expect(main).toMatch(/appendLine\(line, id === me\.id \? 'own' : 'person'\)/);
    expect(main).toMatch(/textContent: text \}\), 'system'\);/);
  });
  it('opens with Enter (when the key is the game\'s) or the button, and Esc closes it', () => {
    expect(main).toMatch(/e\.key === 'Enter'[\s\S]{0,120}setChatOpen\(true/);
    expect(main).toMatch(/document\.activeElement === chatInput\) \{\s*if \(e\.key === 'Escape'\) closeChat/);
    expect(main).toMatch(/function hudOverlayOpen\(\)[\s\S]{0,300}chatOpen/);
  });
  it('shows the blocked-device help as a notice by deviceHelpNeedsNotice', () => {
    expect(main).toMatch(/deviceHelpNeedsNotice\(/);
    expect(main).toMatch(/postDeviceHelp\(r\.error, lastText, systemLine\)/);
  });
  it('keeps the unread count at 0 while the chat is open and clears it on opening', () => {
    expect(main).toMatch(/function setChatOpen[\s\S]{0,400}setUnread\(0\)/);
  });
});
