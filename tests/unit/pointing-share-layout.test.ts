import { describe, expect, it } from 'vitest';
import {
  BESIDE_BOARD_MIN_W,
  BESIDE_MIN_AREA_W,
  COMPACT_MAX_W,
  LIVE_MAX_W,
  SHARE_GAP,
  SHARE_MIN_W,
  STACKED_MIN_SHARE_H,
  boardBox,
  boardReserves,
  boardSize,
  boxesOverlap,
  capBox,
  compactBox,
  liveBox,
  splitWithShare,
} from '../../src/pointing/layout';
import { BAR_H, topRightColumn, type Box } from '../../src/hudLayout';

// Where the board is narrowed to a column (results), capped (live), and where a running share sits beside it or under its head.
const MAP = { w: 60, h: 40 };
const CHIP = { x: 16, y: 16, w: 260, h: 44 };

/** The area the board gets on a page and a view (the same pure rule the board's place() uses), with no call strip. */
function areaFor(page: { w: number; h: number }, view: '2d' | '3d'): Box {
  const col = topRightColumn({ viewW: page.w, viewH: page.h, mode: view, barH: BAR_H, switchW: 190, mapW: MAP.w, mapH: MAP.h });
  const b = boardBox(page, null, boardReserves({ chip: CHIP, viewSwitch: col.viewSwitch, minimap: col.minimap }));
  return { x: b.x, y: b.y, w: b.w, h: b.h };
}

const inside = (b: Box, a: Box) => b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;
const PAGES = [
  { w: 1280, h: 800 },
  { w: 1440, h: 900 },
  { w: 2560, h: 1000 },
  { w: 1024, h: 768 },
];

describe('capBox, compactBox, liveBox', () => {
  const area = { x: 16, y: 100, w: 1248, h: 600 };
  it('compactBox is 860 wide, centred on the page, with the area top and height', () => {
    const b = compactBox(area, 1280);
    expect(b).toEqual({ x: 210, y: 100, w: COMPACT_MAX_W, h: 600 });
    expect(b.x + b.w / 2).toBe(640); // the page's middle
  });
  it('is pushed inside the area when the page middle does not fit (a side panel on the right)', () => {
    const narrow = { x: 16, y: 100, w: 700, h: 500 };
    expect(compactBox(narrow, 1280)).toEqual({ x: 16, y: 100, w: 700, h: 500 });
    const right = { x: 500, y: 100, w: 800, h: 500 }; // an area that starts right of the page's middle
    const b = compactBox(right, 1300);
    expect(b.x).toBeGreaterThanOrEqual(500);
    expect(b.x + b.w).toBeLessThanOrEqual(1300);
  });
  it('liveBox never exceeds 1680 and is centred on the page where the area allows', () => {
    const wide = { x: 16, y: 64, w: 2528, h: 700 };
    const b = liveBox(wide, 2560);
    expect(b.w).toBe(LIVE_MAX_W);
    expect(b.x).toBe(440);
    expect(liveBox(area, 1280)).toEqual(area); // narrower than the cap: the area as it is
  });
  it('capBox keeps a narrower area whole', () => {
    expect(capBox(area, 1280, 5000)).toEqual(area);
  });
});

describe('boardSize', () => {
  it('narrow below 860, wide from 1400, normal between', () => {
    expect(boardSize(640)).toBe('narrow');
    expect(boardSize(859)).toBe('narrow');
    expect(boardSize(860)).toBe('normal');
    expect(boardSize(1399)).toBe('normal');
    expect(boardSize(1400)).toBe('wide');
    expect(boardSize(1680)).toBe('wide');
  });
});

describe('splitWithShare', () => {
  const base = { compact: false, sharing: true, choice: null as 'shown' | 'hidden' | null };

  it('no share, or a hidden one: the board alone, no share box', () => {
    const area = areaFor({ w: 1440, h: 900 }, '2d');
    expect(splitWithShare(area, 1440, { ...base, sharing: false }).mode).toBe('alone');
    const hidden = splitWithShare(area, 1440, { ...base, choice: 'hidden' });
    expect(hidden.mode).toBe('alone');
    expect(hidden.share).toBeNull();
    expect(hidden.board).toEqual(liveBox(area, 1440));
  });

  it('a wide area shows the share by default, on the left, with the board on the right and an 8 px gap', () => {
    const area = areaFor({ w: 1440, h: 900 }, '2d');
    const s = splitWithShare(area, 1440, base);
    expect(s.mode).toBe('beside');
    expect(s.share).not.toBeNull();
    expect(s.share!.x + s.share!.w + SHARE_GAP).toBe(s.board.x);
    expect(s.share!.y).toBe(area.y);
    expect(s.board.y).toBe(area.y);
    expect(s.board.h).toBe(area.h);
  });

  it('a narrow area keeps the share folded until asked; asked, it is stacked under the board head', () => {
    const area = areaFor({ w: 1024, h: 768 }, '2d');
    expect(area.w).toBeLessThan(BESIDE_MIN_AREA_W);
    expect(splitWithShare(area, 1024, base).mode).toBe('alone');
    const s = splitWithShare(area, 1024, { ...base, choice: 'shown', headH: 90 });
    expect(s.mode).toBe('stacked');
    expect(s.board.h).toBe(90);
    expect(s.share!.y).toBe(area.y + 90 + SHARE_GAP);
    expect(s.share!.y + s.share!.h).toBe(area.y + area.h); // fills the area under the head
    expect(s.share!.x).toBe(s.board.x);
    expect(s.share!.w).toBe(s.board.w);
  });

  it('stacked with too little height left for the share stays folded', () => {
    const area = { x: 16, y: 100, w: 900, h: 260 };
    expect(splitWithShare(area, 1000, { ...base, choice: 'shown', headH: 120 }).mode).toBe('alone');
    expect(area.h - 120 - SHARE_GAP).toBeLessThan(STACKED_MIN_SHARE_H);
  });

  it('beside, a hidden choice goes back to the board alone; a shown choice keeps it', () => {
    const area = areaFor({ w: 1280, h: 800 }, '2d');
    expect(splitWithShare(area, 1280, { ...base, choice: 'shown' }).mode).toBe('beside');
    expect(splitWithShare(area, 1280, { ...base, choice: 'hidden' }).mode).toBe('alone');
  });

  it('compact boards sit right next to the share, at most 860 wide', () => {
    const area = areaFor({ w: 2560, h: 1000 }, '2d');
    const s = splitWithShare(area, 2560, { ...base, compact: true });
    expect(s.mode).toBe('beside');
    expect(s.board.w).toBeLessThanOrEqual(COMPACT_MAX_W);
    expect(s.share!.x + s.share!.w + SHARE_GAP).toBe(s.board.x);
  });

  for (const page of PAGES) {
    for (const view of ['2d', '3d'] as const) {
      for (const compact of [false, true]) {
        for (const choice of [null, 'shown', 'hidden'] as const) {
          it(`${page.w}x${page.h} ${view}${compact ? ' compact' : ''}${choice ? ` ${choice}` : ''}: inside the area, no overlap, the board is never under its minimum`, () => {
            const area = areaFor(page, view);
            const s = splitWithShare(area, page.w, { compact, sharing: true, choice, headH: 100 });
            expect(inside(s.board, area)).toBe(true);
            if (s.share) {
              expect(inside(s.share, area)).toBe(true);
              expect(boxesOverlap(s.board, s.share)).toBe(false);
            }
            if (s.mode === 'beside') {
              expect(s.board.w).toBeGreaterThanOrEqual(BESIDE_BOARD_MIN_W);
              expect(s.share!.w).toBeGreaterThanOrEqual(SHARE_MIN_W);
              expect(s.share!.h).toBeLessThanOrEqual(area.h);
            }
            if (s.mode === 'alone') expect(s.share).toBeNull();
            expect(s.board.w).toBeLessThanOrEqual(compact ? COMPACT_MAX_W : LIVE_MAX_W);
          });
        }
      }
    }
  }

  it('the share is as tall as a 16:9 picture plus its bar and padding, never more than the area', () => {
    const area = areaFor({ w: 1280, h: 800 }, '2d');
    const s = splitWithShare(area, 1280, base);
    const picture = Math.round(((s.share!.w - 20) * 9) / 16);
    expect(s.share!.h).toBe(Math.min(area.h, picture + 44 + 20));
  });
});
