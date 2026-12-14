import { describe, expect, it } from 'vitest';
import { HUD_GAP, MAP_FRAME, MAP_MARGIN, cameraKey, createMeasureGate, jamCardSide, minimapOrigin, placeMapLabel, zoneLeft } from '../../src/hudLayout';

describe('zoneLeft (the area name against the actions pill)', () => {
  // Measured boxes from the bug sweep: the actions pill starts at x=488 at 1000 px, 568 at 1200 px, 696 at 1400 px for an admin.
  const cases = [
    { page: 1000, pillLeft: 488, width: 114 },
    { page: 1200, pillLeft: 568, width: 114 },
    { page: 1400, pillLeft: 696, width: 114 },
  ];
  for (const c of cases) {
    it(`keeps "Open Office" clear of the pill at ${c.page} px`, () => {
      const left = zoneLeft(c.width, c.page, 212, c.pillLeft - 8);
      expect(left + c.width).toBeLessThanOrEqual(c.pillLeft - 8);
      expect(left).toBeGreaterThanOrEqual(212);
    });
  }
  it('stays centered when the middle is free', () => {
    expect(zoneLeft(114, 1400, 212, 768 - 8)).toBe((1400 - 114) / 2);
  });
  it('keeps the people list clear when there is no room at all', () => {
    expect(zoneLeft(300, 1000, 212, 400)).toBe(212);
  });
});

describe('placeMapLabel (the room label on the map)', () => {
  const page = { w: 1400, h: 800 };
  const label = { cx: 700, bottom: 90, w: 150, h: 25 };
  it('is left alone when nothing is in the way', () => {
    expect(placeMapLabel(label, page, [], 64)).toEqual({ cx: 700, bottom: 90 });
  });
  it('is not cut off at the top edge', () => {
    const r = placeMapLabel({ ...label, bottom: 20 }, page, [], 64);
    expect(r.bottom - label.h).toBeGreaterThanOrEqual(64);
  });
  it('stays inside the page sideways', () => {
    expect(placeMapLabel({ ...label, cx: 10 }, page, [], 64).cx).toBe(8 + 75);
    expect(placeMapLabel({ ...label, cx: 1395 }, page, [], 64).cx).toBe(1400 - 8 - 75);
  });
  it('moves below the call panel when there is no room above it', () => {
    const panel = { x: 467, y: 64, w: 466, h: 154 };
    const r = placeMapLabel(label, page, [panel], 64);
    expect(r.bottom - label.h).toBeGreaterThanOrEqual(panel.y + panel.h);
  });
  it('moves above the call panel when there is room', () => {
    const panel = { x: 467, y: 300, w: 466, h: 154 };
    const r = placeMapLabel({ ...label, bottom: 330 }, page, [panel], 64);
    expect(r.bottom).toBeLessThanOrEqual(panel.y);
  });
});

describe('jamCardSide (the music card against desks)', () => {
  it('stays put when its side hides no desks', () => {
    expect(jamCardSide('left', 0, 3)).toBe('left');
  });
  it('moves to the other side when its own side hides desks and the other hides fewer', () => {
    expect(jamCardSide('left', 3, 0)).toBe('right');
    expect(jamCardSide('right', 1, 2)).toBe('left');
  });
  it('does not flip back and forth on a tie', () => {
    expect(jamCardSide('right', 2, 2)).toBe('right');
  });
  it('keeps to the left while a right-hand panel is open, even when the left hides more desks', () => {
    expect(jamCardSide('right', 0, 0, { rightBlocked: true })).toBe('left');
    expect(jamCardSide('left', 5, 0, { rightBlocked: true })).toBe('left');
  });
  it('goes back to the right once the right-hand panels are closed', () => {
    expect(jamCardSide('left', 5, 0, { rightBlocked: false })).toBe('right');
  });
  it('does not change sides while the card is in use', () => {
    expect(jamCardSide('left', 5, 0, { held: true })).toBe('left');
    expect(jamCardSide('right', 0, 5, { held: true })).toBe('right');
    expect(jamCardSide('left', 5, 0, { held: false })).toBe('right');
  });
  it('leaves the right at once when a panel opens, even while the card is in use', () => {
    expect(jamCardSide('right', 0, 0, { rightBlocked: true, held: true })).toBe('left');
  });
});

describe('createMeasureGate', () => {
  it('measures the first time, then only when the key changes or it is invalidated', () => {
    const g = createMeasureGate();
    expect(g.shouldMeasure('a')).toBe(true);
    expect(g.shouldMeasure('a')).toBe(false);
    expect(g.shouldMeasure('a')).toBe(false);
    expect(g.shouldMeasure('b')).toBe(true);
    expect(g.shouldMeasure('b')).toBe(false);
    g.invalidate();
    expect(g.shouldMeasure('b')).toBe(true);
    expect(g.shouldMeasure('b')).toBe(false);
  });

  it('measures again when the key goes back to an earlier value', () => {
    const g = createMeasureGate();
    g.shouldMeasure('a');
    g.shouldMeasure('b');
    expect(g.shouldMeasure('a')).toBe(true);
  });

  it('keeps an invalidation until the next check', () => {
    const g = createMeasureGate();
    g.shouldMeasure('a');
    g.invalidate();
    g.invalidate();
    expect(g.shouldMeasure('a')).toBe(true);
    expect(g.shouldMeasure('a')).toBe(false);
  });
});

describe('cameraKey (when the map camera is part of the layout key)', () => {
  const cam = { x: 10.2, y: 20.4 };
  it('is empty when the music card is hidden, so walking does not re-measure', () => {
    expect(cameraKey('2d', true, cam, 32)).toBe('');
  });
  it('is empty in first person', () => {
    expect(cameraKey('3d', false, cam, 32)).toBe('');
  });
  it('is empty when there is no camera', () => {
    expect(cameraKey('2d', false, null, 32)).toBe('');
  });
  it('changes with the camera and zoom when the card is shown in top-down', () => {
    const a = cameraKey('2d', false, cam, 32);
    expect(a).not.toBe('');
    expect(cameraKey('2d', false, { x: 12, y: 20.4 }, 32)).not.toBe(a);
    expect(cameraKey('2d', false, cam, 48)).not.toBe(a);
  });
});

describe('minimapOrigin (the first-person map hangs under the top bar)', () => {
  const bar = (bottom: number) => ({ x: 600, y: 16, w: 380, h: bottom - 16 });
  const mw = 160;

  it('starts its frame HUD_GAP under a one-row bar and keeps the right edge 16 px from the page edge', () => {
    const o = minimapOrigin(1280, mw, bar(62));
    expect(o.y - MAP_FRAME).toBe(62 + HUD_GAP);
    expect(o.x + mw).toBe(1280 - 16);
  });

  it('follows a two-row bar', () => {
    const o = minimapOrigin(1024, mw, bar(112));
    expect(o.y - MAP_FRAME).toBe(112 + HUD_GAP);
    expect(o.x + mw).toBe(1024 - 16);
  });

  it('sits at the old place when no bar is shown (height 0) or none was measured', () => {
    expect(minimapOrigin(1280, mw, { x: 0, y: 0, w: 0, h: 0 }).y).toBe(MAP_MARGIN);
    expect(minimapOrigin(1280, mw, null).y).toBe(MAP_MARGIN);
  });

  it('never depends on the height of the map', () => {
    // The signature takes only the width; the same bar gives the same top for any map height.
    expect(minimapOrigin(1920, mw, bar(62)).y).toBe(minimapOrigin(1920, mw, bar(62)).y);
    expect(minimapOrigin(1920, mw, bar(62)).y).toBe(62 + HUD_GAP + MAP_FRAME);
  });
});
