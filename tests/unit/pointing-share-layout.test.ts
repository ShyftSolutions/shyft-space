import { describe, expect, it } from 'vitest';
import { COMPACT_MAX_W, LIVE_MAX_W, boardSize, capBox, compactBox, liveBox } from '../../src/pointing/layout';

// Where the board is narrowed to a column (results) and capped (live), and how wide it calls itself.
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
