import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { keysCardFirstShow, KEYS_SEEN_VALUE } from '../../src/hudText';
import { HUD_FOCUS_KINDS, keyTarget, viewSwitchKey, type HudFocus, type KeyContext } from '../../src/hudKeys';

// The rule F1 (ui-redesign): who gets a key while a bar button, the place chip, the view switch, the small map or the people list has focus.
// `key` is KeyboardEvent.code.

const base = (over: Partial<KeyContext> = {}): KeyContext => ({
  key: 'KeyW', focus: 'none', focusFromKeyboard: false, pointerLocked: false, typing: false, builderActive: false, overlayOpen: false, ...over,
});
const target = (over: Partial<KeyContext>) => keyTarget(base(over));
const HUD: HudFocus[] = HUD_FOCUS_KINDS.filter((k) => k !== 'none');

describe('keyTarget: the kinds of focus', () => {
  it('knows the bar, the chip, the switch, the small map and the people list, and none', () => {
    expect([...HUD_FOCUS_KINDS].sort()).toEqual(['bar', 'chip', 'minimap', 'none', 'people', 'switch']);
  });
});

describe('keyTarget: Space and Enter act on a control that has keyboard focus, and only on it', () => {
  for (const focus of HUD) for (const key of ['Space', 'Enter', 'NumpadEnter']) {
    it(`${key} with keyboard focus on ${focus} -> control (no jump, no chat)`, () => {
      expect(target({ key, focus, focusFromKeyboard: true })).toBe('control');
    });
    it(`${key} with a focus left by a mouse click on ${focus} -> game (the click blurs it; Enter opens chat, Space jumps)`, () => {
      expect(target({ key, focus, focusFromKeyboard: false })).toBe('game');
    });
  }
  for (const key of ['Space', 'Enter', 'NumpadEnter']) {
    it(`${key} with no control focused -> game`, () => {
      expect(target({ key, focus: 'none', focusFromKeyboard: false })).toBe('game');
      expect(target({ key, focus: 'none', focusFromKeyboard: true })).toBe('game');
    });
  }
  it('Enter on a focused mic button does not open chat; Space on a focused button does not jump', () => {
    const mic = { focus: 'bar' as const, focusFromKeyboard: true };
    expect(target({ key: 'Enter', ...mic })).not.toBe('game');
    expect(target({ key: 'Space', ...mic })).not.toBe('game');
  });
  it('then Esc gives the keys back: the next Enter (no focus) is the game\'s (opens chat)', () => {
    expect(target({ key: 'Escape', focus: 'bar', focusFromKeyboard: true })).toBe('blur');
    expect(target({ key: 'Enter', focus: 'none' })).toBe('game');
  });
});

describe('keyTarget: walking and the letter shortcuts stay global while a control has focus', () => {
  const walking = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft'];
  const letters = ['KeyM', 'KeyC', 'KeyG', 'KeyV', 'KeyB', 'KeyK', 'KeyP', 'KeyF', 'KeyE', 'KeyX', 'KeyR', 'Equal', 'Minus'];
  for (const focus of HUD) for (const fromKeyboard of [true, false]) {
    for (const key of [...walking, ...letters]) {
      it(`${key} -> game with ${focus} focused (${fromKeyboard ? 'keyboard' : 'mouse'})`, () => {
        expect(target({ key, focus, focusFromKeyboard: fromKeyboard })).toBe('game');
      });
    }
  }
});

describe('keyTarget: Esc', () => {
  for (const focus of HUD) {
    it(`with ${focus} focused and a panel, card or list open: the game's Esc order closes it (focus goes back to its opener)`, () => {
      expect(target({ key: 'Escape', focus, focusFromKeyboard: true, overlayOpen: true })).toBe('game');
      expect(target({ key: 'Escape', focus, focusFromKeyboard: false, overlayOpen: true })).toBe('game');
    });
    it(`with ${focus} focused and nothing open: blur (the keys go back to the game)`, () => {
      expect(target({ key: 'Escape', focus, focusFromKeyboard: true, overlayOpen: false })).toBe('blur');
    });
  }
  it('with nothing focused it is the game\'s, open or not', () => {
    expect(target({ key: 'Escape', focus: 'none', overlayOpen: true })).toBe('game');
    expect(target({ key: 'Escape', focus: 'none', overlayOpen: false })).toBe('game');
  });
});

describe('keyTarget: Tab', () => {
  it('is never the game\'s own key: it only moves focus (Q2: Tab does not switch the view)', () => {
    for (const focus of HUD_FOCUS_KINDS) for (const fromKeyboard of [true, false]) {
      expect(target({ key: 'Tab', focus, focusFromKeyboard: fromKeyboard })).toBe('game');
    }
  });
  it('the view switches on V alone, not on Tab', () => {
    expect(viewSwitchKey('KeyV')).toBe(true);
    expect(viewSwitchKey('Tab')).toBe(false);
    for (const code of ['Space', 'Enter', 'Escape', 'KeyW', 'KeyT', 'KeyB']) expect(viewSwitchKey(code)).toBe(false);
  });
  it('the builder\'s own Tab is untouched, whatever has focus', () => {
    for (const focus of HUD_FOCUS_KINDS) expect(target({ key: 'Tab', focus, focusFromKeyboard: true, builderActive: true })).toBe('game');
  });
});

describe('keyTarget: the mouse pointer is locked (first person)', () => {
  it('drops HUD focus: every key is the game\'s, including Space, Enter and Esc (Esc unlocks the pointer first, as today)', () => {
    for (const focus of HUD_FOCUS_KINDS) for (const key of ['Space', 'Enter', 'NumpadEnter', 'Escape', 'KeyW', 'KeyV']) {
      expect(target({ key, focus, focusFromKeyboard: true, pointerLocked: true })).toBe('game');
      expect(target({ key, focus, focusFromKeyboard: true, pointerLocked: true, overlayOpen: true })).toBe('game');
    }
  });
  it('Tab is ignored: the game gets it and does nothing with it (the page keeps the focus where it was)', () => {
    for (const focus of HUD_FOCUS_KINDS) expect(target({ key: 'Tab', focus, focusFromKeyboard: true, pointerLocked: true })).toBe('game');
  });
});

describe('keyTarget: typing and the builder', () => {
  it('typing in a field (chat, builder fields) is untouched: the game\'s existing text-field branches handle it', () => {
    for (const focus of HUD_FOCUS_KINDS) for (const key of ['Space', 'Enter', 'Escape', 'KeyM', 'Tab', 'KeyW']) {
      expect(target({ key, focus, focusFromKeyboard: true, typing: true, overlayOpen: true })).toBe('game');
      expect(target({ key, focus, focusFromKeyboard: true, typing: true })).toBe('game');
    }
  });
  it('in build mode a focused bar button still gets Space and Enter, and Esc blurs it first', () => {
    expect(target({ key: 'Enter', focus: 'bar', focusFromKeyboard: true, builderActive: true })).toBe('control');
    expect(target({ key: 'Escape', focus: 'bar', focusFromKeyboard: true, builderActive: true })).toBe('blur');
    expect(target({ key: 'KeyR', focus: 'bar', focusFromKeyboard: true, builderActive: true })).toBe('game');
  });
});

describe('keyTarget: every combination answers with one of the three', () => {
  it('walks the whole table', () => {
    const keys = ['Space', 'Enter', 'Escape', 'Tab', 'KeyW', 'KeyV', 'ArrowUp'];
    let n = 0;
    for (const key of keys) for (const focus of HUD_FOCUS_KINDS) for (const focusFromKeyboard of [false, true]) for (const pointerLocked of [false, true])
      for (const typing of [false, true]) for (const builderActive of [false, true]) for (const overlayOpen of [false, true]) {
        const r = keyTarget({ key, focus, focusFromKeyboard, pointerLocked, typing, builderActive, overlayOpen });
        expect(['control', 'game', 'blur']).toContain(r);
        // 'control' only ever answers Space or Enter, with keyboard focus on a control, not typing, not locked
        if (r === 'control') {
          expect(['Space', 'Enter']).toContain(key);
          expect(focus).not.toBe('none');
          expect(focusFromKeyboard && !pointerLocked && !typing).toBe(true);
        }
        // 'blur' only ever answers Esc, with a control focused, nothing open, not typing, not locked
        if (r === 'blur') {
          expect(key).toBe('Escape');
          expect(focus).not.toBe('none');
          expect(overlayOpen || pointerLocked || typing).toBe(false);
        }
        n++;
      }
    expect(n).toBe(keys.length * 6 * 2 * 2 * 2 * 2 * 2);
  });
});

// The wiring (source-level: src/main.ts needs a page): the game's key handler asks keyTarget before it jumps, opens the chat or walks.
describe('src/main.ts asks keyTarget first', () => {
  const main = fs.readFileSync(path.resolve(__dirname, '../../src/main.ts'), 'utf8');
  const handler = main.slice(main.indexOf("window.addEventListener('keydown', (e) => {\n  if (officeKeysQuiet("));
  const early = handler.slice(0, handler.indexOf("if (e.code === 'KeyX'"));

  it('calls keyTarget with the focus kind, how focus arrived, the lock, typing, build mode and whether something is open', () => {
    expect(early).toMatch(/keyTarget\(\{[^}]*key: e\.code[^}]*focus: hudFocusKind\(\)[^}]*focusFromKeyboard[^}]*pointerLocked[^}]*typing[^}]*builderActive: builder\.active[^}]*overlayOpen/);
  });
  it('leaves a key to the control, and takes the focus off it for an Esc with nothing open', () => {
    expect(early).toMatch(/=== 'control'\) return;/);
    expect(early).toMatch(/=== 'blur'/);
  });
  it('asks before the jump, the chat and the walk handling', () => {
    const at = (needle: string) => handler.indexOf(needle);
    expect(at('keyTarget(')).toBeGreaterThan(-1);
    for (const later of ["e.code === 'Space'", "e.key === 'Enter'", 'keys.add(e.code)']) expect(at('keyTarget('), later).toBeLessThan(at(later));
  });
  it('swallows Tab while the mouse is locked, and no longer switches the view with it (only V does)', () => {
    expect(early).toMatch(/pointerLocked && e\.code === 'Tab'[\s\S]{0,60}preventDefault/);
    expect(handler).toMatch(/viewSwitchKey\(e\.code\)/);
    expect(handler).not.toMatch(/e\.code === 'Tab' \|\| e\.code === 'KeyV'/);
  });
  it('Tab never reaches setMode, and the view switch buttons name V as their key', () => {
    const lines = handler.split('\n');
    const at = lines.findIndex((l) => /setMode\(mode === '2d' \? '3d' : '2d'\)/.test(l));
    expect(at).toBeGreaterThan(-1);
    expect(lines.slice(Math.max(0, at - 2), at + 1).join('\n')).not.toMatch(/'Tab'/); // the condition above it is viewSwitchKey only
    const html = fs.readFileSync(path.resolve(__dirname, '../../index.html'), 'utf8');
    expect(html.match(/<button data-mode="[23]d"[^>]*aria-keyshortcuts="V"/g)).toHaveLength(2);
  });
  it('drops the focus of an overlay control when the mouse gets locked', () => {
    expect(main).toMatch(/pointerlockchange[\s\S]{0,200}dropHudFocus/);
  });
});

// FC3.7 (quickstart K2): Enter or Space on the small map opens the map view and does nothing else.
describe('src/main.ts: the small map uses up its Enter and Space and hands the focus to the Map button', () => {
  const main = fs.readFileSync(path.resolve(__dirname, '../../src/main.ts'), 'utf8');
  const start = main.indexOf("minimapEl.addEventListener('keydown'");
  const handler = main.slice(start, main.indexOf('\n});', start));
  const focusFn = main.slice(main.indexOf('function hudFocusFromKeyboard'), main.indexOf('/** Takes the focus off an overlay control'));

  it('stops the key there, so the window handler never sees it as the game\'s (no chat, no jump)', () => {
    expect(start).toBeGreaterThan(-1);
    expect(handler).toMatch(/preventDefault\(\)/);
    expect(handler).toMatch(/stopPropagation\(\)/);
  });
  it('opens the map view, then focuses the Map button of the view switch', () => {
    expect(handler.indexOf("setMode('2d')")).toBeGreaterThan(-1);
    expect(handler).toMatch(/setMode\('2d'\);[\s\S]*focusMapButton\(\)/);
    expect(main).toMatch(/function focusMapButton\(\)[\s\S]{0,300}#viewToggle \[data-mode="2d"\][\s\S]{0,200}\.focus\(\)/);
  });
  it('counts that focus as keyboard focus, so Enter and Space stay the button\'s; a mouse press clears it', () => {
    expect(main).toMatch(/function focusMapButton\(\)[\s\S]{0,500}keyboardFocused = /);
    expect(focusFn).toMatch(/el === keyboardFocused/);
    expect(focusFn).toMatch(/:focus-visible/);
    expect(main).toMatch(/addEventListener\('pointerdown', \(\) => \{\s*keyboardFocused = null/);
  });
  it('a click on the small map stays as it is: it opens the map view and leaves the focus to the game', () => {
    expect(main).toMatch(/minimapEl\.addEventListener\('click', \(\) => setMode\('2d'\)\);/);
  });
  it('with the Map button focused, Enter and Space are the control\'s and walking keys are still the game\'s', () => {
    for (const key of ['Space', 'Enter', 'NumpadEnter']) expect(target({ key, focus: 'switch', focusFromKeyboard: true })).toBe('control');
    for (const key of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'KeyM', 'KeyV']) expect(target({ key, focus: 'switch', focusFromKeyboard: true })).toBe('game');
  });
});

// FC1.1: the Keys card is a side panel (src/hudSlots.ts `keys`), so its automatic first show goes through the panel manager (N1).
describe('keysCardFirstShow: the automatic first show of the Keys card (Q9) in the side slot', () => {
  it('shows it the first time in this browser (nothing stored, or storage blocked)', () => {
    expect(keysCardFirstShow(null, false)).toBe('show');
    expect(keysCardFirstShow('', false)).toBe('show');
  });
  it('never shows it again once it was seen', () => {
    expect(keysCardFirstShow(KEYS_SEEN_VALUE, false)).toBe('seen');
    expect(keysCardFirstShow(KEYS_SEEN_VALUE, true)).toBe('seen');
  });
  it('N1: in build mode it is skipped (no refusal note nobody asked for); the flag is not set, so it shows on the next load outside build', () => {
    expect(keysCardFirstShow(null, true)).toBe('skip');
  });
});

describe('src/main.ts and index.html: the Keys card in the side slot', () => {
  const root = path.resolve(__dirname, '../..');
  const main = fs.readFileSync(path.join(root, 'src/main.ts'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  it('#keysCard sits inside the side zone and the empty bottom-right zone is gone', () => {
    const side = html.slice(html.indexOf('data-hud-zone="side"'));
    const sideEnd = side.slice(0, side.indexOf('</div>\n      </div>'));
    expect(sideEnd).toContain('id="keysCard"');
    expect(html).not.toContain('data-hud-zone="bottom-right"');
  });
  it('setKeysCard goes through the panel manager, and the Keys panel is registered with it', () => {
    expect(main).toMatch(/registerSide\('keys'/);
    const fn = main.slice(main.indexOf('function setKeysCard'), main.indexOf('function setKeysCard') + 300);
    expect(fn).toMatch(/hudPanels\.open\('keys'\)/);
    expect(fn).toMatch(/hudPanels\.close\('keys'\)/);
  });
  it('the first show asks keysCardFirstShow with build mode, and writes the flag only when it showed (anything but show returns first)', () => {
    const fn = main.slice(main.indexOf('function showKeysCardFirstTime'), main.indexOf('function showKeysCardFirstTime') + 700);
    expect(fn).toMatch(/keysCardFirstShow\(readLocal\(KEYS_SEEN_KEY\), builder\.active\)/);
    expect(fn).toMatch(/!== 'show'\) return;/);
  });
});

describe('FC1.4: Esc with the board open closes the side panel before the board', () => {
  const main = fs.readFileSync(path.resolve(__dirname, '../../src/main.ts'), 'utf8');
  it('closeTopRightPanel asks the panel manager, not the Admin and Status panels by name', () => {
    const fn = main.slice(main.indexOf('function closeTopRightPanel'), main.indexOf('function closeTopRightPanel') + 200);
    expect(fn).toMatch(/hudPanels\.closeOwner\(\)/);
    expect(fn).not.toMatch(/adminPanel|statusPanel|\.click\(\)/);
  });
  it('the board\'s Esc runs it first and closes the board only when no panel closed', () => {
    // An opened chat goes before both (src/pointing/cover.ts boardEscapeStep).
    expect(main).toMatch(/step !== 'panel' \|\| !closeTopRightPanel\(\)\) pointingBoard\.escape\(\)/);
  });
});
