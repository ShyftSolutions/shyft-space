import { describe, expect, it } from 'vitest';
import {
  BAR_MORE_BELOW, NOTICE_MIN_H, SIDE_SLOT_MIN_H, barMaxWidth, barOverflow, barRows, canvasBoxes, hudReserves, jamCardSide, jamMaxH, JAM_PEOPLE_MIN_H, minimapBox, placeMapLabel, zoneLeft,
  type BarOverflowInput, type HudReservesInput,
} from '../../src/hudLayout';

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

// ---- Step 2a: the right column, the bottom band and the narrow-bar "More" menu ----------------------------------------
// Measured 2026-12-13 on the step-1 try port (fixtures-2a1.json), CSS pixels.
const MEASURED_ON = '2026-12-13';
const BTN = { mic: 38, cam: 38, desk: 60, character: 90, status: 144, pets: 76, arena: 65, admin: 68 };
const SEP_SPACE = 5; // the separator: 1 px wide + 2 px margin on each side (camBtn ends 466, separator starts 472, ends 473, Desk starts 479)
const PILL = { gap: 4, padding: 12 /* 5 + 5 padding, 1 + 1 border */ };
const PILL_W = { admin: 628, plain: 556 }; // measured
const TOGGLE_W = 110;
const BAR_ROW_H = 44.9;
const PEOPLE_W = { admin: 261, plain2d: 206, plain3d: 224, max: 240 /* review N8: #people is capped at 240 */ };
const CHAT_H = { plain: 123, admin: 143.3, tall: 260 };
const HELP_H = 80.5, BUILD_H = 36.9;
const BOTTOM_RIGHT_H = BUILD_H + 8 + HELP_H;
// The More button was measured at 77 px on 2026-12-13 (review N5; the first estimate was 62). Not in the fixtures (estimates for tests
// only): the music card and one notice.
const MORE_W = 77, CARD_H = 130, NOTICE_H = 56;
const MAP = { w: 40, h: 30 }; // a 160 x 120 minimap
const stack = (n: number) => (n ? n * NOTICE_H + (n - 1) * 6 : 0);

const overflowInput = (viewW: number, role: 'admin' | 'plain', peopleW: number, over: Partial<BarOverflowInput> = {}): BarOverflowInput => ({
  viewW,
  admin: role === 'admin',
  widths: { ...BTN },
  separatorW: SEP_SPACE,
  moreW: MORE_W,
  gap: PILL.gap,
  padding: PILL.padding,
  barMaxW: barMaxWidth(viewW, peopleW),
  ...over,
});

describe(`fixtures (measured ${MEASURED_ON}) agree with the pill width formula`, () => {
  it('rebuilds the measured 628 (admin) and 556 (plain) from the button widths', () => {
    expect(barOverflow(overflowInput(2000, 'admin', 261)).pillW).toBe(PILL_W.admin);
    expect(barOverflow(overflowInput(2000, 'plain', 206)).pillW).toBe(PILL_W.plain);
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

describe('barOverflow (the narrow-bar More menu: the one place that decides)', () => {
  it('moves Admin, Arena and Pets at 1024 for an admin with a 261 px people list, and the pill then fits', () => {
    const r = barOverflow(overflowInput(1024, 'admin', PEOPLE_W.admin)); // bar room 515
    expect(r.moved).toEqual(['admin', 'arena', 'pets']);
    expect(r.fits).toBe(true);
    // mic 38 + cam 38 + sep 5 + Desk 60 + Character 90 + Status 144 + More 77 = 452, 6 gaps of 4, 12 of padding
    expect(r.pillW).toBe(488);
    expect(r.pillW).toBeLessThanOrEqual(515);
  });
  it('moves the same three for an admin whose people list is at its 240 px maximum', () => {
    // room 536: with only Admin moved the pill is 622, with Admin and Arena 553: both still too wide
    expect(barOverflow(overflowInput(1024, 'admin', PEOPLE_W.max)).moved).toEqual(['admin', 'arena', 'pets']);
  });
  it('moves only Admin and Arena for an admin with the short 206 px list (room 570, the pill is 568 after two)', () => {
    const r = barOverflow(overflowInput(1024, 'admin', PEOPLE_W.plain2d));
    expect(r.moved).toEqual(['admin', 'arena']);
    expect(r.pillW).toBe(568);
    expect(r.fits).toBe(true);
  });
  it('moves nothing for a plain user at 1024 with a 206 px people list: the 556 px pill fits the 570 px room', () => {
    const r = barOverflow(overflowInput(1024, 'plain', PEOPLE_W.plain2d));
    expect(r.moved).toEqual([]);
    expect(r.pillW).toBe(PILL_W.plain);
    expect(r.fits).toBe(true);
  });
  it('moves Arena and Pets for a plain user in first person at 1024 (224 px list: room 552, Arena alone leaves 553)', () => {
    const r = barOverflow(overflowInput(1024, 'plain', PEOPLE_W.plain3d));
    expect(r.moved).toEqual(['arena', 'pets']);
    expect(r.fits).toBe(true);
  });
  it('moves Arena and Pets for a plain user with a 240 px list', () => {
    expect(barOverflow(overflowInput(1024, 'plain', PEOPLE_W.max)).moved).toEqual(['arena', 'pets']);
  });
  it('moves nothing at 1280 and 1440, for either kind of user', () => {
    for (const viewW of [1280, 1440]) {
      for (const role of ['admin', 'plain'] as const) {
        const r = barOverflow(overflowInput(viewW, role, PEOPLE_W.admin));
        expect(r.moved).toEqual([]);
        expect(r.fits).toBe(true);
      }
    }
  });
  it('switches on exactly at BAR_MORE_BELOW: 1099 moves, 1100 does not', () => {
    expect(BAR_MORE_BELOW).toBe(1100);
    const narrow = barOverflow(overflowInput(1099, 'admin', PEOPLE_W.admin)); // room 590
    expect(narrow.moved).toEqual(['admin', 'arena']);
    expect(narrow.fits).toBe(true);
    const wide = barOverflow(overflowInput(1100, 'admin', PEOPLE_W.admin)); // room 591 < 628
    expect(wide.moved).toEqual([]);
  });
  it('reports the real result at 1100 for an admin with a wide list: nothing moves and the pill is 37 px wider than its room', () => {
    // The rule says nothing moves from 1100 px, but 1100 - 248 - 261 = 591 < 628. The pill (nowrap) then runs 37 px into the
    // 200 px kept free for the area-name pills. It only fits from 876 + the people width (1137 px for 261, 1116 for 240).
    const r = barOverflow(overflowInput(1100, 'admin', PEOPLE_W.admin));
    expect(r.fits).toBe(false);
    expect(r.pillW - overflowInput(1100, 'admin', PEOPLE_W.admin).barMaxW).toBe(37);
    expect(barOverflow(overflowInput(1137, 'admin', PEOPLE_W.admin)).fits).toBe(true);
    expect(barOverflow(overflowInput(1116, 'admin', PEOPLE_W.max)).fits).toBe(true);
  });
  it('never moves mic, camera, Desk, Character or Status; says it does not fit when a long Status label needs more than is left', () => {
    const r = barOverflow(overflowInput(1024, 'admin', PEOPLE_W.admin, { widths: { ...BTN, status: 260 } }));
    expect(r.moved).toEqual(['admin', 'arena', 'pets']);
    expect(r.fits).toBe(false);
    // 38 + 38 + 5 + 60 + 90 + 260 + 77 = 568, 6 gaps of 4, 12 padding
    expect(r.pillW).toBe(604);
    for (const kept of ['mic', 'cam', 'desk', 'character', 'status']) expect(r.moved).not.toContain(kept);
  });
  it('stops moving as soon as the pill fits: a medium Status label moves fewer buttons than a long one', () => {
    const a = barOverflow(overflowInput(1024, 'admin', PEOPLE_W.admin, { widths: { ...BTN, status: 80 } }));
    expect(a.moved).toEqual(['admin', 'arena']); // 637 - 64 = 573 too wide; 568 - 64 = 504 fits 515
    expect(a.fits).toBe(true);
  });
  it('ignores the Admin button for a plain user even if a width is measured for it', () => {
    expect(barOverflow(overflowInput(2000, 'plain', 206, { widths: { ...BTN, admin: 999 } })).pillW).toBe(PILL_W.plain);
  });
  it('never returns a negative width, and does not crash with no room', () => {
    for (const barMaxW of [0, -40, 5]) {
      const r = barOverflow(overflowInput(1024, 'admin', 261, { barMaxW }));
      expect(r.pillW).toBeGreaterThanOrEqual(0);
      expect(r.fits).toBe(false);
      expect(r.moved).toEqual(['admin', 'arena', 'pets']);
    }
    expect(barMaxWidth(300, 261)).toBe(0);
  });
});

describe('barMaxWidth', () => {
  it('is the page minus both 16 px insets, the people list, two 8 px gaps and the 200 px kept for the area pills', () => {
    expect(barMaxWidth(1024, 261)).toBe(515);
    expect(barMaxWidth(1280, 206)).toBe(826);
  });
});

// ---- hudReserves ----------------------------------------------------------------------------------------------------

type Role = 'admin' | 'plain';
type Card = 'left' | 'right' | null;
const peopleFor = (role: Role, view: '2d' | '3d') => (role === 'admin' ? PEOPLE_W.admin : view === '3d' ? PEOPLE_W.plain3d : PEOPLE_W.plain2d);

// A side panel and the music card on the right exclude each other in the app (the card moves left while a panel is open); the pure rule
// handles every mix, so `sideOpen` can be given.
function scenario(viewW: number, viewH: number, role: Role, view: '2d' | '3d', card: Card, notices: number, chatH?: number, peopleW?: number, sideOpen = card !== 'right') {
  const people = peopleW ?? peopleFor(role, view);
  const bar = barOverflow(overflowInput(viewW, role, people));
  const input: HudReservesInput = {
    viewW, viewH, view, mapW: MAP.w, mapH: MAP.h,
    peopleW: people, pillW: bar.pillW, viewToggleW: TOGGLE_W, barRowH: BAR_ROW_H,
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
      expect(out.bottomReserve).toBeGreaterThanOrEqual(out.blReserve);
      expect(out.bottomReserve).toBeGreaterThanOrEqual(out.noticeBottom);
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
    viewW, viewH, view, mapW: MAP.w, mapH: MAP.h, peopleW: people, pillW: PILL_W.plain, viewToggleW: TOGGLE_W, barRowH: BAR_ROW_H,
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
      const people = peopleFor(role, view);
      const bar = barOverflow(overflowInput(w, role, people, { barMaxW: first.out.barMaxW }));
      const second = hudReserves({ ...first.input, pillW: bar.pillW, noticesH: Math.min(stack(n), first.out.noticesMaxH) });
      expect(second).toEqual(first.out);
      const third = hudReserves({ ...first.input, pillW: bar.pillW, noticesH: second.noticesH });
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
      viewW: 1280, viewH: 720, view: '2d', mapW: 40, mapH: 30, peopleW: 240, pillW: 600, viewToggleW: 80, barRowH: 40,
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
