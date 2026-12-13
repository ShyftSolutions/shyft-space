import { describe, expect, it } from 'vitest';
import { BAR_SPLIT_BELOW, centreZone, hudReserves, topBand, type HudReservesInput } from '../../src/hudLayout';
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
  // The bar as measured on 2026-12-13 (fixtures-2a1.json): an admin, 3 people. One pill from 1150 px, two groups below.
  const pass = (viewW: number, peopleW: number) => {
    const split = viewW < BAR_SPLIT_BELOW;
    const input: HudReservesInput = {
      viewW, viewH: 768, view: '3d', mapW: 40, mapH: 30, peopleW,
      modesW: split ? 0 : 556, meW: split ? 92 : 0, placesW: split ? 511 : 0, viewToggleW: 110, barRowH: 38,
      chatH: 130, card: { side: 'right', h: 160 }, bottomRightH: 120, bottomCentreH: 0, noticesH: 200, sideOpen: true,
    };
    return hudReserves(input);
  };
  for (const [w, people] of [[1024, 261], [1149, 260], [1150, 206], [1280, 206], [1440, 240]] as const) {
    it(`${w} px wide`, () => {
      const first = pass(w, people);
      expect(pass(w, people)).toEqual(first); // same measured input, same answer: the next pass has nothing to write
      expect(first.slotH).toBeGreaterThanOrEqual(200); // the side slot keeps its minimum
      expect(first.barRows).toBe(w < BAR_SPLIT_BELOW ? 2 : 1);
    });
  }
});

describe('the 2b pass settles in one step (topBand then centreZone, outputs fed back)', () => {
  for (const [w, people] of [[1024, 261], [1149, 260], [1150, 206], [1280, 206], [1440, 240]] as const) {
    it(`${w} px wide`, () => {
      const split = w < BAR_SPLIT_BELOW;
      const sides = { viewW: w, peopleW: people, peopleH: 200, card: { side: 'left' as const, w: 300, h: 160 }, sidePanelLeft: w - 16 - 340 };
      const base = {
        ...sides, viewH: 768, view: '3d' as const, mapW: 40, mapH: 30,
        modesW: split ? 0 : 556, meW: split ? 92 : 0, placesW: split ? 511 : 0, viewToggleW: 110, barRowH: 38, barW: split ? 511 : 674,
        pillsW: 260, pillsH: 28, callW: 466, chatH: 130, bottomRightH: 120, bottomCentreH: 40, hintShows: true,
      };
      const first = topBand(base);
      const second = topBand({ ...base, callW: Math.min(466, first.callMaxW), pillsW: Math.min(260, first.pillsW || 260) });
      expect(second).toEqual(first);
      const c = (r: typeof first) => centreZone({ ...sides, viewH: 768, row2Top: r.row2Top, bottomReserve: r.bottomReserve, chatH: 130, bottomCentreH: 40, bottomRightH: 120, callH: Math.min(240, r.callMaxH) });
      expect(c(second)).toEqual(c(first));
      expect(first.row2Top).toBeGreaterThan(0);
    });
  }
});
