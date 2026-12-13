import { describe, expect, it } from 'vitest';
import { barMaxWidth, barOverflow, hudReserves, type BarOverflowInput, type HudReservesInput } from '../../src/hudLayout';
import { closesOnFocusOut, itemChecked, menuStep } from '../../src/hudMore';
import { changedEntries } from '../../src/hudZones';

describe('changedEntries (a pass writes only what changed)', () => {
  it('returns every value the first time and nothing the second', () => {
    const last = new Map<string, string>();
    const next = { '--hud-bar-max-w': '500px', '--hud-br-reserve': '140px' };
    expect(changedEntries(last, next)).toEqual([['--hud-bar-max-w', '500px'], ['--hud-br-reserve', '140px']]);
    expect(changedEntries(last, next)).toEqual([]);
  });
  it('returns only the value that moved', () => {
    const last = new Map<string, string>();
    changedEntries(last, { a: '1px', b: '2px' });
    expect(changedEntries(last, { a: '1px', b: '3px' })).toEqual([['b', '3px']]);
    expect(changedEntries(last, { a: '1px', b: '3px' })).toEqual([]);
  });
});

describe('a layout pass settles in one step (the outputs fed back in give the same outputs)', () => {
  // Widths as measured on 2026-12-13 (fixtures-2a1.json): admin bar, 3 people.
  const widths = { mic: 38, cam: 38, desk: 60, character: 90, status: 144, pets: 76, arena: 65, admin: 68 };
  const pass = (viewW: number, peopleW: number) => {
    const bar: BarOverflowInput = { viewW, barMaxW: barMaxWidth(viewW, peopleW), admin: true, widths, separatorW: 5, moreW: 60, gap: 4, padding: 12 };
    const over = barOverflow(bar);
    const input: HudReservesInput = {
      viewW, viewH: 768, view: '3d', mapW: 40, mapH: 30, peopleW, pillW: over.pillW, viewToggleW: 110, barRowH: 38,
      chatH: 130, card: { side: 'right', h: 160 }, bottomRightH: 120, bottomCentreH: 0, noticesH: 200, sideOpen: true,
    };
    return { over, reserves: hudReserves(input) };
  };
  for (const [w, people] of [[1024, 261], [1280, 206], [1440, 240]] as const) {
    it(`${w} px wide`, () => {
      const first = pass(w, people);
      expect(pass(w, people)).toEqual(first); // same measured input, same answer: the next pass has nothing to write
      expect(first.reserves.slotH).toBeGreaterThanOrEqual(200); // the side slot keeps its minimum
    });
  }
});

describe('menuStep (arrow keys in the More menu)', () => {
  it('moves down and up, wrapping', () => {
    expect(menuStep(0, 3, 'ArrowDown')).toBe(1);
    expect(menuStep(2, 3, 'ArrowDown')).toBe(0);
    expect(menuStep(0, 3, 'ArrowUp')).toBe(2);
    expect(menuStep(-1, 3, 'ArrowDown')).toBe(0);
  });
  it('Home and End jump', () => {
    expect(menuStep(1, 3, 'Home')).toBe(0);
    expect(menuStep(0, 3, 'End')).toBe(2);
  });
  it('ignores other keys and an empty menu', () => {
    expect(menuStep(0, 3, 'a')).toBeNull();
    expect(menuStep(0, 0, 'ArrowDown')).toBeNull();
  });
});

describe('the More menu closes when focus leaves it (N2)', () => {
  it('closes only when focus goes to something outside the button and the menu', () => {
    expect(closesOnFocusOut(false)).toBe(true);
    expect(closesOnFocusOut(true)).toBe(false); // from the button into the menu, or between items
    expect(closesOnFocusOut(null)).toBe(false); // a click on the page is the pointer handler's job
  });
  it('shows a moved button as checked when its panel is open (pressed or lit)', () => {
    expect(itemChecked('true', false)).toBe(true);
    expect(itemChecked(null, true)).toBe(true);
    expect(itemChecked('false', false)).toBe(false);
    expect(itemChecked(null, false)).toBe(false);
  });
});
