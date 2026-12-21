import { describe, expect, it } from 'vitest';
import {
  BAR_BUTTON_W, BAR_GAP, BAR_GROUP_SEP, BAR_H, BAR_PAD, HINT_LINE_H, HUD_INSET, cameraKey, createMeasureGate, NOTICE_MIN_H, SIDE_SLOT_MIN_H, CENTRE_MIN, barWidth, bottomReserveOf, canvasBoxes, centreWithin, centreZone, hudReserves, jamCardSide, jamMaxH, JAM_PEOPLE_MIN_H, noticesWidth, pieceLeft, pieceShift, pillNaturalWidth, placeMapLabel, topBand, topRightColumn,
  type CentreZoneInput, type HudReservesInput, type TopBandInput, type TopRightInput,
} from '../../src/hudLayout';
import { barButtons } from '../../src/hudSlots';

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

  describe('steps sideways around a side panel or the chat (the aside list)', () => {
    const clear = (r: { cx: number; bottom: number }, l: { w: number; h: number }, boxes: readonly { x: number; y: number; w: number; h: number }[]) =>
      boxes.every((b) => r.cx - l.w / 2 >= b.x + b.w || r.cx + l.w / 2 <= b.x || r.bottom <= b.y || r.bottom - l.h >= b.y + b.h);
    it('(a) moves left of Keys, under the call panel, at 1280x720', () => {
      const l = { cx: 832.5, bottom: 120, w: 215, h: 25 };
      const call = { x: 511, y: 68, w: 258, h: 145.8 }, keys = { x: 904.9, y: 68, w: 359.1, h: 375 };
      const r = placeMapLabel(l, { w: 1280, h: 720 }, [call], 64, 8, [keys]);
      expect(r.bottom).toBeCloseTo(246.8, 5);
      expect(r.cx + l.w / 2).toBeLessThanOrEqual(896.9 + 1e-9);
      expect(clear(r, l, [call, keys])).toBe(true);
    });
    it('(b) moves left of Keys at 900x700', () => {
      const l = { cx: 448, bottom: 120, w: 216, h: 25 };
      const call = { x: 258, y: 68, w: 259.3, h: 145.8 }, keys = { x: 524.9, y: 68, w: 359.1, h: 375 };
      const r = placeMapLabel(l, { w: 900, h: 700 }, [call], 64, 8, [keys]);
      expect(r.cx + l.w / 2).toBeLessThanOrEqual(516.9 + 1e-9);
      expect(clear(r, l, [call, keys])).toBe(true);
    });
    it('(c) moves right of the chat at 1280x600', () => {
      const l = { cx: 448.5, bottom: 120, w: 219, h: 25 };
      const call = { x: 251, y: 68, w: 779.2, h: 218 }, chat = { x: 16, y: 301.8, w: 420, h: 218.3 };
      const r = placeMapLabel(l, { w: 1280, h: 600 }, [call], 64, 8, [chat]);
      expect(r.cx - l.w / 2).toBeGreaterThanOrEqual(chat.x + chat.w + 8);
      expect(clear(r, l, [call, chat])).toBe(true);
    });
    it('(d) keeps the up/down result when no sideways spot is free', () => {
      const l = { cx: 448, bottom: 120, w: 216, h: 25 };
      const call = { x: 258, y: 68, w: 259.3, h: 145.8 }, wall = { x: 0, y: 0, w: 900, h: 700 };
      expect(placeMapLabel(l, { w: 900, h: 700 }, [call], 64, 8, [wall])).toEqual(placeMapLabel(l, { w: 900, h: 700 }, [call], 64));
    });
    it('(e) goes under the call panel when the side spot would sit on it, at 1440x900', () => {
      const l = { cx: 992.5, bottom: 94, w: 215, h: 25 };
      const call = { x: 591, y: 68, w: 258, h: 145.8 }, keys = { x: 1064.9, y: 68, w: 359.1, h: 375 };
      const r = placeMapLabel(l, { w: 1440, h: 900 }, [call], 64, 8, [keys]);
      expect(r.bottom).toBeCloseTo(246.8, 5);
      expect(r.cx + l.w / 2).toBeLessThanOrEqual(1056.9 + 1e-9);
      expect(clear(r, l, [call, keys])).toBe(true);
    });
    it('(f) goes under the call panel when the side spot would sit on it, at 1920x1080', () => {
      const l = { cx: 1472, bottom: 94, w: 218, h: 25 };
      const call = { x: 579, y: 68, w: 762.9, h: 257.8 }, keys = { x: 1544.9, y: 68, w: 359.1, h: 375 };
      const r = placeMapLabel(l, { w: 1920, h: 1080 }, [call], 64, 8, [keys]);
      expect(r.bottom - l.h).toBeGreaterThanOrEqual(call.y + call.h + 8 - 1e-9);
      expect(r.cx + l.w / 2).toBeLessThanOrEqual(keys.x - 8 + 1e-9);
      expect(clear(r, l, [call, keys])).toBe(true);
    });
    it('(g) keeps the up/down result when the row under the call panel would leave the page', () => {
      const l = { cx: 992.5, bottom: 94, w: 215, h: 25 };
      const call = { x: 591, y: 68, w: 258, h: 145.8 }, keys = { x: 1064.9, y: 68, w: 359.1, h: 375 };
      expect(placeMapLabel(l, { w: 1440, h: 250 }, [call], 64, 8, [keys])).toEqual({ cx: 992.5, bottom: 94 });
    });
    it('leaves the result alone when the aside list is empty or not in the way', () => {
      const away = { x: 1000, y: 500, w: 100, h: 100 };
      expect(placeMapLabel(label, page, [], 64, 8, [away])).toEqual({ cx: 700, bottom: 90 });
    });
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

// ---- The bottom bar, the top-right column and the bands around them (ui-redesign Task 3.1) -------------------------------

const BAR = { h: 56, button: 44, pad: 6, gap: 6, groupSep: 13 };
const SWITCH_W = 190; // the "Map" / "First person" switch: icon + word twice (an estimate; the page measures it)
const CHAT_H = { plain: 123, tall: 260, closed: 52 };
const BOTTOM_RIGHT_H = 60;
// Estimates for tests only: the music card and one notice.
const CARD_H = 130, NOTICE_H = 56;
const MAP = { w: 40, h: 30 }; // a 160 x 120 minimap
const MAP_BOX = { w: MAP.w * 4 + 6, h: MAP.h * 4 + 6 }; // the 4x map and its 3 px frame
const stack = (n: number) => (n ? n * NOTICE_H + (n - 1) * 6 : 0);
const ABOVE_BAR = 16 + BAR.h + 8; // where everything above the bar starts, from the page bottom

describe('the bar\'s own numbers', () => {
  it('is 56 px tall: a 44 px button and 6 px around it', () => {
    expect(BAR_H).toBe(BAR.h);
    expect(BAR_BUTTON_W + 2 * BAR_PAD).toBe(BAR_H);
    expect(BAR_BUTTON_W).toBe(BAR.button);
    expect(BAR_PAD).toBe(BAR.pad);
    expect(BAR_GAP).toBe(BAR.gap);
    expect(BAR_GROUP_SEP).toBe(BAR.groupSep);
  });
  it('barWidth: the buttons, the gaps inside a group, the separator between groups, the padding', () => {
    expect(barWidth([])).toBe(2 * BAR.pad);
    expect(barWidth([1])).toBe(2 * BAR.pad + BAR.button);
    expect(barWidth([3])).toBe(2 * BAR.pad + 3 * BAR.button + 2 * BAR.gap);
    expect(barWidth([1, 3, 1, 4, 3])).toBe(2 * BAR.pad + 12 * BAR.button + 7 * BAR.gap + 4 * BAR.groupSep);
    expect(barWidth([2, 0, 1])).toBe(barWidth([2, 1])); // an empty group takes no room
  });
  it('the full bar with admin and build (13 buttons, 5 groups) fits at 1024 beside the page insets: no wrap, no second row, no "More" menu', () => {
    const full = barButtons({ inMatch: false, isHost: true, isAdmin: true, canBuild: true, reservations: true });
    expect(full.flat()).toHaveLength(13); // with the Reservations button
    const w = barWidth(full.map((g) => g.length));
    expect(w).toBeLessThanOrEqual(1024 - 2 * HUD_INSET);
    expect(w).toBeLessThanOrEqual(720 - 2 * HUD_INSET); // and it would still at 720 (700 before the Reservations button)
  });
  it('every bar the rules can make fits in 1024 - 2 x HUD_INSET', () => {
    for (const inMatch of [false, true]) for (const isHost of [false, true]) for (const isAdmin of [false, true]) for (const canBuild of [false, true]) {
      const groups = barButtons({ inMatch, isHost, isAdmin, canBuild, reservations: true });
      expect(barWidth(groups.map((g) => g.length))).toBeLessThanOrEqual(1024 - 2 * HUD_INSET);
    }
  });
  it('the hint line is one line, 40 px high (the three hints take turns on it)', () => {
    expect(HINT_LINE_H).toBe(40);
  });
});

describe('canvasBoxes (what ?uicheck publishes: the room label drawn on the map; the small map is a real element now)', () => {
  it('is the room label in top-down, and nothing when no label is drawn', () => {
    const label = { x: 600, y: 80, w: 160, h: 26 };
    expect(canvasBoxes('2d', label)).toEqual([{ id: 'mapLabel', ...label }]);
    expect(canvasBoxes('2d', null)).toEqual([]);
  });
  it('is nothing in first person, whatever the room label last was (the small map is its own element, measured from the page)', () => {
    expect(canvasBoxes('3d', { x: 5, y: 5, w: 50, h: 20 })).toEqual([]);
  });
});

describe('topRightColumn (Q4: the view switch, the small map under it in first person, the side slot under both)', () => {
  const col = (viewW: number, viewH: number, mode: '2d' | '3d', over: Partial<TopRightInput> = {}) =>
    topRightColumn({ viewW, viewH, mode, barH: BAR_H, switchW: SWITCH_W, mapW: MAP.w, mapH: MAP.h, ...over });

  it('the switch sits at the top right inset, 44 px tall, as wide as it is measured', () => {
    for (const mode of ['2d', '3d'] as const) {
      expect(col(1280, 720, mode).viewSwitch).toEqual({ x: 1280 - 16 - SWITCH_W, y: 16, w: SWITCH_W, h: 44 });
    }
  });
  it('top-down: no map, the side slot starts one gap under the switch', () => {
    const c = col(1280, 720, '2d');
    expect(c.minimap).toBeNull();
    expect(c.slotTop).toBe(16 + 44 + 8);
  });
  it('first person: the map is right under the switch, right-aligned with the page inset, with the same 4x scale and 3 px frame as drawMinimap', () => {
    const c = col(1280, 720, '3d');
    expect(c.minimap).toEqual({ x: 1280 - 16 - MAP_BOX.w, y: 16 + 44 + 8, w: MAP_BOX.w, h: MAP_BOX.h });
    expect(c.slotTop).toBe(16 + 44 + 8 + MAP_BOX.h + 8);
  });
  it('the column is as wide as its widest piece and ends at the lowest piece', () => {
    expect(col(1280, 720, '2d').width).toBe(SWITCH_W);
    expect(col(1280, 720, '3d', { switchW: 100 }).width).toBe(MAP_BOX.w);
    expect(col(1280, 720, '3d', { switchW: 300 }).width).toBe(300);
    expect(col(1280, 720, '3d').bottom).toBe(16 + 44 + 8 + MAP_BOX.h);
    expect(col(1280, 720, '2d').bottom).toBe(16 + 44);
  });
  it('the side slot goes down to just above the bar (its gap over the bar), whatever else is on the page', () => {
    for (const [w, h] of [[1024, 768], [1280, 720], [1440, 900]] as const) for (const mode of ['2d', '3d'] as const) {
      const c = col(w, h, mode);
      expect(c.slotMaxH).toBe(h - ABOVE_BAR - c.slotTop);
      expect(c.slotTop + c.slotMaxH).toBe(h - ABOVE_BAR);
    }
  });
  it('a taller bar moves the bottom of the slot, not the top', () => {
    const a = col(1280, 720, '3d');
    const b = col(1280, 720, '3d', { barH: BAR_H + 20 });
    expect(b.slotTop).toBe(a.slotTop);
    expect(a.slotMaxH - b.slotMaxH).toBe(20);
  });
  it('is never negative or not finite, down to a tiny window', () => {
    for (const [w, h] of [[0, 0], [300, 200], [500, 300]] as const) for (const mode of ['2d', '3d'] as const) {
      const c = col(w, h, mode, { switchW: 0, mapW: 0, mapH: 0 });
      for (const [k, v] of Object.entries(c)) {
        if (typeof v === 'number') { expect(Number.isFinite(v), k).toBe(true); expect(v, k).toBeGreaterThanOrEqual(0); }
      }
      for (const b of [c.viewSwitch, c.minimap]) if (b) for (const v of Object.values(b)) expect(v).toBeGreaterThanOrEqual(0);
    }
  });
});

// ---- hudReserves ----------------------------------------------------------------------------------------------------

type Card = 'left' | 'right' | null;

// A side panel and the music card on the right exclude each other in the app (the card moves left while a panel is open); the pure rule
// handles every mix, so `sideOpen` can be given.
function scenario(viewW: number, viewH: number, view: '2d' | '3d', card: Card, notices: number, chatH = CHAT_H.plain, peopleW = 224, sideOpen = card !== 'right') {
  const input: HudReservesInput = {
    viewW, viewH, view, mapW: MAP.w, mapH: MAP.h, peopleW, switchW: SWITCH_W, barH: BAR_H,
    chatH,
    card: card ? { side: card, h: CARD_H } : null,
    bottomRightH: BOTTOM_RIGHT_H, bottomCentreH: 0,
    noticesH: stack(notices), sideOpen,
  };
  return { input, out: hudReserves(input) };
}

const SIZES = [[1024, 768], [1280, 720], [1440, 900]] as const;
const VIEWS = ['2d', '3d'] as const;
const CARDS: Card[] = ['left', 'right', null];

describe('hudReserves: the matrix', () => {
  for (const [w, h] of SIZES) for (const view of VIEWS) for (const card of CARDS) for (const n of [0, 3]) for (const tall of [false, true]) {
    const name = `${w}x${h} ${view} card ${card ?? 'none'} ${n} notices${tall ? ' tall chat' : ''}`;
    it(name, () => {
      const { input, out } = scenario(w, h, view, card, n, tall ? CHAT_H.tall : undefined);
      for (const [key, v] of Object.entries(out)) {
        expect(Number.isFinite(v), key).toBe(true);
        expect(v, key).toBeGreaterThanOrEqual(0);
      }
      // the bottom-left reserve covers the chat (and the card when it is on the left) above the bar, plus an 8 px gap
      expect(out.blReserve).toBe(ABOVE_BAR + input.chatH + (card === 'left' ? 8 + CARD_H : 0) + 8);
      // the notices sit above the bottom-right column and, when the card is on the right and one notice still fits above it, above the card
      const base = ABOVE_BAR + BOTTOM_RIGHT_H + 8;
      if (card === 'right' && out.noticeBottom !== base) expect(out.noticeBottom).toBe(base + 8 + CARD_H);
      else expect(out.noticeBottom).toBe(base);
      // the right-side reserve grows by the notices that fit, plus the 8 px gap above them
      const used = out.noticesH;
      expect(out.brReserve).toBeCloseTo(out.noticeBottom + (used > 0 ? used + 8 : 0), 6);
      if (n === 0) expect(out.brReserve).toBe(out.noticeBottom);
      expect(used).toBeLessThanOrEqual(stack(n) + 1e-9);
      // the bottom band reserve: the bar, then the tallest cell (the middle column always holds the hint line, under the health box when there is one)
      // (step 2b: neither the music card nor the notices are in it)
      expect(out.bottomReserve).toBe(ABOVE_BAR + Math.max(input.chatH, input.bottomRightH, HINT_LINE_H + (input.bottomCentreH > 0 ? 8 + input.bottomCentreH : 0)) + 8);
      // the side slot starts under the switch (and the map in first person), the same place topRightColumn says, and ends at the reserve;
      // with a panel open it keeps 200 px, unless that would leave the notices less than NOTICE_MIN_H (the notice wins, the panel scrolls)
      expect(out.slotTop).toBe(16 + 44 + 8 + (view === '3d' ? MAP_BOX.h + 8 : 0));
      const slotWithoutNotices = h - out.noticeBottom - out.slotTop;
      if (input.sideOpen) expect(out.slotH).toBeGreaterThanOrEqual(Math.min(SIDE_SLOT_MIN_H, slotWithoutNotices - NOTICE_MIN_H - 8) - 1e-6);
      // a notice is never cut: the box is at least NOTICE_MIN_H, or the whole stack when that is shorter
      expect(out.noticesMaxH).toBeGreaterThanOrEqual(Math.min(input.noticesH, NOTICE_MIN_H));
      // the slot never reaches below the bar's top edge
      expect(out.slotTop + out.slotH).toBeLessThanOrEqual(h - ABOVE_BAR + 1e-6);
    });
  }

  it('grows --hud-br-reserve by exactly the notices stack plus one 8 px gap when three notices fit', () => {
    const none = scenario(1440, 900, '3d', null, 0).out;
    const three = scenario(1440, 900, '3d', null, 3).out;
    expect(three.noticesH).toBe(stack(3));
    expect(three.brReserve - none.brReserve).toBeCloseTo(stack(3) + 8, 6);
    expect(three.noticeBottom).toBe(none.noticeBottom);
  });
  it('lets a tall chat push the bottom-left reserve up and nothing else', () => {
    const a = scenario(1280, 720, '2d', null, 0).out;
    const b = scenario(1280, 720, '2d', null, 0, CHAT_H.tall).out;
    expect(b.blReserve - a.blReserve).toBe(CHAT_H.tall - CHAT_H.plain);
    expect(b.brReserve).toBe(a.brReserve);
  });
  it('a closed chat (two lines) is a short reserve: only its clipped height counts', () => {
    const closed = scenario(1280, 720, '2d', null, 0, CHAT_H.closed).out;
    expect(closed.blReserve).toBe(ABOVE_BAR + CHAT_H.closed + 8);
  });
  it('with nothing in the bottom-right column the notices stand one gap over the hint line (the line is counted shown or not; it was the bar before FC1.2)', () => {
    const { input } = scenario(1280, 720, '2d', null, 0);
    expect(hudReserves({ ...input, bottomRightH: 0 }).noticeBottom).toBe(ABOVE_BAR + HINT_LINE_H + 8);
  });
  it('counts the bottom-centre cell (the health box and, under it, the hint line) in the bottom reserve when it is the tallest, and always keeps the hint line', () => {
    const { input } = scenario(1280, 720, '2d', null, 0, 20);
    expect(hudReserves({ ...input, bottomCentreH: 400 }).bottomReserve).toBe(ABOVE_BAR + 400 + 8 + HINT_LINE_H + 8);
    expect(hudReserves({ ...input, chatH: 0, bottomRightH: 0, bottomCentreH: 0 }).bottomReserve).toBe(ABOVE_BAR + HINT_LINE_H + 8);
  });
  it('the people list no longer takes room from the right column: any list width gives the same reserves', () => {
    expect(scenario(1024, 768, '3d', null, 0, undefined, 261).out).toEqual(scenario(1024, 768, '3d', null, 0, undefined, 120).out);
  });
  it('a different bar height moves everything above it by the same amount', () => {
    const { input } = scenario(1280, 720, '2d', 'left', 2);
    const a = hudReserves(input), b = hudReserves({ ...input, barH: BAR_H + 10 });
    expect(b.blReserve - a.blReserve).toBe(10);
    expect(b.noticeBottom - a.noticeBottom).toBe(10);
    expect(b.bottomReserve - a.bottomReserve).toBe(10);
    expect(b.slotTop).toBe(a.slotTop);
  });
});

describe('hudReserves: notices never squeeze the side panel away (review E9)', () => {
  for (const [w, h, view, card] of [
    [1024, 768, '3d', null], [1024, 768, '3d', 'left'],
    [1280, 720, '3d', null], [1280, 720, '3d', 'left'],
  ] as const) {
    it(`five notices at ${w}x${h} ${view}, card ${card ?? 'none'}: the slot keeps 200 px`, () => {
      const { out } = scenario(w, h, view, card, 5);
      expect(stack(5)).toBeGreaterThan(out.noticesMaxH); // five do not all fit: the box scrolls
      expect(out.noticesH).toBeCloseTo(out.noticesMaxH, 6);
      expect(out.slotH).toBeGreaterThanOrEqual(SIDE_SLOT_MIN_H - 1e-6);
      expect(h - out.noticeBottom - out.noticesH).toBeGreaterThanOrEqual(out.slotTop + SIDE_SLOT_MIN_H - 1e-6); // the box never passes the bar
    });
  }
  it('at 1024x768 in first person, the slot starts at 202 (under the switch and the map) and five notices get 210 px', () => {
    const { out } = scenario(1024, 768, '3d', null, 5);
    expect(out.slotTop).toBe(16 + 44 + 8 + 126 + 8);
    expect(out.noticesMaxH).toBe(768 - (ABOVE_BAR + BOTTOM_RIGHT_H + 8) - out.slotTop - (SIDE_SLOT_MIN_H + 8));
    expect(out.noticesMaxH).toBe(210);
  });
  it('keeps the box at NOTICE_MIN_H, not zero, when even the bare slot is under 200 px (the notice wins, the panel scrolls)', () => {
    const { out } = scenario(1024, 400, '3d', 'left', 5);
    expect(out.noticesMaxH).toBe(NOTICE_MIN_H);
    expect(out.noticesH).toBe(NOTICE_MIN_H);
    expect(out.slotH).toBeGreaterThanOrEqual(0);
  });
});

describe('hudReserves: a knock, a ring or a wave always shows in full (review F1)', () => {
  // Five rows from the review: chat 62, a 125 px bottom-right column, one 80 px notice, no side panel open (so the card is on the right).
  const row = (viewW: number, viewH: number, view: '2d' | '3d', cardH: number | null, people = 224): HudReservesInput => ({
    viewW, viewH, view, mapW: MAP.w, mapH: MAP.h, peopleW: people, switchW: SWITCH_W, barH: BAR_H,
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
    expect(out.noticeBottom).toBe(ABOVE_BAR + 125 + 8 + 8 + 244);
    expect(out.noticesMaxH).toBeGreaterThanOrEqual(NOTICE_MIN_H);
  });
  it('a card that leaves less than NOTICE_MIN_H is not counted: the notice draws over it, as before the side slot', () => {
    const out = hudReserves(row(1280, 720, '2d', 432));
    expect(out.noticeBottom).toBe(ABOVE_BAR + 125 + 8);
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

  // The whole matrix: every window, view, card side, side-panel state and stack. The box is never smaller than one notice.
  for (const [w, h] of [[1024, 600], [1024, 768], [1280, 720], [1440, 900], [1920, 1080], [800, 500]] as const) {
    for (const view of VIEWS) for (const card of CARDS) for (const sideOpen of [true, false]) for (const n of [1, 3, 5]) {
      it(`${w}x${h} ${view} card ${card ?? 'none'} panel ${sideOpen ? 'open' : 'closed'} ${n} notices: at least min(stack, ${NOTICE_MIN_H}) px`, () => {
        const { input, out } = scenario(w, h, view, card, n, undefined, undefined, sideOpen);
        expect(out.noticesMaxH).toBeGreaterThanOrEqual(Math.min(input.noticesH, NOTICE_MIN_H));
        expect(out.noticesH).toBeGreaterThanOrEqual(Math.min(input.noticesH, NOTICE_MIN_H));
        expect(out.slotH).toBeGreaterThanOrEqual(0);
      });
    }
  }
});

describe('hudReserves: a fixed point after one pass (review E8)', () => {
  // The browser measures sizes that depend on what was written last time (the notices box is clipped at its max height). Feeding the
  // outputs back as the next measurement must give the same outputs, so the observer settles.
  for (const [w, h] of SIZES) for (const view of VIEWS) for (const card of CARDS) for (const n of [0, 3, 5]) {
    it(`${w}x${h} ${view} card ${card ?? 'none'} ${n} notices`, () => {
      const first = scenario(w, h, view, card, n);
      const second = hudReserves({ ...first.input, noticesH: Math.min(stack(n), first.out.noticesMaxH) });
      expect(second).toEqual(first.out);
      const third = hudReserves({ ...first.input, noticesH: second.noticesH });
      expect(third).toEqual(second);
    });
  }
});

const HUD_INSET_TOP = 16;
describe('jamMaxH (the music card never taller than the room above the chat and the bar)', () => {
  it('1280x720 with a 249 px chat leaves the people list its minimum (two rows)', () => {
    const h = jamMaxH(720, 249);
    // 720 - 16 (top) - 80 (bar, its inset and a gap) - 249 (chat) - 8 (under the card) - 8 (above the chat reserve) - 90 (people) = 269
    expect(h).toBe(269);
    const r = hudReserves({
      viewW: 1280, viewH: 720, view: '2d', mapW: 40, mapH: 30, peopleW: 240, switchW: SWITCH_W, barH: BAR_H,
      chatH: 249, card: { side: 'left', h }, bottomRightH: 0, bottomCentreH: 0, noticesH: 0, sideOpen: false,
    });
    // the left column's zone (people) is 720 - 16 - blReserve tall: exactly the minimum
    expect(720 - HUD_INSET_TOP - r.blReserve).toBe(JAM_PEOPLE_MIN_H);
    // two rows: 22 (panel) + 22.8 (heading) + 2 x 20 (rows) = 84.8 px of content must fit
    expect(JAM_PEOPLE_MIN_H).toBeGreaterThanOrEqual(2 * 20 + 22.8 + 22);
  });
  it('1024x768', () => {
    expect(jamMaxH(768, 200)).toBe(768 - 16 - ABOVE_BAR - 200 - 16 - JAM_PEOPLE_MIN_H);
  });
  it('follows the bar\'s height', () => {
    expect(jamMaxH(768, 200, BAR_H + 10)).toBe(jamMaxH(768, 200) - 10);
  });
  it('is never negative', () => {
    expect(jamMaxH(300, 400)).toBe(0);
    expect(jamMaxH(0, 0)).toBe(0);
  });
});

// ---- bottomReserveOf (the card is out; the bar and the hint's line are in) --------------------------------------------

describe('bottomReserveOf and hudReserves: one bottom reserve, card excluded (review E2)', () => {
  const cells = { chatH: CHAT_H.plain, bottomCentreH: 0, bottomRightH: 60, barH: BAR_H };
  it('is the bar, its inset and a gap, then the tallest of chat, bottom-centre, bottom-right and the hint line, then a gap', () => {
    expect(bottomReserveOf(cells)).toBe(ABOVE_BAR + CHAT_H.plain + 8);
    expect(bottomReserveOf({ ...cells, chatH: CHAT_H.tall })).toBe(ABOVE_BAR + CHAT_H.tall + 8);
    expect(bottomReserveOf({ ...cells, bottomCentreH: 300 })).toBe(ABOVE_BAR + 300 + 8 + HINT_LINE_H + 8);
  });
  it('the health box (bottomCentreH) stands over the hint line: the middle column is the box, a gap and the line', () => {
    const none = { chatH: 0, bottomRightH: 0, barH: BAR_H };
    expect(bottomReserveOf({ ...none, bottomCentreH: 50 })).toBe(ABOVE_BAR + 50 + 8 + HINT_LINE_H + 8);
    expect(bottomReserveOf({ ...none, bottomCentreH: 0 })).toBe(ABOVE_BAR + HINT_LINE_H + 8);
  });
  it('always keeps one hint line over the bar, shown or not (so nothing moves when the hint comes and goes)', () => {
    const none = { chatH: 0, bottomCentreH: 0, bottomRightH: 0, barH: BAR_H };
    expect(bottomReserveOf(none)).toBe(ABOVE_BAR + HINT_LINE_H + 8);
    expect(bottomReserveOf({ ...none, chatH: 10 })).toBe(bottomReserveOf(none)); // a cell shorter than the line does not add to it
  });
  it('hudReserves uses the same rule and ignores the music card and the notices', () => {
    const none = scenario(1024, 768, '3d', null, 0).out.bottomReserve;
    for (const card of ['left', 'right'] as const) for (const n of [0, 3]) {
      expect(scenario(1024, 768, '3d', card, n).out.bottomReserve).toBe(none);
    }
    const { input } = scenario(1024, 768, '3d', 'left', 0);
    expect(hudReserves({ ...input, bottomCentreH: 200 }).bottomReserve).toBe(bottomReserveOf({ ...input, bottomCentreH: 200 }));
  });
});

// ---- Step 2b: topBand ----------------------------------------------------------------------------------------------------

const PILLS = { w: 300, h: 28 };
const PEOPLE_H = { few: 120, many: 260 };
const CALL_W = 466;
type Panel = 340 | null;

/** The page as the zones script would measure it. `panel` is the open side panel's width (page right edge to its left edge). */
function bandScenario(viewW: number, viewH: number, view: '2d' | '3d', o: { people?: number; peopleH?: number; panel?: Panel; card?: { side: 'left' | 'right'; w: number; h: number } | null; over?: Partial<TopBandInput> } = {}) {
  const people = o.people ?? (view === '3d' ? 224 : 206);
  const input: TopBandInput = {
    viewW, viewH, view, mapW: MAP.w, mapH: MAP.h, peopleW: people, peopleH: o.peopleH ?? PEOPLE_H.few,
    card: o.card ?? null, sidePanelLeft: o.panel ? viewW - 16 - o.panel : null,
    switchW: SWITCH_W, barH: BAR_H,
    pillsW: PILLS.w, pillsH: PILLS.h, callW: CALL_W,
    chatH: CHAT_H.plain, bottomRightH: BOTTOM_RIGHT_H, bottomCentreH: 0,
    ...o.over,
  };
  return { input, out: topBand(input) };
}

describe('topBand: where row 2 starts (under the top-right column)', () => {
  // Pills of no height: only the column decides.
  const bare = { over: { pillsH: 0 } };
  it('2D: 16 + 44 + 8 = 68, under the view switch', () => {
    for (const [w, h] of SIZES) expect(bandScenario(w, h, '2d', bare).out.row2Top).toBe(68);
  });
  it('3D: under the small map too, 16 + 44 + 8 + 126 + 8 = 202', () => {
    for (const [w, h] of SIZES) expect(bandScenario(w, h, '3d').out.row2Top).toBe(202);
  });
  it('does not depend on the window\'s width (the bar is at the bottom now; only the people list and the card bound the sides)', () => {
    const a = bandScenario(1024, 768, '2d', bare).out.row2Top;
    for (const w of [1100, 1280, 1440, 1920]) expect(bandScenario(w, 768, '2d', bare).out.row2Top).toBe(a);
  });
  it('is the same rule hudReserves uses for where the side slot starts', () => {
    for (const [w, h] of SIZES) for (const view of VIEWS) {
      expect(bandScenario(w, h, view, bare).out.row2Top).toBe(scenario(w, h, view, null, 0).out.slotTop);
    }
  });
  it('goes below the pills when they are taller than the column (the desk cue is on the hint line now, not among the pills)', () => {
    expect(bandScenario(1280, 720, '2d', { over: { pillsH: 120 } }).out.row2Top).toBe(16 + 120 + 8);
    expect(bandScenario(1280, 720, '3d', { over: { pillsH: 300 } }).out.row2Top).toBe(16 + 300 + 8);
  });
  it('top-down, a short pill never pushes row 2 under the column\'s 68', () => {
    expect(bandScenario(1280, 720, '2d').out.row2Top).toBe(68);
  });
});

describe('topBand: the call panel starts level with the place chip and the view switch when it fits between them', () => {
  const bare = { pillsH: 0 };
  const left = (o: ReturnType<typeof bandScenario>) => o.out.callLeft;
  it('is HUD_INSET (16) from the top where the panel clears the chip and the switch, in both views', () => {
    for (const [w, h] of SIZES) for (const view of VIEWS) {
      const r = bandScenario(w, h, view, { people: 206, over: { ...bare, callW: 300 } });
      if (w >= 1100) expect(r.out.callTop, `${w}x${h} ${view}`).toBe(16);
    }
  });
  it('keeps the old offset (row 2) when the panel would reach the chip or the switch', () => {
    const r = bandScenario(1024, 768, '2d', { people: 206, over: { ...bare, callW: 700 } });
    expect(r.out.callTop).toBe(r.out.row2Top);
    const wide = bandScenario(1280, 720, '2d', { over: { ...bare, callW: 960 } });
    expect(wide.out.callTop).toBe(wide.out.row2Top);
  });
  it('a panel level with the chip never overlaps the chip or the switch sideways', () => {
    for (const w of [1024, 1100, 1280, 1440, 1920]) for (const view of VIEWS) for (const callW of [0, 200, 300, 466, 600]) {
      const r = bandScenario(w, 768, view, { people: 206, over: { ...bare, callW } });
      if (r.out.callTop !== 16) continue;
      const cw = Math.min(callW, r.out.callMaxW);
      expect(left(r), `${w} ${view} ${callW}`).toBeGreaterThanOrEqual(16 + 206 + 8);
      expect(left(r) + cw, `${w} ${view} ${callW}`).toBeLessThanOrEqual(w - 16 - SWITCH_W - 8);
    }
  });
  it('stays under the pills when any show, and the max height counts from the top it has', () => {
    const p = bandScenario(1280, 720, '2d', { over: { callW: 300 } });
    expect(p.out.callTop).toBe(p.out.row2Top);
    const r = bandScenario(1280, 720, '2d', { over: { ...bare, callW: 300 } });
    expect(r.out.callMaxH).toBeCloseTo(720 - 16 - r.out.bottomReserve - 8, 6);
  });
});

describe('topBand: the call panel\'s room', () => {
  it('at 1024x768 with a 340 px panel open the call is at least 300 wide', () => {
    for (const view of VIEWS) for (const people of [261, 240, 260]) {
      const r = bandScenario(1024, 768, view, { people, peopleH: PEOPLE_H.many, panel: 340 }).out;
      expect(r.callMaxW).toBeGreaterThanOrEqual(300);
      expect(r.callBoundRight).toBeLessThanOrEqual(1024 - 16 - 340 - 8);
      expect(r.callBoundLeft).toBeGreaterThanOrEqual(16 + people + 8 - 0.0001);
    }
  });
  it('the share stage is min(960, call max - 20): 960 at 1440x900 with no panel, narrower beside a panel', () => {
    const wide = bandScenario(1440, 900, '2d').out;
    expect(wide.shareStageW).toBe(960);
    const narrow = bandScenario(1024, 768, '2d', { panel: 340, people: 240, peopleH: PEOPLE_H.many }).out;
    expect(narrow.shareStageW).toBe(narrow.callMaxW - 20);
    expect(narrow.shareStageW).toBeLessThan(960);
  });
  it('is centred on the page when it fits, and moves off the people list when the middle is taken', () => {
    expect(bandScenario(1440, 900, '2d').out.callLeft).toBe((1440 - CALL_W) / 2);
    const b = bandScenario(1024, 768, '2d', { panel: 340, people: 240, peopleH: PEOPLE_H.many, over: { callW: 500 } }).out;
    expect(b.callLeft).toBeGreaterThanOrEqual(b.callBoundLeft);
    expect(b.callLeft + Math.min(500, b.callMaxW)).toBeLessThanOrEqual(b.callBoundRight);
  });
  it('call max height = view height - row 2 - bottom reserve - 8', () => {
    const { out } = bandScenario(1280, 720, '2d');
    expect(out.callMaxH).toBeCloseTo(720 - out.row2Top - out.bottomReserve - 8, 6);
  });
  it('music card on the left (300x460 at 1024x768): the call starts right of it and keeps at least 300 px of height', () => {
    for (const view of VIEWS) {
      const r = bandScenario(1024, 768, view, { card: { side: 'left', w: 300, h: 460 } }).out;
      expect(r.callBoundLeft).toBeGreaterThanOrEqual(16 + 300 + 8);
      expect(r.callLeft).toBeGreaterThanOrEqual(16 + 300 + 8);
      expect(r.callMaxH).toBeGreaterThanOrEqual(300);
    }
  });
  it('music card on the right: the call ends left of it', () => {
    const r = bandScenario(1280, 720, '2d', { card: { side: 'right', w: 300, h: 300 }, over: { callW: 900 } }).out;
    expect(r.callBoundRight).toBeLessThanOrEqual(1280 - 16 - 300 - 8);
    expect(r.callLeft + Math.min(900, r.callMaxW)).toBeLessThanOrEqual(1280 - 16 - 300 - 8 + 1e-6);
  });
  it('the card counts whenever it shows, whatever its height (so the bounds never follow the call)', () => {
    const tall = bandScenario(1024, 768, '2d', { card: { side: 'left', w: 300, h: 460 } }).out;
    const short = bandScenario(1024, 768, '2d', { card: { side: 'left', w: 300, h: 40 } }).out;
    expect(short.callBoundLeft).toBe(tall.callBoundLeft);
  });
  it('the people list narrows the call only where its box reaches row 2 (review N1: one flag flips it)', () => {
    const { out: short } = bandScenario(1024, 768, '2d', { peopleH: 40 });
    expect(short.callBoundLeft).toBe(16 + 8); // 16 + 40 < row 2 (68): the list ends above the call
    const { out: tall } = bandScenario(1024, 768, '2d', { peopleH: 300 });
    expect(tall.callBoundLeft).toBe(16 + 206 + 8);
  });
  it('the pills: at least 200 px at 1024 with a 261 px list, and they never overlap the people list or the view switch', () => {
    for (const view of VIEWS) for (const people of [261, 240]) {
      const { input, out } = bandScenario(1024, 768, view, { people, peopleH: PEOPLE_H.many });
      expect(out.pillsW).toBeGreaterThanOrEqual(200);
      expect(out.pillsLeft).toBeGreaterThanOrEqual(16 + people + 8);
      expect(out.pillsLeft + out.pillsW).toBeLessThanOrEqual(1024 - 16 - input.switchW - 8 + 1e-6);
    }
  });
  it('first person: pills tall enough to reach the small map stay clear of it too (a short row only needs to clear the switch)', () => {
    const minimapX = 1024 - 16 - MAP_BOX.w; // 842: the map is narrower than the switch here, so make the switch narrower than the map
    const wide = { pillsW: 700, switchW: 100 };
    const short = bandScenario(1024, 768, '3d', { over: wide }).out;
    const tall = bandScenario(1024, 768, '3d', { over: { ...wide, pillsH: 120 } }).out;
    expect(short.pillsLeft + short.pillsW).toBeLessThanOrEqual(1024 - 16 - 100 - 8 + 1e-6);
    expect(short.pillsLeft + short.pillsW).toBeGreaterThan(minimapX - 8);
    expect(tall.pillsLeft + tall.pillsW).toBeLessThanOrEqual(minimapX - 8 + 1e-6);
  });
  it('the pills are centred on the page when the middle is free and move left of the switch when it is not', () => {
    for (const view of VIEWS) expect(bandScenario(1440, 900, view).out.pillsLeft).toBe((1440 - PILLS.w) / 2);
    const { out } = bandScenario(1440, 900, '2d', { over: { switchW: 800 } });
    expect(out.pillsLeft + out.pillsW).toBe(1440 - 16 - 800 - 8);
  });
  it('never returns a negative or non-finite number (tiny windows, no room, no measurements)', () => {
    const cases: [number, number][] = [[300, 200], [500, 400], [640, 360], [1024, 768], [1920, 1080]];
    for (const [w, h] of cases) for (const view of VIEWS) for (const panel of [null, 340] as const) for (const card of [null, { side: 'left' as const, w: 300, h: 460 }, { side: 'right' as const, w: 300, h: 460 }]) {
      const { out } = bandScenario(w, h, view, { panel, card, peopleH: PEOPLE_H.many });
      for (const [key, v] of Object.entries(out)) {
        expect(Number.isFinite(v), `${w}x${h} ${view} ${key}`).toBe(true);
        expect(v, `${w}x${h} ${view} ${key}`).toBeGreaterThanOrEqual(0);
      }
      expect(out.callBoundRight).toBeGreaterThanOrEqual(out.callBoundLeft);
    }
    const bare = topBand({ viewW: 0, viewH: 0, view: '2d', mapW: 0, mapH: 0, peopleW: 0, peopleH: 0, card: null, sidePanelLeft: null, switchW: 0, barH: 0, pillsW: 0, pillsH: 0, callW: 0, chatH: 0, bottomRightH: 0, bottomCentreH: 0 });
    for (const v of Object.values(bare)) expect(v).toBeGreaterThanOrEqual(0);
  });
});

// ---- Step 2b: centreZone -----------------------------------------------------------------------------------------------

/** The centre zone fed from a topBand pass, as the zones script does (the call panel's height measured after topBand wrote its max-height). */
function centreScenario(viewW: number, viewH: number, view: '2d' | '3d', o: Parameters<typeof bandScenario>[3] & { callH?: number; bottomCentreH?: number } = {}) {
  const b = bandScenario(viewW, viewH, view, { ...o, over: { bottomCentreH: o.bottomCentreH ?? 0, ...o.over } });
  const input: CentreZoneInput = {
    viewW, viewH, peopleW: b.input.peopleW, peopleH: b.input.peopleH, card: b.input.card, sidePanelLeft: b.input.sidePanelLeft,
    row2Top: b.out.row2Top, bottomReserve: b.out.bottomReserve, callH: o.callH ?? 0,
  };
  return { band: b, input, out: centreZone(input) };
}

describe('centreZone: where the dialogs and the hint go', () => {
  it('starts under the call panel when that leaves at least CENTRE_MIN, else over it (never above row 2)', () => {
    const under = centreScenario(1280, 900, '2d', { callH: 200 });
    expect(under.out.over).toBe(false);
    expect(under.out.top).toBe(under.band.out.row2Top + 200 + 8);
    expect(under.out.height).toBeGreaterThanOrEqual(CENTRE_MIN);
    const over = centreScenario(1280, 720, '2d', { callH: 400 });
    expect(over.out.over).toBe(true);
    expect(over.out.top).toBe(Math.max(over.band.out.row2Top, 720 - over.band.out.bottomReserve - CENTRE_MIN));
  });
  it('is just under row 2 with no call, and not "over" anything', () => {
    const r = centreScenario(1280, 720, '2d', { callH: 0 });
    expect(r.out.top).toBe(r.band.out.row2Top);
    expect(r.out.over).toBe(false);
  });
  it('on a window too short for CENTRE_MIN it still returns a valid zone (no negatives, top not above row 2)', () => {
    const r = centreScenario(1024, 400, '3d', { callH: 150 });
    expect(r.out.top).toBeGreaterThanOrEqual(r.band.out.row2Top);
    for (const v of [r.out.top, r.out.left, r.out.right, r.out.width, r.out.height]) expect(v).toBeGreaterThanOrEqual(0);
  });
  it('the right bound clears the notices column (min(320, page - 32) wide) and the open side panel, at every size', () => {
    for (const [w, h] of [[1024, 768], [1280, 720], [1440, 900], [500, 700]] as const) for (const panel of [null, 340] as const) {
      const { out } = centreScenario(w, h, '2d', { panel, callH: 180 });
      expect(out.right).toBeLessThanOrEqual(w - 16 - noticesWidth(w) - 8);
      if (panel) expect(out.right).toBeLessThanOrEqual(w - 16 - panel - 8);
    }
    expect(noticesWidth(1440)).toBe(320);
    expect(noticesWidth(300)).toBe(268);
  });
  it('is the same with no notice and with three: notices are not an input, so nothing in the centre moves when one arrives (review E1)', () => {
    const calm = centreScenario(1024, 768, '2d', { callH: 180 });
    const busy = centreScenario(1024, 768, '2d', { callH: 180 });
    expect(busy.out).toEqual(calm.out);
    // and the notices stack does not reach the page-level reserves either: bottomReserve is the same with 0 and 3 notices
    expect(scenario(1024, 768, '2d', null, 3).out.bottomReserve).toBe(scenario(1024, 768, '2d', null, 0).out.bottomReserve);
  });
  it('1280 and wider with no panel: the zone keeps page-centred boxes inside it (the shop 460 wide at 410..870)', () => {
    const { out } = centreScenario(1280, 900, '2d', { callH: 0 });
    const shopLeft = centreWithin(460, 1280, out.left, out.right);
    expect(shopLeft).toBe((1280 - 460) / 2);
    expect(shopLeft + 460).toBeLessThanOrEqual(out.right);
  });
  it('a held scoreboard with a 340 px Pets panel at 1024: the board (min-width min(420px, 100%)) is inside the zone and clear of the panel', () => {
    for (const people of [206, 240]) {
      const { out } = centreScenario(1024, 768, '2d', { people, peopleH: PEOPLE_H.many, panel: 340 });
      const boardW = Math.min(420, out.width);
      const boardLeft = centreWithin(boardW, 1024, out.left, out.right);
      expect(boardLeft).toBeGreaterThanOrEqual(out.left);
      expect(boardLeft + boardW).toBeLessThanOrEqual(1024 - 16 - 340 - 8);
      expect(boardLeft).toBeGreaterThanOrEqual(16 + people + 8);
    }
  });
  it('music card on the left or right: the zone stays clear of it', () => {
    const l = centreScenario(1024, 768, '2d', { card: { side: 'left', w: 300, h: 460 } }).out;
    expect(l.left).toBeGreaterThanOrEqual(16 + 300 + 8);
    const r = centreScenario(1280, 720, '2d', { card: { side: 'right', w: 300, h: 300 } }).out;
    expect(r.right).toBeLessThanOrEqual(1280 - 16 - 300 - 8);
  });
  it('the people list narrows the zone only where it reaches the zone\'s top', () => {
    const tall = centreScenario(1280, 900, '2d', { peopleH: 700, callH: 0 }).out;
    expect(tall.left).toBe(16 + 206 + 8);
    const short = centreScenario(1280, 900, '2d', { peopleH: 40, callH: 0 }).out;
    expect(short.left).toBe(16 + 8);
  });
});

describe('centreZone: no hint of its own (the hint line is in the bottom grid)', () => {
  it('returns the dialogs\' zone only', () => {
    expect(Object.keys(centreScenario(1280, 800, '2d', { callH: 100 }).out).sort()).toEqual(['height', 'left', 'over', 'right', 'top', 'width']);
  });
  it('the bottom reserve does not follow the call\'s size', () => {
    const a = bandScenario(1280, 800, '2d', { over: { bottomCentreH: 50 } }).out.bottomReserve;
    const b = bandScenario(1280, 800, '2d', { over: { bottomCentreH: 50, callW: 900 } }).out.bottomReserve;
    expect(a).toBe(b);
  });
});

describe('topBand and centreZone: a fixed point after one pass (review E8)', () => {
  // The call panel's size follows callMaxW and its own natural size; the centre zone follows the call's height. Feeding the outputs back as the
  // next measurement must give the same outputs.
  for (const [w, h] of SIZES) for (const view of VIEWS) for (const panel of [null, 340] as const) for (const card of [null, { side: 'left' as const, w: 300, h: 300 }, { side: 'right' as const, w: 300, h: 300 }]) {
    it(`${w}x${h} ${view} panel ${panel ?? 'none'} card ${card?.side ?? 'none'}`, () => {
      const o = { panel, card: panel && card?.side === 'right' ? null : card, peopleH: PEOPLE_H.many, over: { bottomCentreH: 60 } };
      const first = bandScenario(w, h, view, o);
      const nextIn: TopBandInput = { ...first.input, callW: Math.min(CALL_W, first.out.callMaxW), pillsW: Math.min(PILLS.w, first.out.pillsW || PILLS.w) };
      const second = topBand(nextIn);
      expect(second).toEqual(first.out);
      expect(topBand({ ...nextIn, callW: Math.min(CALL_W, second.callMaxW) })).toEqual(second);
      const callH = Math.min(260, second.callMaxH);
      const zone = (r: typeof second) => centreZone({ viewW: w, viewH: h, peopleW: first.input.peopleW, peopleH: first.input.peopleH, card: first.input.card, sidePanelLeft: first.input.sidePanelLeft, row2Top: r.row2Top, bottomReserve: r.bottomReserve, callH });
      expect(zone(topBand(nextIn))).toEqual(zone(second));
    });
  }
});

// ---- Review F1: dialogs and the lock hint sit in the middle of the page --------------------------------------------------

describe('pieceLeft: the dialogs and the lock hint are centred on the page (review F1)', () => {
  it('is the page middle at 1280x720 for the 300 px desk card, with and without a call', () => {
    for (const callH of [0, 200]) {
      const { out } = centreScenario(1280, 720, '2d', { callH });
      const left = pieceLeft(300, 1280, out.left, out.right);
      expect(left).toBe(490);
      expect(left + 300 / 2).toBe(640);
    }
  });
  it('1024x768: the 460 px shop ends at the notices column (220..680) with no call and with one', () => {
    for (const callH of [0, 180]) {
      const { out } = centreScenario(1024, 768, '2d', { callH, peopleH: 40 });
      expect(out.right).toBe(1024 - 16 - noticesWidth(1024) - 8);
      expect(pieceLeft(460, 1024, out.left, out.right)).toBe(220);
      expect(pieceLeft(460, 1024, out.left, out.right) + 460).toBe(680);
    }
  });
  it('is the page middle at 1920 and 1440 too (the zone is lopsided: only its bounds matter)', () => {
    for (const w of [1440, 1920]) {
      const { out } = centreScenario(w, 900, '2d', { callH: 0 });
      expect(pieceLeft(300, w, out.left, out.right)).toBe((w - 300) / 2);
      expect(pieceLeft(460, w, out.left, out.right)).toBe((w - 460) / 2);
    }
  });
  it('the one-line lock hint is centred on the page when it fits and as near as the bounds allow when it does not', () => {
    const roomy = centreScenario(1280, 720, '3d', { callH: 0 }).out;
    expect(pieceLeft(276, 1280, roomy.left, roomy.right)).toBe(502);
    const tight = centreScenario(1024, 768, '3d', { callH: 0 }).out;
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

// FC1.2 (ui-redesign fix cycle 1, R4): the right column (notices and the side slot) ends above the hint line, the same cell the bottom band reserves.
describe('hudReserves: the right column clears the hint line (FC1.2)', () => {
  // The page has no bottom-right column any more (the Keys card is a side panel): bottomRightH is 0, the chat is at the left.
  const inputOf = (viewW: number, viewH: number, view: '2d' | '3d', over: Partial<HudReservesInput> = {}): HudReservesInput => ({
    viewW, viewH, view, mapW: MAP.w, mapH: MAP.h, peopleW: 224, switchW: SWITCH_W, barH: BAR_H,
    chatH: 0, card: null, bottomRightH: 0, bottomCentreH: 0, noticesH: 0, sideOpen: false, ...over,
  });
  // The hint line's top edge, counted from the page top: it stands over the bar, in the bottom-centre cell, 40 px high.
  const hintTop = (viewH: number) => viewH - ABOVE_BAR - HINT_LINE_H;

  for (const [w, h] of [[1024, 768], [900, 700]] as const) for (const view of VIEWS) for (const sideOpen of [false, true]) for (const n of [0, 1]) {
    it(`${w}x${h} ${view}, side panel ${sideOpen ? 'open' : 'closed'}, ${n} notices: the notices and the side slot end above the hint line's top`, () => {
      const out = hudReserves(inputOf(w, h, view, { noticesH: stack(n), sideOpen }));
      expect(h - out.noticeBottom).toBeLessThanOrEqual(hintTop(h) - 8 + 1e-6); // the notices box ends a gap over the hint line
      expect(h - out.brReserve).toBeLessThanOrEqual(hintTop(h) - 8 + 1e-6); // so does the side slot (its bottom edge)
      expect(out.slotTop + out.slotH).toBeCloseTo(h - out.brReserve, 6);
    });
  }

  it('is the same cell the bottom band reserves: with no chat and nothing at the right, the notices floor is the bottom reserve (any health box height)', () => {
    for (const bottomCentreH of [0, 60, 200, 400]) {
      const out = hudReserves(inputOf(1280, 720, '2d', { bottomCentreH }));
      expect(out.noticeBottom, `centre ${bottomCentreH}`).toBe(out.bottomReserve);
      expect(out.noticeBottom).toBe(ABOVE_BAR + HINT_LINE_H + (bottomCentreH > 0 ? 8 + bottomCentreH : 0) + 8);
    }
  });
  it('the arena health box lifts the right column with it (the column never ends under the box)', () => {
    const plain = hudReserves(inputOf(1280, 720, '2d'));
    const box = hudReserves(inputOf(1280, 720, '2d', { bottomCentreH: 100 }));
    expect(box.noticeBottom - plain.noticeBottom).toBe(100 + 8);
    expect(box.slotH).toBe(plain.slotH - 108);
  });
  it('nothing moves when a hint appears: the inputs carry no hint, and the floor is the same 48 px over the bar with or without one', () => {
    const out = hudReserves(inputOf(1280, 720, '2d'));
    expect(out.noticeBottom).toBe(ABOVE_BAR + HINT_LINE_H + 8);
    expect(out.noticeBottom).toBe(128);
  });
  it('a tall bottom-right column (none on the page now) still wins when it is taller than the hint line', () => {
    const out = hudReserves(inputOf(1280, 720, '2d', { bottomRightH: 125 }));
    expect(out.noticeBottom).toBe(ABOVE_BAR + 125 + 8);
  });

  // F3: the tightest supported size. 1280x600 first person, a side panel open and one notice (80 px).
  it('F3: 1280x600 first person, side panel open, one notice: pinned numbers; the notices win, the slot is 182 px, under SIDE_SLOT_MIN_H (200)', () => {
    const out = hudReserves(inputOf(1280, 600, '3d', { noticesH: 80, sideOpen: true }));
    expect(out.slotTop).toBe(16 + 44 + 8 + MAP_BOX.h + 8); // 202: under the switch and the small map
    expect(out.noticeBottom).toBe(ABOVE_BAR + HINT_LINE_H + 8); // 128
    expect(out.noticesMaxH).toBe(NOTICE_MIN_H); // 600 - 128 - 202 - (200 + 8) = 62 is under NOTICE_MIN_H: forced to 96
    expect(out.noticesH).toBe(80);
    expect(out.brReserve).toBe(128 + 80 + 8); // 216
    expect(out.slotH).toBe(600 - 216 - 202); // 182
    expect(out.slotH).toBeLessThan(SIDE_SLOT_MIN_H); // the notice wins; the panel scrolls in what is left
    // neither box reaches above slotTop, and the two do not overlap: the slot ends a gap over the notices box, which ends over the hint line
    const noticesTop = 600 - out.noticeBottom - out.noticesH;
    expect(noticesTop).toBeGreaterThanOrEqual(out.slotTop);
    expect(out.slotTop + out.slotH).toBeLessThanOrEqual(noticesTop - 8 + 1e-6);
    expect(600 - out.noticeBottom).toBeLessThanOrEqual(hintTop(600) - 8 + 1e-6);
  });
});
