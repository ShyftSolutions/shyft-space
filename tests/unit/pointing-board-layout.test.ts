import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BOARD_GAP, BOARD_MARGIN, BOARD_MIN_BODY, BOARD_MIN_W, boardBox, boardReserves, boxesOverlap } from '../../src/pointing/layout';
import { BAR_H, HUD_GAP, HUD_INSET, MINIMAP_FRAME, MINIMAP_SCALE, aboveBar, topRightColumn } from '../../src/hudLayout';

// Where the Pointing board sits in the new layout: below the place chip row, a gap over the bar, left of the top-right column in
// first person (the view switch and the small map are never covered) and below the switch row in the map view. The board never starts under the
// call panel, whatever the panel holds (E3), and never reaches the bar.
const bottom = (b: { y: number; h: number }) => b.y + b.h;
const right = (b: { x: number; w: number }) => b.x + b.w;
const MAP = { w: 60, h: 40 }; // the world's size in tiles (the small map is drawn at 4 px a tile with a 3 px frame)
const SWITCH_W = 190;
const CHIP = (w = 260) => ({ x: HUD_INSET, y: HUD_INSET, w, h: 44 });

/** The reserves the board is given for a page and a view (the same pure rule main's layout pass uses for the top-right column). */
function reservesFor(page: { w: number; h: number }, view: '2d' | '3d', chip: { x: number; y: number; w: number; h: number } | null = CHIP()) {
  const col = topRightColumn({ viewW: page.w, viewH: page.h, mode: view, barH: BAR_H, switchW: SWITCH_W, mapW: MAP.w, mapH: MAP.h });
  return { col, reserves: boardReserves({ chip, viewSwitch: col.viewSwitch, minimap: col.minimap }) };
}

describe('boardReserves', () => {
  it('map view: the chip row and the switch row; no small map', () => {
    const { col, reserves } = reservesFor({ w: 1440, h: 900 }, '2d');
    expect(reserves.topLine).toBe(44 + HUD_INSET);
    expect(reserves.viewSwitch).toEqual(col.viewSwitch);
    expect(reserves.minimap).toBeNull();
  });
  it('first person: the small map is a reserve too', () => {
    const { col, reserves } = reservesFor({ w: 1024, h: 768 }, '3d');
    expect(reserves.minimap).toEqual(col.minimap);
    expect(col.minimap).not.toBeNull();
    expect(col.minimap!.w).toBe(MAP.w * MINIMAP_SCALE + 2 * MINIMAP_FRAME);
  });
  it('no chip measured (hidden): the top line is the inset', () => {
    expect(reservesFor({ w: 1280, h: 720 }, '2d', null).reserves.topLine).toBe(0);
  });
});

describe('boardBox', () => {
  it('map view 1440x900, no call: below the switch row, a gap above the bar, the whole width', () => {
    const page = { w: 1440, h: 900 };
    const { col, reserves } = reservesFor(page, '2d');
    const box = boardBox(page, null, reserves);
    expect(box.x).toBe(BOARD_MARGIN);
    expect(right(box)).toBe(page.w - BOARD_MARGIN);
    expect(box.y).toBe(col.viewSwitch.y + col.viewSwitch.h + BOARD_GAP); // under the switch row (the chip row is higher)
    expect(bottom(box)).toBe(page.h - aboveBar(BAR_H)); // ends a gap (HUD_GAP) over the bar, so the chat log never shows under it
    expect(box.scrolls).toBe(false);
  });

  it('first person 1024x768, no call: starts under the chip row, ends left of the switch and the small map', () => {
    const page = { w: 1024, h: 768 };
    const { col, reserves } = reservesFor(page, '3d');
    const box = boardBox(page, null, reserves);
    expect(box.y).toBe(reserves.topLine + BOARD_GAP);
    expect(box.x).toBe(BOARD_MARGIN);
    const columnLeft = Math.min(col.viewSwitch.x, col.minimap!.x);
    expect(right(box)).toBe(columnLeft - BOARD_GAP);
    expect(boxesOverlap(box, col.viewSwitch)).toBe(false);
    expect(boxesOverlap(box, col.minimap!)).toBe(false);
    expect(bottom(box)).toBeLessThanOrEqual(page.h - aboveBar(BAR_H));
  });

  it('the board never reaches the bar, in either view, at any listed size (even with a tall call strip)', () => {
    const sizes = [{ w: 900, h: 700 }, { w: 1024, h: 768 }, { w: 1280, h: 600 }, { w: 1280, h: 720 }, { w: 1440, h: 900 }, { w: 1920, h: 1080 }];
    for (const page of sizes) {
      for (const view of ['2d', '3d'] as const) {
        const { col, reserves } = reservesFor(page, view);
        const bar = { x: 0, y: page.h - aboveBar(BAR_H) + HUD_GAP, w: page.w, h: BAR_H };
        for (const h of [0, 80, 114, 190, 340]) {
          const panel = h === 0 ? null : { x: 100, y: 64, w: 600, h };
          const box = boardBox(page, panel, reserves);
          const label = `${page.w}x${page.h} ${view} panel ${h}`;
          expect(boxesOverlap(box, bar), label).toBe(false);
          expect(boxesOverlap(box, col.viewSwitch), label).toBe(false);
          if (col.minimap) expect(boxesOverlap(box, col.minimap), label).toBe(false);
          if (panel) expect(box.y, label).toBeGreaterThanOrEqual(bottom(panel) + BOARD_GAP);
          expect(box.h, label).toBeGreaterThan(0);
          expect(box.w, label).toBeGreaterThan(0);
        }
      }
    }
  });

  it('1280x720 with a compact call strip: starts 8 px below the strip and keeps room for the body', () => {
    const page = { w: 1280, h: 720 };
    const panel = { x: 380, y: 64, w: 520, h: 76 };
    const { reserves } = reservesFor(page, '2d');
    const box = boardBox(page, panel, reserves);
    expect(box.y).toBeGreaterThanOrEqual(bottom(panel) + BOARD_GAP);
    expect(bottom(box)).toBe(page.h - aboveBar(BAR_H));
  });

  it('two tile rows at 1024x768 first person: the board gets short, so its body scrolls and its header stays', () => {
    const page = { w: 1024, h: 768 };
    const panel = { x: 100, y: 64, w: 600, h: 340 };
    const { reserves } = reservesFor(page, '3d');
    const box = boardBox(page, panel, reserves);
    expect(box.y).toBe(bottom(panel) + BOARD_GAP);
    expect(box.h).toBeLessThan(BOARD_MIN_BODY);
    expect(box.scrolls).toBe(true);
  });

  it('a folded share (tiles plus one bar line) leaves the board room', () => {
    const page = { w: 1280, h: 720 };
    const panel = { x: 380, y: 64, w: 520, h: 76 + 34 };
    const { reserves } = reservesFor(page, '2d');
    const box = boardBox(page, panel, reserves);
    expect(box.y).toBeGreaterThanOrEqual(bottom(panel) + BOARD_GAP);
    expect(box.scrolls).toBe(false);
  });

  it('a chip row taller than the default (two lines of arena pills) pushes the board down', () => {
    const page = { w: 1440, h: 900 };
    const chip = { x: HUD_INSET, y: HUD_INSET, w: 500, h: 120 };
    const { reserves } = reservesFor(page, '3d', chip);
    expect(boardBox(page, null, reserves).y).toBe(chip.y + chip.h + BOARD_GAP);
  });

  it('the board reaches down to the bottom band of the page, so no chat log shows under it, at every listed size and view', () => {
    const sizes = [{ w: 900, h: 700 }, { w: 1024, h: 768 }, { w: 1280, h: 720 }, { w: 1288, h: 714 }, { w: 1440, h: 900 }, { w: 1920, h: 1080 }];
    for (const page of sizes) {
      for (const view of ['2d', '3d'] as const) {
        const { reserves } = reservesFor(page, view);
        const box = boardBox(page, null, reserves);
        const barTop = page.h - HUD_INSET - BAR_H;
        expect(barTop - bottom(box), `${page.w}x${page.h} ${view}`).toBe(HUD_GAP);
      }
    }
  });

  it('a window too short for the body still stops above the bar', () => {
    const page = { w: 1024, h: 420 };
    const { reserves } = reservesFor(page, '2d');
    const box = boardBox(page, { x: 100, y: 64, w: 600, h: 76 }, reserves);
    expect(bottom(box)).toBeLessThanOrEqual(page.h - aboveBar(BAR_H));
  });
});

// FC1.3 (ui-redesign fix cycle 1, R1): the board ends left of the open side panel (Status, Pets, Arena, Admin, Keys), so its close button is never
// under one. Spec 015 puts panels above the board; the board only makes room while one is open.
describe('boardBox with a side panel open (FC1.3)', () => {
  const KEYS_W = 360; // the widest side panel (the Keys card)
  const sideOf = (page: { w: number; h: number }, view: '2d' | '3d', w = KEYS_W) => {
    const { col } = reservesFor(page, view);
    return { x: page.w - HUD_INSET - w, y: col.slotTop, w, h: 300 };
  };
  const withSide = (page: { w: number; h: number }, view: '2d' | '3d', side: { x: number; y: number; w: number; h: number } | null) => {
    const { col } = reservesFor(page, view);
    return { col, reserves: boardReserves({ chip: CHIP(), viewSwitch: col.viewSwitch, minimap: col.minimap, side }) };
  };

  it('the reserves carry the side box, or null without one (the box of today)', () => {
    const page = { w: 1280, h: 720 };
    const side = sideOf(page, '2d');
    expect(withSide(page, '2d', side).reserves.side).toEqual(side);
    expect(reservesFor(page, '2d').reserves.side).toBeNull();
    expect(boardBox(page, null, withSide(page, '2d', null).reserves)).toEqual(boardBox(page, null, reservesFor(page, '2d').reserves));
  });
  for (const page of [{ w: 1024, h: 768 }, { w: 1280, h: 720 }, { w: 1440, h: 900 }, { w: 900, h: 700 }]) for (const view of ['2d', '3d'] as const) {
    it(`${page.w}x${page.h} ${view}: the board's right edge is left of the side panel by BOARD_GAP, and never under it`, () => {
      const side = sideOf(page, view);
      const { reserves } = withSide(page, view, side);
      const box = boardBox(page, null, reserves);
      expect(right(box)).toBeLessThanOrEqual(side.x - BOARD_GAP);
      expect(boxesOverlap(box, side)).toBe(false);
      expect(box.w).toBeGreaterThanOrEqual(BOARD_MIN_W);
    });
  }
  it('map view: the board ends at side.x - BOARD_GAP exactly when the panel is the nearest thing at the right', () => {
    const page = { w: 1440, h: 900 };
    const side = sideOf(page, '2d');
    expect(right(boardBox(page, null, withSide(page, '2d', side).reserves))).toBe(side.x - BOARD_GAP);
  });
  it('a narrower side panel (Status) leaves more of the board; closing the panel gives the whole width back', () => {
    const page = { w: 1440, h: 900 };
    const wide = boardBox(page, null, withSide(page, '2d', sideOf(page, '2d', 360)).reserves);
    const narrow = boardBox(page, null, withSide(page, '2d', sideOf(page, '2d', 260)).reserves);
    const none = boardBox(page, null, withSide(page, '2d', null).reserves);
    expect(narrow.w - wide.w).toBe(100);
    expect(none.w - narrow.w).toBe(260 + BOARD_GAP);
  });
  it('F2: 900x700, both views, the widest panel: the board keeps at least BOARD_MIN_W (480), its head and bar wrap and its body scrolls inside', () => {
    expect(BOARD_MIN_W).toBe(480);
    for (const view of ['2d', '3d'] as const) {
      const page = { w: 900, h: 700 };
      const side = sideOf(page, view);
      const box = boardBox(page, null, withSide(page, view, side).reserves);
      expect(box.w, view).toBeGreaterThanOrEqual(480);
      expect(box.x, view).toBe(BOARD_MARGIN);
      expect(right(box), view).toBeLessThanOrEqual(side.x - BOARD_GAP);
    }
  });
  it('below the supported sizes: when less than BOARD_MIN_W would remain the board keeps 480 and the panel lies over it, as it does today', () => {
    const page = { w: 700, h: 600 };
    const side = sideOf(page, '2d');
    const box = boardBox(page, null, withSide(page, '2d', side).reserves);
    expect(box.w).toBe(BOARD_MIN_W);
    expect(right(box)).toBeLessThanOrEqual(page.w - BOARD_MARGIN);
  });
  it('the floor never makes the board wider than it was without the panel (a page narrower than 480 + margins)', () => {
    const page = { w: 400, h: 600 };
    const side = sideOf(page, '2d', 200);
    const without = boardBox(page, null, withSide(page, '2d', null).reserves);
    expect(boardBox(page, null, withSide(page, '2d', side).reserves).w).toBe(without.w);
  });
  it('first person: the side panel and the switch/small map column together never leave the board under either', () => {
    const page = { w: 1024, h: 768 };
    const side = sideOf(page, '3d', 300);
    const { col, reserves } = withSide(page, '3d', side);
    const box = boardBox(page, null, reserves);
    expect(boxesOverlap(box, side)).toBe(false);
    expect(boxesOverlap(box, col.viewSwitch)).toBe(false);
    expect(boxesOverlap(box, col.minimap!)).toBe(false);
  });
});

describe('the board reads the side zone and re-places when a side panel opens or closes (FC1.3)', () => {
  const read = (f: string) => fs.readFileSync(path.resolve(__dirname, '../..', f), 'utf8');
  it('src/pointing/board.ts measures the side zone and watches it', () => {
    const board = read('src/pointing/board.ts');
    expect(board).toMatch(/side: rect\(this\.deps\.side\)/);
    expect(board).toMatch(/deps\.side/);
  });
  it('src/main.ts hands it the side zone and asks for a new place on every side change', () => {
    const main = read('src/main.ts');
    expect(main).toMatch(/side: document\.querySelector<HTMLElement>\('\[data-hud-zone="side"\]'\)!/);
    expect(main).toMatch(/hudPanels\.onSideChange\(\(\) => pointingBoard\.place\(\)\)/);
  });
});

describe('boxesOverlap (what the open board makes inert)', () => {
  const board = { x: 16, y: 226, w: 1248, h: 478 };
  it('a box the board sits on is covered', () => {
    expect(boxesOverlap({ x: 16, y: 640, w: 300, h: 60 }, board)).toBe(true); // chat at the bottom left
    expect(boxesOverlap({ x: 1178, y: 571, w: 86, h: 37 }, board)).toBe(true); // the Build button
    expect(boxesOverlap({ x: 0, y: 0, w: 1280, h: 720 }, board)).toBe(true); // the map
  });
  it('a box above the board (the people list with a call on) is not covered, even when it touches', () => {
    expect(boxesOverlap({ x: 16, y: 64, w: 200, h: 120 }, board)).toBe(false);
    expect(boxesOverlap({ x: 16, y: 106, w: 200, h: 120 }, board)).toBe(false); // bottom edge on the board's top edge
  });
  it('a hidden box (no size) is never covered', () => {
    expect(boxesOverlap({ x: 0, y: 0, w: 0, h: 0 }, board)).toBe(false);
    expect(boxesOverlap({ x: 100, y: 300, w: 0, h: 40 }, board)).toBe(false);
  });
});

describe('the board in the page and the style sheet', () => {
  const read = (f: string) => fs.readFileSync(path.resolve(__dirname, '../..', f), 'utf8');
  const html = read('index.html');
  const css = read('src/style.css');

  it('the board is a dialog of the overlay itself (not in a zone); the cue is in the bottom band with the music card', () => {
    expect(html).toMatch(/<div id="pointingBoard" class="panel" role="dialog" aria-label="Pointing board" hidden><\/div>/);
    const bottom = html.slice(html.indexOf('data-hud-zone="bottom"'), html.indexOf('data-hud-zone="centre"'));
    expect(bottom).toContain('id="pointingCue"');
    expect(bottom).not.toContain('id="pointingBoard"');
  });

  it('the board is under the side panels and the notices, over the map, and has no navy of its own', () => {
    const rule = (sel: string) => css.split('\n').find((l) => l.startsWith(sel + ' {')) ?? '';
    expect(rule('#pointingBoard')).toMatch(/z-index:\s*var\(--z-overlay\)/);
    expect(rule('#pointingBoard')).not.toMatch(/background/); // the panel's own --panel
    expect(css).not.toMatch(/#1c1f32|#272b45|#f5d57e/i);
  });

  it('the cue takes the music card\'s place in the bottom band', () => {
    expect(css).toMatch(/#pointingCue \{ grid-area: jamL;/);
  });
});
