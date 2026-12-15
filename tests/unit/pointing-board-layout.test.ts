import { describe, expect, it } from 'vitest';
import { BOARD_MARGIN, BOARD_MIN_BODY, boardBox, boxesOverlap } from '../../src/pointing/layout';

// The board never starts under the call panel, whatever the panel holds (E3).
const bottom = (b: { y: number; h: number }) => b.y + b.h;

describe('boardBox', () => {
  it('no call: 16 px at the sides and bottom, 64 px from the top', () => {
    const box = boardBox({ w: 1280, h: 720 }, null);
    expect(box).toMatchObject({ x: 16, y: 64, w: 1248, h: 720 - 64 - 16, scrolls: false });
  });

  it('three tiles at 1280x720: starts 8 px below the call panel', () => {
    const panel = { x: 380, y: 64, w: 520, h: 190 };
    const box = boardBox({ w: 1280, h: 720 }, panel);
    expect(box.y).toBe(bottom(panel) + 8);
    expect(bottom(box)).toBe(720 - 16);
    expect(box.scrolls).toBe(false);
  });

  it('two tile rows at 1024x768: the board gets short, so its body scrolls and its header stays', () => {
    const panel = { x: 100, y: 64, w: 800, h: 340 };
    const box = boardBox({ w: 1024, h: 768 }, panel);
    expect(box.y).toBe(bottom(panel) + 8);
    expect(box.h).toBeLessThan(BOARD_MIN_BODY);
    expect(box.scrolls).toBe(true);
  });

  it('a folded share (tiles plus one bar line) leaves the board room', () => {
    const panel = { x: 380, y: 64, w: 520, h: 190 + 34 };
    const box = boardBox({ w: 1280, h: 720 }, panel);
    expect(box.y).toBeGreaterThanOrEqual(bottom(panel) + 8);
    expect(box.scrolls).toBe(false);
  });

  it('never starts above the top bar, which in first person is lower and at 1024 px two rows high', () => {
    const bar = { x: 600, y: 140, w: 400, h: 88 };
    const box = boardBox({ w: 1024, h: 768 }, null, bar);
    expect(box.y).toBe(bottom(bar) + 8);
  });

  it('every case: no board control is under the call panel', () => {
    const pages = [{ w: 1280, h: 720 }, { w: 1024, h: 768 }, { w: 800, h: 600 }, { w: 1920, h: 1080 }];
    for (const page of pages) {
      for (const h of [0, 60, 190, 224, 340, 500, 900]) {
        const panel = h === 0 ? null : { x: 100, y: 64, w: 600, h };
        const box = boardBox(page, panel);
        if (panel) expect(box.y, `${page.w}x${page.h} panel ${h}`).toBeGreaterThanOrEqual(bottom(panel) + 8);
        expect(box.x).toBe(BOARD_MARGIN);
        expect(box.w).toBe(page.w - 2 * BOARD_MARGIN);
        expect(box.h).toBeGreaterThan(0);
      }
    }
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
