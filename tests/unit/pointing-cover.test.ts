import { describe, expect, it } from 'vitest';
import { boardEscapeStep, coverInert } from '../../src/pointing/cover';
import { readFileSync } from 'node:fs';

// What the open Pointing board makes inert, and what Esc closes first, now that the chat can be opened over the board.
const board = { x: 16, y: 64, w: 800, h: 500 };
const under = { x: 16, y: 400, w: 300, h: 100 }; // the chat panel: in the board's lower left
const away = { x: 900, y: 700, w: 100, h: 40 };

describe('coverInert', () => {
  it('an element the board sits on is inert; one it leaves alone is not', () => {
    expect(coverInert([{ box: under, hidden: false, raised: false }, { box: away, hidden: false, raised: false }], board)).toEqual([true, false]);
  });
  it('a hidden element is never inert', () => {
    expect(coverInert([{ box: under, hidden: true, raised: false }], board)).toEqual([false]);
  });
  it('the chat opened over the board is not inert; closed again (the log lying there) it is', () => {
    expect(coverInert([{ box: under, hidden: false, raised: true }], board)).toEqual([false]);
    expect(coverInert([{ box: under, hidden: false, raised: false }], board)).toEqual([true]);
  });
});

describe('coverInert with a share docked beside the board', () => {
  const share = { x: 900, y: 64, w: 400, h: 300 };
  const thing = { x: 920, y: 100, w: 100, h: 40 }; // under the share, not under the board
  it('an element only the docked share sits on is inert too', () => {
    expect(coverInert([{ box: thing, hidden: false, raised: false }], [board, share])).toEqual([true]);
    expect(coverInert([{ box: thing, hidden: false, raised: false }], [board])).toEqual([false]);
  });
  it('a raised or hidden element stays usable under either box', () => {
    expect(coverInert([{ box: thing, hidden: false, raised: true }, { box: thing, hidden: true, raised: false }], [board, share])).toEqual([false, false]);
  });
  it('a single box still works as before', () => {
    expect(coverInert([{ box: under, hidden: false, raised: false }], board)).toEqual([true]);
  });
});

describe('boardEscapeStep', () => {
  it('the pen goes down first, before an opened chat, a side panel or the board', () => {
    expect(boardEscapeStep({ chatOpen: false, sidePanel: false, penOn: true })).toBe('pen');
    expect(boardEscapeStep({ chatOpen: true, sidePanel: true, penOn: true })).toBe('pen');
    expect(boardEscapeStep({ chatOpen: true, sidePanel: false, penOn: false })).toBe('chat');
  });
  it('an open chat closes first, whatever else is open (details, import preview, side panel)', () => {
    expect(boardEscapeStep({ chatOpen: true, sidePanel: false })).toBe('chat');
    expect(boardEscapeStep({ chatOpen: true, sidePanel: true })).toBe('chat');
  });
  it('then a side panel, then the board itself (which closes the details or the preview before it closes)', () => {
    expect(boardEscapeStep({ chatOpen: false, sidePanel: true })).toBe('panel');
    expect(boardEscapeStep({ chatOpen: false, sidePanel: false })).toBe('board');
  });
});

describe('the chat over the board (src/style.css)', () => {
  const css = readFileSync('src/style.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('an opened chat lies over the board while the board shows; the closed log is invisible under it (never removed: it is a log)', () => {
    const rule = css.match(/#pointingBoard:not\(\[hidden\]\)[^{]*#chat\[data-open="true"\][^{]*\{([^}]*)\}/);
    expect(rule, 'rule for an opened chat while the board shows').not.toBeNull();
    expect(rule![1]).toContain('z-index: var(--z-side)');
    expect(css).not.toMatch(/#chat\[data-open="false"\][^{]*\{[^}]*z-index/);
    const closed = css.match(/#pointingBoard:not\(\[hidden\]\)[^{]*#chat\[data-open="false"\][^{]*\{([^}]*)\}/);
    expect(closed, 'rule for the closed log while the board shows').not.toBeNull();
    expect(closed![1]).toMatch(/opacity:\s*0\b/);
    expect(closed![1]).toMatch(/pointer-events:\s*none/);
    expect(closed![1]).not.toMatch(/display:\s*none|visibility:/);
  });
});

describe('src/main.ts wires the chat over the board', () => {
  const main = readFileSync('src/main.ts', 'utf8');

  it('the board\'s raised list names the chat box', () => {
    expect(main).toMatch(/raised:\s*\(\)\s*=>\s*\(chatOpen \? \[chatBox\] : \[\]\)/);
  });

  it('setChatOpen tells the board the cover changed', () => {
    const body = /function setChatOpen\([\s\S]*?\n\}\n/.exec(main)?.[0] ?? '';
    expect(body).toMatch(/pointingBoard\.coverChanged\(\)/);
  });

  it('Esc with the pen on puts the pen down first', () => {
    expect(main).toMatch(/penOn: shareStage\.penOn/);
    expect(main).toMatch(/if \(step === 'pen'\) shareStage\.setPen\(false\)/);
  });

  it('Esc with the chat open closes the chat first', () => {
    expect(main).toMatch(/if \(step === 'chat'\) closeChat\(\)/);
  });
});
