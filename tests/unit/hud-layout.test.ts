import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BAR_SPLIT_BELOW, cameraKey, createMeasureGate, DESK_CUE_LINE_H, NOTICE_MIN_H, SIDE_SLOT_MIN_H, STATUS_BTN_MAX_W, STATUS_CAP_BELOW, CENTRE_MIN, LOCK_HINT_CENTRE_H, LOCK_HINT_LINE_H, LOCK_HINT_RESERVE_H, barLayout, barMaxWidth, barRows, bottomReserveOf, canvasBoxes, centreWithin, centreZone, hudReserves, jamCardSide, jamMaxH, JAM_PEOPLE_MIN_H, minimapBox, noticesWidth, pieceLeft, pieceShift, pillNaturalWidth, placeMapLabel, topBand,
  type BarLayoutInput, type CentreZoneInput, type HudReservesInput, type TopBandInput,
} from '../../src/hudLayout';

describe('centreWithin (a piece against its neighbours)', () => {
  // Measured boxes from the bug sweep: the actions pill starts at x=488 at 1000 px, 568 at 1200 px, 696 at 1400 px for an admin.
  const cases = [
    { page: 1000, pillLeft: 488, width: 114 },
    { page: 1200, pillLeft: 568, width: 114 },
    { page: 1400, pillLeft: 696, width: 114 },
  ];
  for (const c of cases) {
    it(`keeps "Open Office" clear of the pill at ${c.page} px`, () => {
      const left = centreWithin(c.width, c.page, 212, c.pillLeft - 8);
      expect(left + c.width).toBeLessThanOrEqual(c.pillLeft - 8);
      expect(left).toBeGreaterThanOrEqual(212);
    });
  }
  it('stays centered when the middle is free', () => {
    expect(centreWithin(114, 1400, 212, 768 - 8)).toBe((1400 - 114) / 2);
  });
  it('keeps the people list clear when there is no room at all', () => {
    expect(centreWithin(300, 1000, 212, 400)).toBe(212);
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

// ---- Step 2a: the right column, the bottom band and the narrow top bar ----------------------------------------
// Measured 2026-12-13 on the step-1 try port (fixtures-2a1.json), CSS pixels.
const MEASURED_ON = '2026-12-13';
const BTN = { mic: 38, cam: 38, desk: 60, character: 90, status: 144, pets: 76, arena: 65, admin: 68 };
const SEP_SPACE = 5; // the separator: 1 px wide + 2 px margin on each side (camBtn ends 466, separator starts 472, ends 473, Desk starts 479)
const PILL = { gap: 4, padding: 12 /* 5 + 5 padding, 1 + 1 border */ };
const PILL_W = { admin: 628, plain: 556 }; // measured: the one actions pill from 1150 px
const TOGGLE_W = 110;
const BAR_ROW_H = 44.9;
// The people list's widest at 1024: 261 was measured, the style sheet keeps it at 240 (review N8) and below 1150 px at 260 at the most.
const PEOPLE_W = { admin: 261, plain2d: 206, plain3d: 224, max: 240, narrowMax: 260 };
const CHAT_H = { plain: 123, admin: 143.3, tall: 260 };
const HELP_H = 80.5, BUILD_H = 36.9;
const BOTTOM_RIGHT_H = BUILD_H + 8 + HELP_H;
// Estimates for tests only: the music card and one notice.
const CARD_H = 130, NOTICE_H = 56;
const MAP = { w: 40, h: 30 }; // a 160 x 120 minimap
const stack = (n: number) => (n ? n * NOTICE_H + (n - 1) * 6 : 0);

type Role = 'admin' | 'plain';
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
/** The Status button's width for a label: its natural width, never past STATUS_BTN_MAX_W (the style sheet's max-width). */
const statusW = (natural: number) => Math.min(natural, STATUS_BTN_MAX_W);
/** Mic + camera in their own pill (below 1150 px): two buttons, one gap, the padding. */
const ME_W = BTN.mic + BTN.cam + PILL.gap + PILL.padding;
/** Desk ... Admin in their own pill (below 1150 px). */
const placesW = (role: Role, status: number) => {
  const parts = [BTN.desk, BTN.character, statusW(status), BTN.pets, BTN.arena, ...(role === 'admin' ? [BTN.admin] : [])];
  return sum(parts) + (parts.length - 1) * PILL.gap + PILL.padding;
};
/** The one actions pill (from 1150 px): everything, the separator between the groups; the Status label shows in full (it is wide enough there). */
const modesW = (role: Role, status = BTN.status) => {
  const parts = [BTN.mic, BTN.cam, SEP_SPACE, BTN.desk, BTN.character, status, BTN.pets, BTN.arena, ...(role === 'admin' ? [BTN.admin] : [])];
  return sum(parts) + (parts.length - 1) * PILL.gap + PILL.padding;
};

/** What the page measures at `viewW`: the one pill from the split width up, the two groups below it (the other reads 0: display: contents). */
const barInput = (viewW: number, role: Role, peopleW: number, status = BTN.status, over: Partial<BarLayoutInput> = {}): BarLayoutInput => {
  const split = viewW < BAR_SPLIT_BELOW;
  return {
    barMaxW: barMaxWidth(viewW, peopleW), rowH: BAR_ROW_H, toggleW: TOGGLE_W,
    modesW: split ? 0 : modesW(role, status), meW: split ? ME_W : 0, placesW: split ? placesW(role, status) : 0,
    ...over,
  };
};

describe(`fixtures (measured ${MEASURED_ON}) agree with the pill width formula`, () => {
  it('rebuilds the measured 628 (admin) and 556 (plain) from the button widths', () => {
    expect(modesW('admin')).toBe(PILL_W.admin);
    expect(modesW('plain')).toBe(PILL_W.plain);
  });
});

describe('minimapBox (the first-person minimap, as drawMinimap paints it)', () => {
  it('is the 4x map plus a 3 px frame, 16 px from the right and top edges', () => {
    // drawMinimap: x = w - mw - 16, y = 16, frame = fillRect(x - 3, y - 3, mw + 6, mh + 6)
    expect(minimapBox(1280, 40, 30)).toEqual({ x: 1280 - 160 - 16 - 3, y: 13, w: 166, h: 126 });
    expect(minimapBox(1024, 52, 36)).toEqual({ x: 1024 - 208 - 16 - 3, y: 13, w: 214, h: 150 });
  });
});

describe('canvasBoxes (what ?uicheck publishes)', () => {
  it('is the minimap in first person, whatever the room label last was', () => {
    expect(canvasBoxes('3d', 1280, 40, 30, { x: 5, y: 5, w: 50, h: 20 })).toEqual([{ id: 'minimap', ...minimapBox(1280, 40, 30) }]);
  });
  it('is the room label in top-down, and nothing when no label is drawn', () => {
    const label = { x: 600, y: 80, w: 160, h: 26 };
    expect(canvasBoxes('2d', 1280, 40, 30, label)).toEqual([{ id: 'mapLabel', ...label }]);
    expect(canvasBoxes('2d', 1280, 40, 30, null)).toEqual([]);
  });
});

describe('barRows (the top-right bar wraps like a flex row)', () => {
  it('keeps everything on one row when it fits, counting the gaps', () => {
    expect(barRows([628, 110], 746, 8)).toEqual([[0, 1]]);
    expect(barRows([628, 110], 745, 8)).toEqual([[0], [1]]);
  });
  it('puts an item that is wider than the room on its own row instead of dropping it', () => {
    expect(barRows([700, 110], 515, 8)).toEqual([[0], [1]]);
  });
  it('handles no items and a zero or negative width', () => {
    expect(barRows([], 500, 8)).toEqual([]);
    expect(barRows([50, 50], -5, 8)).toEqual([[0], [1]]);
  });
});

describe('barLayout (the top bar: two rows by meaning below 1150 px, the one pill from it)', () => {
  const LONG_STATUS = 190; // "In a meeting · 60m": the natural width of the label, which the style sheet cuts at STATUS_BTN_MAX_W
  it('1024 admin, a 260 px people list (three long names) and "In a meeting · 60m": two rows, each within its room', () => {
    const input = barInput(1024, 'admin', PEOPLE_W.narrowMax, LONG_STATUS);
    const r = barLayout(input);
    expect(input.barMaxW).toBe(516);
    expect(r.split).toBe(true);
    expect(r.rows).toBe(2);
    expect(r.fits).toBe(true);
    // row 1: Desk, Character, Status (cut at 120), Pets, Arena, Admin; row 2: mic + camera + the 2D/3D switch
    expect(input.meW + 8 + input.toggleW).toBeLessThanOrEqual(input.barMaxW);
    expect(input.placesW).toBe(60 + 90 + 120 + 76 + 65 + 68 + 5 * 4 + 12);
    expect(input.placesW).toBeLessThanOrEqual(input.barMaxW);
    expect(r.height).toBe(2 * BAR_ROW_H + 8);
  });
  it('without the Status cap the same admin row would not fit (the cap is what makes it)', () => {
    const uncapped = barInput(1024, 'admin', PEOPLE_W.narrowMax, LONG_STATUS, { placesW: placesW('admin', 120) - 120 + LONG_STATUS });
    expect(barLayout(uncapped).fits).toBe(false);
  });
  it('is two rows for a plain user too, and the plain "Status" label (84 px) needs less than the admin row', () => {
    for (const people of [PEOPLE_W.plain2d, PEOPLE_W.plain3d, PEOPLE_W.max, PEOPLE_W.narrowMax]) {
      const r = barLayout(barInput(1024, 'plain', people, 84));
      expect([r.split, r.rows, r.fits]).toEqual([true, 2, true]);
    }
    expect(placesW('plain', 84)).toBeLessThan(placesW('admin', 84));
    expect(placesW('admin', 84)).toBe(475);
  });
  it('splits at exactly BAR_SPLIT_BELOW: 1149 is two rows, 1150 is the one pill', () => {
    expect(BAR_SPLIT_BELOW).toBe(1150);
    const narrow = barLayout(barInput(1149, 'admin', PEOPLE_W.admin));
    expect([narrow.split, narrow.rows]).toEqual([true, 2]);
    const wide = barInput(1150, 'admin', PEOPLE_W.admin);
    expect(wide.modesW).toBe(PILL_W.admin);
    const r = barLayout(wide); // room 1150 - 248 - 261 = 641: the pill (628) fits, the switch does not fit beside it
    expect([r.split, r.rows]).toEqual([false, 2]);
    expect(barLayout(barInput(1150, 'plain', PEOPLE_W.plain2d))).toMatchObject({ split: false, rows: 1, fits: true }); // room 696 >= 556 + 8 + 110
  });
  it('decides split from the measured groups, not from the width (browser zoom, review N3)', () => {
    // 1149 wide, but the media query has not split the bar: only the one pill is a box
    const r = barLayout({ barMaxW: 700, rowH: BAR_ROW_H, modesW: 556, meW: 0, placesW: 0, toggleW: TOGGLE_W });
    expect(r.split).toBe(false);
    // 1160 wide, but the query has split it: the two groups are boxes
    expect(barLayout({ barMaxW: 700, rowH: BAR_ROW_H, modesW: 0, meW: ME_W, placesW: 475, toggleW: TOGGLE_W }).split).toBe(true);
    expect(barLayout({ barMaxW: 700, rowH: BAR_ROW_H, modesW: 0, meW: 0, placesW: 475, toggleW: TOGGLE_W }).split).toBe(true);
  });
  it('is one row at 1280 and 1440, for either kind of user', () => {
    for (const viewW of [1280, 1440]) {
      for (const role of ['admin', 'plain'] as const) {
        const r = barLayout(barInput(viewW, role, PEOPLE_W.admin));
        expect(r).toMatchObject({ split: false, rows: 1, fits: true, height: BAR_ROW_H });
      }
    }
  });
  it('reports the real result for an admin with a wide list just above the split: the wrap the page already had', () => {
    const r = barLayout(barInput(1160, 'admin', PEOPLE_W.admin)); // room 651: pill 628, switch on the second row
    expect([r.rows, r.fits]).toEqual([2, true]);
  });
  it('counts a third row when even the top row does not fit (a very small window), and never loses a button', () => {
    const r = barLayout(barInput(500, 'admin', PEOPLE_W.admin));
    expect(r.rows).toBe(3);
    expect(r.fits).toBe(false);
    expect(r.height).toBe(3 * BAR_ROW_H + 2 * 8);
  });
  it('never returns a negative height, and does not crash with no room or no measurements', () => {
    for (const barMaxW of [0, -40, 5]) {
      for (const viewW of [1024, 1400]) {
        const r = barLayout(barInput(viewW, 'admin', 261, BTN.status, { barMaxW }));
        expect(r.height).toBeGreaterThanOrEqual(0);
        expect(r.rows).toBeGreaterThan(0);
        expect(r.fits).toBe(false);
      }
    }
    expect(barLayout({ barMaxW: 500, rowH: 0, modesW: 0, meW: 0, placesW: 0, toggleW: 0 }).height).toBe(0);
    expect(barLayout({ barMaxW: 500, rowH: 0, modesW: 0, meW: 40, placesW: 40, toggleW: 0 }).height).toBe(8);
    expect(barMaxWidth(300, 261)).toBe(0);
  });
  it('the Status cap and the split width are the numbers the style sheet uses', () => {
    const css = fs.readFileSync(path.join(__dirname, '../../src/style.css'), 'utf8');
    // The cap sits in one media block (only where the bar is tight), not in the plain #statusBtn rule.
    expect(css).toMatch(new RegExp(`@media \\(max-width: ${STATUS_CAP_BELOW - 1}px\\)\\s*\\{\\s*#statusBtn\\s*\\{[^}]*max-width:\\s*${STATUS_BTN_MAX_W}px`));
    expect(css).not.toMatch(new RegExp(`\\n#statusBtn\\s*\\{[^}]*max-width`));
    expect(css).toContain(`@media (max-width: ${BAR_SPLIT_BELOW - 1}px)`);
  });
});

describe('barMaxWidth', () => {
  it('is the page minus both 16 px insets, the people list, two 8 px gaps and the 200 px kept for the area pills', () => {
    expect(barMaxWidth(1024, 261)).toBe(515);
    expect(barMaxWidth(1280, 206)).toBe(826);
  });
});

// ---- hudReserves ----------------------------------------------------------------------------------------------------

type Card = 'left' | 'right' | null;
const peopleFor = (role: Role, view: '2d' | '3d') => (role === 'admin' ? PEOPLE_W.admin : view === '3d' ? PEOPLE_W.plain3d : PEOPLE_W.plain2d);

// A side panel and the music card on the right exclude each other in the app (the card moves left while a panel is open); the pure rule
// handles every mix, so `sideOpen` can be given.
function scenario(viewW: number, viewH: number, role: Role, view: '2d' | '3d', card: Card, notices: number, chatH?: number, peopleW?: number, sideOpen = card !== 'right') {
  const people = peopleW ?? peopleFor(role, view);
  const barIn = barInput(viewW, role, people);
  const bar = barLayout(barIn);
  const input: HudReservesInput = {
    viewW, viewH, view, mapW: MAP.w, mapH: MAP.h,
    peopleW: people, modesW: barIn.modesW, meW: barIn.meW, placesW: barIn.placesW, viewToggleW: TOGGLE_W, barRowH: BAR_ROW_H,
    chatH: chatH ?? (role === 'admin' ? CHAT_H.admin : CHAT_H.plain),
    card: card ? { side: card, h: CARD_H } : null,
    bottomRightH: BOTTOM_RIGHT_H, bottomCentreH: 0,
    noticesH: stack(notices), sideOpen,
  };
  return { input, out: hudReserves(input), bar };
}

const SIZES = [[1024, 768], [1280, 720], [1440, 900]] as const;
const ROLES: Role[] = ['admin', 'plain'];
const VIEWS = ['2d', '3d'] as const;
const CARDS: Card[] = ['left', 'right', null];

describe('hudReserves: the matrix', () => {
  for (const [w, h] of SIZES) for (const role of ROLES) for (const view of VIEWS) for (const card of CARDS) for (const n of [0, 3]) for (const tall of [false, true]) {
    const name = `${w}x${h} ${role} ${view} card ${card ?? 'none'} ${n} notices${tall ? ' tall chat' : ''}`;
    it(name, () => {
      const { input, out } = scenario(w, h, role, view, card, n, tall ? CHAT_H.tall : undefined);
      for (const [key, v] of Object.entries(out)) {
        expect(Number.isFinite(v), key).toBe(true);
        expect(v, key).toBeGreaterThanOrEqual(0);
      }
      // the bar: never a third row; two rows at 1024 (pill, then the 2D/3D switch), one at 1280 and 1440
      expect(out.barRows).toBeLessThanOrEqual(2);
      if (w === 1024) expect(out.barRows).toBe(2);
      else expect(out.barRows).toBe(1);
      // the bottom-left reserve covers the chat (and the card when it is on the left), plus the 16 px edge and an 8 px gap
      expect(out.blReserve).toBe(16 + input.chatH + (card === 'left' ? 8 + CARD_H : 0) + 8);
      // the notices sit above the bottom-right column and, when the card is on the right and one notice still fits above it, above the card
      const base = 16 + BOTTOM_RIGHT_H + 8;
      if (card === 'right' && out.noticeBottom !== base) expect(out.noticeBottom).toBe(base + 8 + CARD_H);
      else expect(out.noticeBottom).toBe(base);
      // the right-side reserve grows by the notices that fit, plus the 8 px gap above them
      const used = out.noticesH;
      expect(out.brReserve).toBeCloseTo(out.noticeBottom + (used > 0 ? used + 8 : 0), 6);
      if (n === 0) expect(out.brReserve).toBe(out.noticeBottom);
      expect(used).toBeLessThanOrEqual(stack(n) + 1e-9);
      // the bottom band reserve covers the tallest cell
      // (step 2b: neither the music card nor the notices are in it)
      expect(out.bottomReserve).toBe(16 + Math.max(input.chatH, input.bottomCentreH, input.bottomRightH) + 8);
      // the minimap room: 0 in 2D, the frame's height below the top inset in 3D
      expect(out.minimapRoomH).toBe(view === '3d' ? MAP.h * 4 + 3 : 0);
      // the side slot: starts under the bar and ends at the reserve; with a panel open it keeps 200 px, unless that would leave the notices
      // less than NOTICE_MIN_H (the notice wins, the panel scrolls in what is left)
      expect(out.slotTop).toBeCloseTo(16 + (view === '3d' ? out.minimapRoomH + 8 : 0) + out.barRows * BAR_ROW_H + (out.barRows - 1) * 8 + 8, 6);
      const slotWithoutNotices = h - out.noticeBottom - out.slotTop;
      if (input.sideOpen) expect(out.slotH).toBeGreaterThanOrEqual(Math.min(SIDE_SLOT_MIN_H, slotWithoutNotices - NOTICE_MIN_H - 8) - 1e-6);
      // a notice is never cut: the box is at least NOTICE_MIN_H, or the whole stack when that is shorter
      expect(out.noticesMaxH).toBeGreaterThanOrEqual(Math.min(input.noticesH, NOTICE_MIN_H));
    });
  }

  it('grows --hud-br-reserve by exactly the notices stack plus one 8 px gap when three notices fit', () => {
    const none = scenario(1440, 900, 'admin', '3d', null, 0).out;
    const three = scenario(1440, 900, 'admin', '3d', null, 3).out;
    expect(three.noticesH).toBe(stack(3));
    expect(three.brReserve - none.brReserve).toBeCloseTo(stack(3) + 8, 6);
    expect(three.noticeBottom).toBe(none.noticeBottom);
  });
  it('lets a tall chat push the bottom-left reserve up and nothing else', () => {
    const a = scenario(1280, 720, 'plain', '2d', null, 0).out;
    const b = scenario(1280, 720, 'plain', '2d', null, 0, CHAT_H.tall).out;
    expect(b.blReserve - a.blReserve).toBe(CHAT_H.tall - CHAT_H.plain);
    expect(b.brReserve).toBe(a.brReserve);
  });
  it('counts the bottom-centre cell in the bottom reserve when it is the tallest', () => {
    const { input } = scenario(1280, 720, 'plain', '2d', null, 0);
    expect(hudReserves({ ...input, bottomCentreH: 400 }).bottomReserve).toBe(16 + 400 + 8);
  });
  it('gives the bar its room from the people list: --hud-bar-max-w', () => {
    expect(scenario(1024, 768, 'admin', '3d', null, 0).out.barMaxW).toBe(515);
    expect(scenario(1280, 720, 'plain', '2d', null, 0).out.barMaxW).toBe(826);
  });
  it('is the same with the people list at its 240 px maximum (N8): never a third row, still two at 1024', () => {
    for (const role of ROLES) for (const view of VIEWS) {
      const { out, bar } = scenario(1024, 768, role, view, null, 0, undefined, PEOPLE_W.max);
      expect(out.barMaxW).toBe(536);
      expect(bar.fits).toBe(true);
      expect(out.barRows).toBe(2);
    }
  });
});

describe('hudReserves: notices never squeeze the side panel away (review E9)', () => {
  for (const [w, h, role, view, card] of [
    [1024, 768, 'admin', '3d', null], [1024, 768, 'admin', '3d', 'left'],
    [1280, 720, 'admin', '3d', null], [1280, 720, 'admin', '3d', 'left'], [1280, 720, 'plain', '3d', 'left'],
  ] as const) {
    it(`five notices at ${w}x${h} ${role} ${view}, card ${card ?? 'none'}: the slot keeps 200 px`, () => {
      const { out } = scenario(w, h, role, view, card, 5);
      expect(stack(5)).toBeGreaterThan(out.noticesMaxH); // five do not all fit: the box scrolls
      expect(out.noticesH).toBeCloseTo(out.noticesMaxH, 6);
      expect(out.slotH).toBeGreaterThanOrEqual(SIDE_SLOT_MIN_H - 1e-6);
      expect(h - out.noticeBottom - out.noticesH).toBeGreaterThanOrEqual(out.slotTop + SIDE_SLOT_MIN_H - 1e-6); // the box never passes the bar
    });
  }
  it('at 1024x768 in first person with the admin bar, the slot starts near 252 and five notices get about 158 px', () => {
    const { out } = scenario(1024, 768, 'admin', '3d', null, 5);
    expect(out.slotTop).toBeCloseTo(252.8, 1);
    expect(out.noticesMaxH).toBeCloseTo(157.8, 1);
  });
  it('keeps the box at NOTICE_MIN_H, not zero, when even the bare slot is under 200 px (the notice wins, the panel scrolls)', () => {
    const { out } = scenario(1024, 400, 'admin', '3d', 'left', 5);
    expect(out.noticesMaxH).toBe(NOTICE_MIN_H);
    expect(out.noticesH).toBe(NOTICE_MIN_H);
    expect(out.slotH).toBeGreaterThanOrEqual(0);
  });
});

describe('hudReserves: a knock, a ring or a wave always shows in full (review F1)', () => {
  // The five rows of the review, with its numbers: chat 62, corner column 125, one 80 px notice, no side panel open (so the card is on
  // the right). Before the fix the box was 42, 0, 37, 0, 0 and 0 px tall.
  const row = (viewW: number, viewH: number, view: '2d' | '3d', cardH: number | null, people = 224): HudReservesInput => ({
    viewW, viewH, view, mapW: MAP.w, mapH: MAP.h, peopleW: people, modesW: viewW < BAR_SPLIT_BELOW ? 0 : PILL_W.plain, meW: viewW < BAR_SPLIT_BELOW ? ME_W : 0, placesW: viewW < BAR_SPLIT_BELOW ? placesW('plain', BTN.status) : 0, viewToggleW: TOGGLE_W, barRowH: BAR_ROW_H,
    chatH: 62, card: cardH === null ? null : { side: 'right', h: cardH }, bottomRightH: 125, bottomCentreH: 0, noticesH: 80, sideOpen: false,
  });
  const rows: [string, HudReservesInput][] = [
    ['1280x720, 2D, card 244 on the right', row(1280, 720, '2d', 244)],
    ['1280x720, 2D, card 432 on the right (queue)', row(1280, 720, '2d', 432)],
    ['1024x768, 2D, card 244 on the right', row(1024, 768, '2d', 244, 261)],
    ['1024x768, 2D, card 460 on the right', row(1024, 768, '2d', 460, 261)],
    ['1440x900, 2D, card 60vh (540) on the right', row(1440, 900, '2d', 540)],
    ['1920x1080, 2D, card 60vh (648) on the right', row(1920, 1080, '2d', 648)],
    ['1024x600, first person, no card', row(1024, 600, '3d', null, 261)],
  ];
  for (const [name, input] of rows) {
    it(`${name}: the whole 80 px notice fits`, () => {
      const out = hudReserves(input);
      expect(out.noticesMaxH).toBeGreaterThanOrEqual(80);
      expect(out.noticesH).toBe(80);
    });
  }
  it('a card that leaves room for a notice is still stacked under it (1440x900, 2D)', () => {
    const out = hudReserves(row(1440, 900, '2d', 244));
    expect(out.noticeBottom).toBe(16 + 125 + 8 + 8 + 244);
    expect(out.noticesMaxH).toBeGreaterThanOrEqual(NOTICE_MIN_H);
  });
  it('a card that leaves less than NOTICE_MIN_H is not counted: the notice draws over it, as before the side slot', () => {
    const out = hudReserves(row(1280, 720, '2d', 432));
    expect(out.noticeBottom).toBe(16 + 125 + 8);
  });
  it('keeps the 200 px for the side slot only while a panel is open', () => {
    const closed = hudReserves({ ...row(1280, 720, '2d', null), noticesH: 400 });
    const open = hudReserves({ ...row(1280, 720, '2d', null), noticesH: 400, sideOpen: true });
    expect(closed.noticesMaxH - open.noticesMaxH).toBe(SIDE_SLOT_MIN_H + 8);
    expect(open.slotH).toBeGreaterThanOrEqual(SIDE_SLOT_MIN_H - 1e-6);
  });
  it('NOTICE_MIN_H is at least one notice with its two buttons (about 80 px)', () => {
    expect(NOTICE_MIN_H).toBeGreaterThanOrEqual(80);
  });

  // The whole matrix: every window, role, view, card side, side-panel state and stack. The box is never smaller than one notice.
  for (const [w, h] of [[1024, 600], [1024, 768], [1280, 720], [1440, 900], [1920, 1080], [800, 500]] as const) {
    for (const role of ROLES) for (const view of VIEWS) for (const card of CARDS) for (const sideOpen of [true, false]) for (const n of [1, 3, 5]) {
      it(`${w}x${h} ${role} ${view} card ${card ?? 'none'} panel ${sideOpen ? 'open' : 'closed'} ${n} notices: at least min(stack, ${NOTICE_MIN_H}) px`, () => {
        const { input, out } = scenario(w, h, role, view, card, n, undefined, undefined, sideOpen);
        expect(out.noticesMaxH).toBeGreaterThanOrEqual(Math.min(input.noticesH, NOTICE_MIN_H));
        expect(out.noticesH).toBeGreaterThanOrEqual(Math.min(input.noticesH, NOTICE_MIN_H));
        expect(out.slotH).toBeGreaterThanOrEqual(0);
      });
    }
  }
});

describe('hudReserves: a fixed point after one pass (review E8)', () => {
  // The browser measures sizes that depend on what was written last time (the bar wraps at --hud-bar-max-w, the notices box is clipped
  // at its max height). Feeding the outputs back as the next measurement must give the same outputs, so the observer settles.
  for (const [w, h] of SIZES) for (const role of ROLES) for (const view of VIEWS) for (const card of CARDS) for (const n of [0, 3, 5]) {
    it(`${w}x${h} ${role} ${view} card ${card ?? 'none'} ${n} notices`, () => {
      const first = scenario(w, h, role, view, card, n);
      // next frame: the bar is re-evaluated against the written --hud-bar-max-w, the notices box is clipped to the written max height
      const second = hudReserves({ ...first.input, noticesH: Math.min(stack(n), first.out.noticesMaxH) });
      expect(second).toEqual(first.out);
      const third = hudReserves({ ...first.input, noticesH: second.noticesH });
      expect(third).toEqual(second);
    });
  }
});

const HUD_INSET_TOP = 16;
describe('jamMaxH (the music card never taller than the room above the chat)', () => {
  it('1280x720 with a 249 px chat leaves the people list its minimum (two rows)', () => {
    const h = jamMaxH(720, 249);
    // 720 - 16 (top) - 16 (bottom) - 249 (chat) - 8 (under the card) - 8 (above the chat reserve) - 90 (people) = 333
    expect(h).toBe(333);
    const r = hudReserves({
      viewW: 1280, viewH: 720, view: '2d', mapW: 40, mapH: 30, peopleW: 240, modesW: 600, meW: 0, placesW: 0, viewToggleW: 80, barRowH: 40,
      chatH: 249, card: { side: 'left', h }, bottomRightH: 0, bottomCentreH: 0, noticesH: 0, sideOpen: false,
    });
    // the left column's zone (people) is 720 - 16 - blReserve tall: exactly the minimum
    expect(720 - HUD_INSET_TOP - r.blReserve).toBe(JAM_PEOPLE_MIN_H);
    // two rows: 22 (panel) + 22.8 (heading) + 2 x 20 (rows) = 84.8 px of content must fit
    expect(JAM_PEOPLE_MIN_H).toBeGreaterThanOrEqual(2 * 20 + 22.8 + 22);
  });
  it('1024x768', () => {
    expect(jamMaxH(768, 200)).toBe(768 - 48 - 200 - JAM_PEOPLE_MIN_H);
  });
  it('is never negative', () => {
    expect(jamMaxH(300, 400)).toBe(0);
    expect(jamMaxH(0, 0)).toBe(0);
  });
});

// ---- Step 2b: bottomReserveOf (the card is out, the hint's line is a constant) --------------------------------------------

describe('bottomReserveOf and hudReserves: one bottom reserve, card excluded (review E2)', () => {
  const cells = { chatH: CHAT_H.plain, bottomCentreH: 0, bottomRightH: BOTTOM_RIGHT_H };
  it('is 16 + the tallest of chat, bottom-centre and bottom-right + 8', () => {
    expect(bottomReserveOf(cells)).toBe(16 + BOTTOM_RIGHT_H + 8);
    expect(bottomReserveOf({ ...cells, chatH: CHAT_H.tall })).toBe(16 + CHAT_H.tall + 8);
    expect(bottomReserveOf({ ...cells, bottomCentreH: 300 })).toBe(16 + 300 + 8);
  });
  it('keeps the hint\'s line (LOCK_HINT_RESERVE_H = LOCK_HINT_LINE_H + a gap) above the whole bottom band while the hint shows, counted once', () => {
    const cells = { chatH: CHAT_H.plain, bottomCentreH: 0, bottomRightH: 90 }; // a bottom-right column shorter than the 100 px centre column
    expect(LOCK_HINT_RESERVE_H).toBe(LOCK_HINT_LINE_H + 8);
    expect(bottomReserveOf({ ...cells, bottomCentreH: 200, hintShows: true })).toBe(16 + 200 + 8 + LOCK_HINT_RESERVE_H);
    // with the centre column empty the line is still on top of chat or help, not swallowed by the max
    expect(bottomReserveOf({ ...cells, bottomCentreH: 0, hintShows: true })).toBe(16 + CHAT_H.plain + 8 + LOCK_HINT_RESERVE_H);
    expect(bottomReserveOf({ ...cells, chatH: 262, bottomCentreH: 0, hintShows: true })).toBe(16 + 262 + 8 + LOCK_HINT_RESERVE_H);
    expect(bottomReserveOf({ ...cells, chatH: 262, bottomCentreH: 0, hintShows: true }) - bottomReserveOf({ ...cells, chatH: 262, bottomCentreH: 0 })).toBe(LOCK_HINT_RESERVE_H);
  });
  it('hudReserves uses the same rule and ignores the music card and the notices', () => {
    const none = scenario(1024, 768, 'admin', '3d', null, 0).out.bottomReserve;
    for (const card of ['left', 'right'] as const) for (const n of [0, 3]) {
      expect(scenario(1024, 768, 'admin', '3d', card, n).out.bottomReserve).toBe(none);
    }
    const { input } = scenario(1024, 768, 'admin', '3d', 'left', 0);
    expect(hudReserves({ ...input, hintShows: true, bottomCentreH: 200 }).bottomReserve).toBe(bottomReserveOf({ ...input, hintShows: true, bottomCentreH: 200 }));
  });
});

// ---- Step 2b: topBand ----------------------------------------------------------------------------------------------------

const PILLS = { w: 300, h: 28 };
const PEOPLE_H = { few: 120, many: 260 };
const CALL_W = 466;
type Panel = 340 | null;

/** The page as the zones script would measure it. `panel` is the open side panel's width (page right edge to its left edge). */
function bandScenario(viewW: number, viewH: number, role: Role, view: '2d' | '3d', o: { people?: number; peopleH?: number; panel?: Panel; card?: { side: 'left' | 'right'; w: number; h: number } | null; over?: Partial<TopBandInput> } = {}) {
  const people = o.people ?? peopleFor(role, view);
  const barIn = barInput(viewW, role, people);
  const rows = barLayout(barIn);
  const barW = rows.split ? barIn.placesW : rows.rows > 1 ? barIn.modesW : barIn.modesW + 8 + TOGGLE_W;
  const input: TopBandInput = {
    viewW, viewH, view, mapW: MAP.w, mapH: MAP.h, peopleW: people, peopleH: o.peopleH ?? PEOPLE_H.few,
    card: o.card ?? null, sidePanelLeft: o.panel ? viewW - 16 - o.panel : null,
    modesW: barIn.modesW, meW: barIn.meW, placesW: barIn.placesW, viewToggleW: TOGGLE_W, barRowH: BAR_ROW_H, barW,
    pillsW: PILLS.w, pillsH: PILLS.h, callW: CALL_W,
    chatH: role === 'admin' ? CHAT_H.admin : CHAT_H.plain, bottomRightH: BOTTOM_RIGHT_H, bottomCentreH: 0, hintShows: false,
    ...o.over,
  };
  return { input, out: topBand(input) };
}

describe('topBand: where row 2 starts (under the whole bar)', () => {
  const near = (v: number, want: number) => expect(v).toBeCloseTo(want, 1);
  // Pills of no height: only the bar decides (in 2D the cue line still counts, 16 + 8 + 31 + 8 = 63, under every bar here).
  const bar = { over: { pillsH: 0 } };
  it('2D, one bar row (1280): 16 + 44.9 + 8 = 68.9, about 69 (it was 64: the call now clears the bar)', () => {
    near(bandScenario(1280, 720, 'plain', '2d', bar).out.row2Top, 68.9);
    near(bandScenario(1440, 900, 'admin', '2d', bar).out.row2Top, 68.9);
  });
  it('2D, the split bar at 1024: two rows, about 122', () => {
    near(bandScenario(1024, 768, 'admin', '2d', bar).out.row2Top, 16 + 2 * BAR_ROW_H + 8 + 8);
    near(bandScenario(1024, 768, 'plain', '2d', bar).out.row2Top, 121.8);
  });
  it('3D under the minimap room: about 200 at 1280 and 253 at 1024 (the 160x120 map; the old 196/246 were for another row height)', () => {
    near(bandScenario(1280, 720, 'plain', '3d').out.row2Top, 16 + 123 + 8 + BAR_ROW_H + 8);
    near(bandScenario(1024, 768, 'admin', '3d').out.row2Top, 252.8);
  });
  it('1200 wide with a 240 px people list: the 2D/3D switch wraps to a second row, so row 2 starts lower', () => {
    const one = bandScenario(1200, 800, 'admin', '2d', { people: 120, ...bar }).out.row2Top;
    const two = bandScenario(1200, 800, 'admin', '2d', { people: 240, ...bar }).out.row2Top;
    near(one, 68.9);
    near(two, 16 + 2 * BAR_ROW_H + 8 + 8);
  });
  it('is the same rule hudReserves uses for where the side slot starts', () => {
    for (const [w, h] of SIZES) for (const view of VIEWS) {
      expect(bandScenario(w, h, 'admin', view, bar).out.row2Top).toBeCloseTo(scenario(w, h, 'admin', view, null, 0).out.slotTop, 6);
    }
  });
  it('goes below the pills when they are taller than the bar (top-down: and below the cue line, counted whether it shows or not)', () => {
    expect(bandScenario(1280, 720, 'plain', '2d', { over: { pillsH: 120 } }).out.row2Top).toBe(16 + 120 + 8 + DESK_CUE_LINE_H + 8);
    expect(bandScenario(1280, 720, 'plain', '3d', { over: { pillsH: 300 } }).out.row2Top).toBe(16 + 300 + 8);
  });
  it('N2: top-down, row 2 is the same with and without the desk cue (the call panel does not move when it appears)', () => {
    const cue = { h: DESK_CUE_LINE_H, gap: 8 };
    for (const [w, h] of [[1024, 768], [1280, 720]] as const) for (const role of ['plain', 'admin'] as const) {
      const without = bandScenario(w, h, role, '2d').out;
      const withCue = bandScenario(w, h, role, '2d', { over: { pillsH: PILLS.h + cue.gap + cue.h, cueH: cue.h } }).out;
      expect(withCue.row2Top, `${w}x${h} ${role}`).toBe(without.row2Top);
      expect(withCue.callMaxH).toBe(without.callMaxH);
      expect(withCue.callLeft).toBe(without.callLeft);
    }
    // the cue line is counted: row 2 is never nearer the top than the pills, a gap and the cue line
    expect(bandScenario(1280, 720, 'plain', '2d').out.row2Top).toBeGreaterThanOrEqual(16 + PILLS.h + 8 + DESK_CUE_LINE_H + 8);
  });
  it('N2: first person is unchanged (the cue is not counted; a cue that shows is part of the pills as measured)', () => {
    for (const [w, h] of [[1024, 768], [1280, 720]] as const) {
      const without = bandScenario(w, h, 'plain', '3d').out;
      expect(without.row2Top).toBeCloseTo(bandScenario(w, h, 'plain', '3d', { over: { pillsH: 0 } }).out.row2Top, 6);
    }
  });
});

describe('topBand: the call panel\'s room', () => {
  it('at 1024x768 with a 340 px panel open and the admin bar the call is at least 300 wide', () => {
    for (const view of VIEWS) for (const people of [PEOPLE_W.admin, PEOPLE_W.max, PEOPLE_W.narrowMax]) {
      const r = bandScenario(1024, 768, 'admin', view, { people, peopleH: PEOPLE_H.many, panel: 340 }).out;
      expect(r.callMaxW).toBeGreaterThanOrEqual(300);
      expect(r.callBoundRight).toBeLessThanOrEqual(1024 - 16 - 340 - 8);
      expect(r.callBoundLeft).toBeGreaterThanOrEqual(16 + people + 8 - 0.0001);
    }
  });
  it('the share stage is min(960, call max - 20): 960 at 1440x900 with no panel, narrower beside a panel', () => {
    const wide = bandScenario(1440, 900, 'admin', '2d').out;
    expect(wide.shareStageW).toBe(960);
    const narrow = bandScenario(1024, 768, 'admin', '2d', { panel: 340, people: PEOPLE_W.max, peopleH: PEOPLE_H.many }).out;
    expect(narrow.shareStageW).toBe(narrow.callMaxW - 20);
    expect(narrow.shareStageW).toBeLessThan(960);
  });
  it('is centred on the page when it fits, and moves off the people list when the middle is taken', () => {
    expect(bandScenario(1440, 900, 'admin', '2d').out.callLeft).toBe((1440 - CALL_W) / 2);
    const b = bandScenario(1024, 768, 'admin', '2d', { panel: 340, people: PEOPLE_W.max, peopleH: PEOPLE_H.many, over: { callW: 500 } }).out;
    expect(b.callLeft).toBeGreaterThanOrEqual(b.callBoundLeft);
    expect(b.callLeft + Math.min(500, b.callMaxW)).toBeLessThanOrEqual(b.callBoundRight);
  });
  it('call max height = view height - row 2 - bottom reserve - 8', () => {
    const { out } = bandScenario(1280, 720, 'plain', '2d');
    expect(out.callMaxH).toBeCloseTo(720 - out.row2Top - out.bottomReserve - 8, 6);
  });
  it('music card on the left (300x460 at 1024x768): the call starts right of it and keeps at least 300 px of height', () => {
    for (const view of VIEWS) {
      const r = bandScenario(1024, 768, 'plain', view, { card: { side: 'left', w: 300, h: 460 } }).out;
      expect(r.callBoundLeft).toBeGreaterThanOrEqual(16 + 300 + 8);
      expect(r.callLeft).toBeGreaterThanOrEqual(16 + 300 + 8);
      expect(r.callMaxH).toBeGreaterThanOrEqual(300);
    }
  });
  it('music card on the right: the call ends left of it', () => {
    const r = bandScenario(1280, 720, 'plain', '2d', { card: { side: 'right', w: 300, h: 300 }, over: { callW: 900 } }).out;
    expect(r.callBoundRight).toBeLessThanOrEqual(1280 - 16 - 300 - 8);
    expect(r.callLeft + Math.min(900, r.callMaxW)).toBeLessThanOrEqual(1280 - 16 - 300 - 8 + 1e-6);
  });
  it('the card counts whenever it shows, whatever its height (so the bounds never follow the call)', () => {
    const tall = bandScenario(1024, 768, 'plain', '2d', { card: { side: 'left', w: 300, h: 460 } }).out;
    const short = bandScenario(1024, 768, 'plain', '2d', { card: { side: 'left', w: 300, h: 40 } }).out;
    expect(short.callBoundLeft).toBe(tall.callBoundLeft);
  });
  it('the people list narrows the call only where its box reaches row 2 (review N1: one flag flips it)', () => {
    const { out: short } = bandScenario(1024, 768, 'plain', '2d', { peopleH: 60 });
    expect(short.callBoundLeft).toBe(16 + 8); // 16 + 60 < row 2 (122): the list ends above the call
    const { out: tall } = bandScenario(1024, 768, 'plain', '2d', { peopleH: 300 });
    expect(tall.callBoundLeft).toBe(16 + PEOPLE_W.plain2d + 8);
  });
  it('the pills: at least 200 px at 1024 with an admin bar and a 261 px list, and they never overlap the people list or the bar', () => {
    for (const view of VIEWS) for (const people of [PEOPLE_W.admin, PEOPLE_W.max]) {
      const { input, out } = bandScenario(1024, 768, 'admin', view, { people, peopleH: PEOPLE_H.many });
      expect(out.pillsW).toBeGreaterThanOrEqual(200);
      expect(out.pillsLeft).toBeGreaterThanOrEqual(16 + people + 8);
      if (view === '2d') expect(out.pillsLeft + out.pillsW).toBeLessThanOrEqual(1024 - 16 - input.barW - 8 + 1e-6);
      else expect(out.pillsLeft + out.pillsW).toBeLessThanOrEqual(minimapBox(1024, MAP.w, MAP.h).x - 8 + 1e-6);
    }
  });
  it('the pills are centred on the page when the middle is free (first person: only the minimap is beside them) and move left of the bar when it is not (top-down)', () => {
    expect(bandScenario(1440, 900, 'plain', '3d').out.pillsLeft).toBe((1440 - PILLS.w) / 2);
    const { input, out } = bandScenario(1440, 900, 'plain', '2d');
    expect(out.pillsLeft + out.pillsW).toBe(1440 - 16 - input.barW - 8);
    expect(bandScenario(1440, 900, 'plain', '2d', { over: { barW: 300 } }).out.pillsLeft).toBe((1440 - PILLS.w) / 2);
  });
  it('never returns a negative or non-finite number (tiny windows, no room, no measurements)', () => {
    const cases: [number, number][] = [[300, 200], [500, 400], [640, 360], [1024, 768], [1920, 1080]];
    for (const [w, h] of cases) for (const view of VIEWS) for (const panel of [null, 340] as const) for (const card of [null, { side: 'left' as const, w: 300, h: 460 }, { side: 'right' as const, w: 300, h: 460 }]) {
      const { out } = bandScenario(w, h, 'admin', view, { panel, card, peopleH: PEOPLE_H.many });
      for (const [key, v] of Object.entries(out)) {
        expect(Number.isFinite(v), `${w}x${h} ${view} ${key}`).toBe(true);
        expect(v, `${w}x${h} ${view} ${key}`).toBeGreaterThanOrEqual(0);
      }
      expect(out.callBoundRight).toBeGreaterThanOrEqual(out.callBoundLeft);
    }
    const bare = topBand({ viewW: 0, viewH: 0, view: '2d', mapW: 0, mapH: 0, peopleW: 0, peopleH: 0, card: null, sidePanelLeft: null, modesW: 0, meW: 0, placesW: 0, viewToggleW: 0, barRowH: 0, barW: 0, pillsW: 0, pillsH: 0, callW: 0, chatH: 0, bottomRightH: 0, bottomCentreH: 0, hintShows: false });
    for (const v of Object.values(bare)) expect(v).toBeGreaterThanOrEqual(0);
  });
});

// ---- Step 2b: centreZone -----------------------------------------------------------------------------------------------

/** The centre zone fed from a topBand pass, as the zones script does (the call panel's height measured after topBand wrote its max-height). */
function centreScenario(viewW: number, viewH: number, role: Role, view: '2d' | '3d', o: Parameters<typeof bandScenario>[4] & { callH?: number; bottomCentreH?: number } = {}) {
  const b = bandScenario(viewW, viewH, role, view, { ...o, over: { bottomCentreH: o.bottomCentreH ?? 0, ...o.over } });
  const input: CentreZoneInput = {
    viewW, viewH, peopleW: b.input.peopleW, peopleH: b.input.peopleH, card: b.input.card, sidePanelLeft: b.input.sidePanelLeft,
    row2Top: b.out.row2Top, bottomReserve: b.out.bottomReserve, chatH: b.input.chatH, bottomCentreH: b.input.bottomCentreH, bottomRightH: b.input.bottomRightH, callH: o.callH ?? 0,
  };
  return { band: b, input, out: centreZone(input) };
}

describe('centreZone: where the dialogs and the hint go', () => {
  it('starts under the call panel when that leaves at least CENTRE_MIN, else over it (never above row 2)', () => {
    const under = centreScenario(1280, 900, 'plain', '2d', { callH: 200 });
    expect(under.out.over).toBe(false);
    expect(under.out.top).toBe(under.band.out.row2Top + 200 + 8);
    expect(under.out.height).toBeGreaterThanOrEqual(CENTRE_MIN);
    const over = centreScenario(1280, 720, 'plain', '2d', { callH: 400 });
    expect(over.out.over).toBe(true);
    expect(over.out.top).toBe(Math.max(over.band.out.row2Top, 720 - over.band.out.bottomReserve - CENTRE_MIN));
    expect(over.out.height).toBeGreaterThanOrEqual(CENTRE_MIN);
  });
  it('is just under row 2 with no call, and not "over" anything', () => {
    const r = centreScenario(1280, 720, 'plain', '2d', { callH: 0 });
    expect(r.out.top).toBe(r.band.out.row2Top);
    expect(r.out.over).toBe(false);
  });
  it('on a window too short for CENTRE_MIN it still returns a valid zone (no negatives, top not above row 2)', () => {
    const r = centreScenario(1024, 400, 'admin', '3d', { callH: 150 });
    expect(r.out.top).toBeGreaterThanOrEqual(r.band.out.row2Top);
    for (const v of [r.out.top, r.out.left, r.out.right, r.out.width, r.out.height, r.out.hintTop]) expect(v).toBeGreaterThanOrEqual(0);
  });
  it('the right bound clears the notices column (min(320, page - 32) wide) and the open side panel, at every size', () => {
    for (const [w, h] of [[1024, 768], [1280, 720], [1440, 900], [500, 700]] as const) for (const panel of [null, 340] as const) {
      const { out } = centreScenario(w, h, 'plain', '2d', { panel, callH: 180 });
      expect(out.right).toBeLessThanOrEqual(w - 16 - noticesWidth(w) - 8);
      if (panel) expect(out.right).toBeLessThanOrEqual(w - 16 - panel - 8);
    }
    expect(noticesWidth(1440)).toBe(320);
    expect(noticesWidth(300)).toBe(268);
  });
  it('is the same with no notice and with three: notices are not an input, so nothing in the centre moves when one arrives (review E1)', () => {
    const calm = centreScenario(1024, 768, 'plain', '2d', { callH: 180 });
    const busy = centreScenario(1024, 768, 'plain', '2d', { callH: 180 });
    expect(busy.out).toEqual(calm.out);
    // and the notices stack does not reach the page-level reserves either: bottomReserve is the same with 0 and 3 notices
    expect(scenario(1024, 768, 'plain', '2d', null, 3).out.bottomReserve).toBe(scenario(1024, 768, 'plain', '2d', null, 0).out.bottomReserve);
  });
  it('1280 and wider with no panel: the zone keeps page-centred boxes inside it (the shop 460 wide at 410..870)', () => {
    const { out } = centreScenario(1280, 900, 'plain', '2d', { callH: 0 });
    const shopLeft = centreWithin(460, 1280, out.left, out.right);
    expect(shopLeft).toBe((1280 - 460) / 2);
    expect(shopLeft + 460).toBeLessThanOrEqual(out.right);
  });
  it('a held scoreboard with a 340 px Pets panel at 1024: the board (min-width min(420px, 100%)) is inside the zone and clear of the panel', () => {
    for (const people of [PEOPLE_W.plain2d, PEOPLE_W.max]) {
      const { out } = centreScenario(1024, 768, 'plain', '2d', { people, peopleH: PEOPLE_H.many, panel: 340 });
      const boardW = Math.min(420, out.width);
      const boardLeft = centreWithin(boardW, 1024, out.left, out.right);
      expect(boardLeft).toBeGreaterThanOrEqual(out.left);
      expect(boardLeft + boardW).toBeLessThanOrEqual(1024 - 16 - 340 - 8);
      expect(boardLeft).toBeGreaterThanOrEqual(16 + people + 8);
    }
  });
  it('music card on the left or right: the zone stays clear of it', () => {
    const l = centreScenario(1024, 768, 'plain', '2d', { card: { side: 'left', w: 300, h: 460 } }).out;
    expect(l.left).toBeGreaterThanOrEqual(16 + 300 + 8);
    const r = centreScenario(1280, 720, 'plain', '2d', { card: { side: 'right', w: 300, h: 300 } }).out;
    expect(r.right).toBeLessThanOrEqual(1280 - 16 - 300 - 8);
  });
  it('the people list narrows the zone only where it reaches the zone\'s top', () => {
    const tall = centreScenario(1280, 900, 'plain', '2d', { peopleH: 700, callH: 0 }).out;
    expect(tall.left).toBe(16 + PEOPLE_W.plain2d + 8);
    const short = centreScenario(1280, 900, 'plain', '2d', { peopleH: 40, callH: 0 }).out;
    expect(short.left).toBe(16 + 8);
  });
});

describe('centreZone: the lock hint (review E10, E2)', () => {
  it('is centred in the free area when it is tall enough and a line above the bottom-centre column when it is not', () => {
    const roomy = centreScenario(1280, 900, 'plain', '2d', { callH: 150 });
    expect(roomy.out.hintIn).toBe('centre');
    expect(roomy.out.hintTop).toBeGreaterThanOrEqual(roomy.band.out.row2Top + 150 + 8);
    expect(roomy.out.hintTop + LOCK_HINT_CENTRE_H).toBeLessThanOrEqual(900 - roomy.band.out.bottomReserve);
    const tight = centreScenario(1280, 720, 'plain', '2d', { callH: 400, bottomCentreH: 60 });
    expect(tight.out.hintIn).toBe('bottom');
    // the line sits above the tallest bottom cell (here the bottom-right column) with a gap
    expect(tight.out.hintTop + LOCK_HINT_LINE_H + 8).toBe(720 - 16 - Math.max(CHAT_H.plain, 60, BOTTOM_RIGHT_H));
  });
  it('the centred form at 1280x800 with a 266 px call (share): clear of the call and inside the free area (never the dialog zone\'s over-the-call top)', () => {
    const s = centreScenario(1280, 800, 'plain', '3d', { callH: 265.8, over: { hintShows: true } });
    expect(s.out.hintIn).toBe('centre');
    expect(s.out.over).toBe(true); // the dialog zone does sit over the call here; the hint must not follow it
    expect(s.out.hintTop).toBeGreaterThanOrEqual(s.band.out.row2Top + 265.8 + 8);
    expect(s.out.hintTop + LOCK_HINT_CENTRE_H).toBeLessThanOrEqual(800 - s.band.out.bottomReserve);
    expect(s.out.hintTop).toBeGreaterThan(s.out.top);
  });
  it('1024x768, chat 262, help 80.5, empty centre column: the one line is above the chat (the tallest cell) and below the call; the reserve is the same in both forms', () => {
    const over = { chatH: 262, bottomRightH: BUILD_H + 8 + HELP_H, hintShows: true };
    const callH = 170; // what the page gives the call at this size (callMaxH)
    const s = centreScenario(1024, 768, 'plain', '3d', { callH, over });
    expect(s.band.out.callMaxH).toBeGreaterThanOrEqual(callH);
    expect(s.out.hintIn).toBe('bottom');
    expect(s.out.hintTop + LOCK_HINT_LINE_H + 8).toBe(768 - 16 - 262);
    expect(s.out.hintTop).toBeGreaterThanOrEqual(s.band.out.row2Top + callH + 8);
    const roomy = centreScenario(1024, 768, 'plain', '3d', { callH: 40, over });
    expect(roomy.out.hintIn).toBe('centre');
    expect(roomy.band.out.bottomReserve).toBe(s.band.out.bottomReserve);
    expect(s.band.out.bottomReserve).toBe(16 + 262 + 8 + LOCK_HINT_RESERVE_H);
  });
  it('flips only with the call\'s height: a taller call moves it to the bottom, and nothing else about the hint changes the reserve', () => {
    const forms = [100, 200, 300, 400, 500].map((callH) => centreScenario(1280, 800, 'plain', '2d', { callH }).out.hintIn);
    expect(forms[0]).toBe('centre');
    expect(forms[forms.length - 1]).toBe('bottom');
    expect(forms).toEqual([...forms].sort((a, b) => (a === b ? 0 : a === 'centre' ? -1 : 1))); // one flip, centre first
  });
  it('the bottom reserve is identical whether the hint is drawn in the centre or at the bottom, and before and after it moves', () => {
    const base = { hintShows: true, bottomCentreH: 50 };
    const a = bandScenario(1280, 800, 'plain', '2d', { over: base }).out.bottomReserve; // call small: hint in the centre
    const b = bandScenario(1280, 800, 'plain', '2d', { over: { ...base, callW: 900 } }).out.bottomReserve;
    expect(a).toBe(b);
    const small = centreScenario(1280, 800, 'plain', '2d', { callH: 100, over: base, bottomCentreH: 50 });
    const big = centreScenario(1280, 800, 'plain', '2d', { callH: 500, over: base, bottomCentreH: 50 });
    expect([small.out.hintIn, big.out.hintIn]).toEqual(['centre', 'bottom']);
    expect(small.band.out.bottomReserve).toBe(big.band.out.bottomReserve);
    expect(small.band.out.bottomReserve).toBe(bottomReserveOf({ chatH: CHAT_H.plain, bottomRightH: BOTTOM_RIGHT_H, bottomCentreH: 50, hintShows: true }));
  });
});

describe('topBand and centreZone: a fixed point after one pass (review E8)', () => {
  // The call panel's size follows callMaxW and its own natural size; the centre zone follows the call's height. Feeding the outputs back as the
  // next measurement must give the same outputs.
  for (const [w, h] of SIZES) for (const role of ROLES) for (const view of VIEWS) for (const panel of [null, 340] as const) for (const card of [null, { side: 'left' as const, w: 300, h: 300 }, { side: 'right' as const, w: 300, h: 300 }]) {
    it(`${w}x${h} ${role} ${view} panel ${panel ?? 'none'} card ${card?.side ?? 'none'}`, () => {
      const o = { panel, card: panel && card?.side === 'right' ? null : card, peopleH: PEOPLE_H.many, over: { hintShows: true, bottomCentreH: 60 } };
      const first = bandScenario(w, h, role, view, o);
      const nextIn: TopBandInput = { ...first.input, callW: Math.min(CALL_W, first.out.callMaxW), pillsW: Math.min(PILLS.w, first.out.pillsW || PILLS.w) };
      const second = topBand(nextIn);
      expect(second).toEqual(first.out);
      expect(topBand({ ...nextIn, callW: Math.min(CALL_W, second.callMaxW) })).toEqual(second);
      const callH = Math.min(260, second.callMaxH);
      const c1 = centreZone({ viewW: w, viewH: h, peopleW: first.input.peopleW, peopleH: first.input.peopleH, card: first.input.card, sidePanelLeft: first.input.sidePanelLeft, row2Top: second.row2Top, bottomReserve: second.bottomReserve, chatH: first.input.chatH, bottomCentreH: 60, bottomRightH: first.input.bottomRightH, callH });
      const c2 = centreZone({ viewW: w, viewH: h, peopleW: first.input.peopleW, peopleH: first.input.peopleH, card: first.input.card, sidePanelLeft: first.input.sidePanelLeft, row2Top: second.row2Top, bottomReserve: topBand(nextIn).bottomReserve, chatH: first.input.chatH, bottomCentreH: 60, bottomRightH: first.input.bottomRightH, callH });
      expect(c2).toEqual(c1);
    });
  }
});

// ---- Review F1: dialogs and the lock hint sit in the middle of the page --------------------------------------------------

describe('pieceLeft: the dialogs and the lock hint are centred on the page (review F1)', () => {
  it('is the page middle at 1280x720 for the 300 px desk card, with and without a call', () => {
    for (const callH of [0, 200]) {
      const { out } = centreScenario(1280, 720, 'plain', '2d', { callH });
      const left = pieceLeft(300, 1280, out.left, out.right);
      expect(left).toBe(490);
      expect(left + 300 / 2).toBe(640);
    }
  });
  it('1024x768: the 460 px shop ends at the notices column (220..680) with no call and with one', () => {
    for (const callH of [0, 180]) {
      const { out } = centreScenario(1024, 768, 'plain', '2d', { callH, peopleH: 40 });
      expect(out.right).toBe(1024 - 16 - noticesWidth(1024) - 8);
      expect(pieceLeft(460, 1024, out.left, out.right)).toBe(220);
      expect(pieceLeft(460, 1024, out.left, out.right) + 460).toBe(680);
    }
  });
  it('is the page middle at 1920 and 1440 too (the zone is lopsided: only its bounds matter)', () => {
    for (const w of [1440, 1920]) {
      const { out } = centreScenario(w, 900, 'plain', '2d', { callH: 0 });
      expect(pieceLeft(300, w, out.left, out.right)).toBe((w - 300) / 2);
      expect(pieceLeft(460, w, out.left, out.right)).toBe((w - 460) / 2);
    }
  });
  it('the one-line lock hint is centred on the page when it fits and as near as the bounds allow when it does not', () => {
    const roomy = centreScenario(1280, 720, 'plain', '3d', { callH: 0, over: { hintShows: true } }).out;
    expect(pieceLeft(276, 1280, roomy.left, roomy.right)).toBe(502);
    const tight = centreScenario(1024, 768, 'plain', '3d', { callH: 0, over: { hintShows: true } }).out;
    const left = pieceLeft(500, 1024, tight.left, tight.right);
    expect(left).toBeGreaterThanOrEqual(tight.left);
    expect(left + 500).toBeLessThanOrEqual(tight.right);
  });
  it('never leaves the bounds: wider than the zone it takes the zone, left of it it keeps the first whole pixel', () => {
    expect(pieceLeft(900, 1000, 212.4, 700)).toBe(213);
    expect(pieceLeft(300, 1000, 212, 400)).toBe(212);
    expect(pieceLeft(0, 1000, 10, 20)).toBeGreaterThanOrEqual(10);
  });
  it('pieceShift is how far a piece now at its natural place moves to get there', () => {
    expect(pieceShift(300, 1280, 346, 880, 490)).toBe(0);
    expect(pieceShift(300, 1280, 230, 880, 340.4)).toBe(490 - 340);
  });
});

// ---- Review F2: the pills zone is never narrower than what it holds -----------------------------------------------------

describe('pillNaturalWidth (review F2)', () => {
  it('rounds a plain pill up and adds a pixel (scroll widths are whole numbers, the box is not)', () => {
    expect(pillNaturalWidth({ scrollWidth: 212, border: 2, parts: null, gap: 0, padding: 0 })).toBe(215);
    expect(pillNaturalWidth({ scrollWidth: 211.2, border: 2, parts: null, gap: 0, padding: 0 })).toBe(215);
  });
  it('a row of parts is the sum of the full widths of its parts, the gaps, the padding and the borders (a part that gave way still counts whole)', () => {
    const w = pillNaturalWidth({ scrollWidth: 120, border: 2, parts: [60, 130, 70], gap: 10, padding: 28 });
    expect(w).toBeGreaterThanOrEqual(260 + 20 + 28 + 2);
    expect(w).toBeLessThanOrEqual(260 + 20 + 28 + 2 + 5);
  });
  it('the arena banner: text, dot and Join are all inside what it asks for', () => {
    const parts = [300, 4, 62];
    expect(pillNaturalWidth({ scrollWidth: 0, border: 2, parts, gap: 6, padding: 32 })).toBeGreaterThanOrEqual(366 + 12 + 32 + 2);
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
