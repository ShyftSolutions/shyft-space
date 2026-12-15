import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BAR_H, HUD_GAP, HUD_INSET, bottomCentreBounds, bottomCentreShift, callLeftNow, centreZone, hudReserves, topBand, type HudReservesInput } from '../../src/hudLayout';
import { changedEntries } from '../../src/hudZones';
import { HINT_ORDER, hintPriority, type HintId } from '../../src/hudText';

describe('changedEntries (a pass writes only what changed)', () => {
  it('returns every value the first time and nothing the second', () => {
    const last = new Map<string, string>();
    const next = { '--hud-notices-max-h': '500px', '--hud-br-reserve': '140px' };
    expect(changedEntries(last, next)).toEqual([['--hud-notices-max-h', '500px'], ['--hud-br-reserve', '140px']]);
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
  const pass = (viewW: number, peopleW: number) => {
    const input: HudReservesInput = {
      viewW, viewH: 768, view: '3d', mapW: 40, mapH: 30, peopleW,
      switchW: 190, barH: BAR_H,
      chatH: 130, card: { side: 'right', h: 160 }, bottomRightH: 120, bottomCentreH: 0, noticesH: 200, sideOpen: true,
    };
    return hudReserves(input);
  };
  for (const [w, people] of [[1024, 261], [1149, 260], [1150, 206], [1280, 206], [1440, 240]] as const) {
    it(`${w} px wide`, () => {
      const first = pass(w, people);
      expect(pass(w, people)).toEqual(first); // same measured input, same answer: the next pass has nothing to write
      expect(first.slotH).toBeGreaterThanOrEqual(200); // the side slot keeps its minimum
    });
  }
});

describe('the 2b pass settles in one step (topBand then centreZone, outputs fed back)', () => {
  for (const [w, people] of [[1024, 261], [1149, 260], [1150, 206], [1280, 206], [1440, 240]] as const) {
    it(`${w} px wide`, () => {
      const sides = { viewW: w, peopleW: people, peopleH: 200, card: { side: 'left' as const, w: 300, h: 160 }, sidePanelLeft: w - 16 - 340 };
      const base = {
        ...sides, viewH: 768, view: '3d' as const, mapW: 40, mapH: 30,
        switchW: 190, barH: BAR_H,
        pillsW: 260, pillsH: 28, callW: 466, chatH: 130, bottomRightH: 120, bottomCentreH: 40,
      };
      const first = topBand(base);
      const second = topBand({ ...base, callW: Math.min(466, first.callMaxW), pillsW: Math.min(260, first.pillsW || 260) });
      expect(second).toEqual(first);
      const c = (r: typeof first) => centreZone({ ...sides, viewH: 768, row2Top: r.row2Top, bottomReserve: r.bottomReserve, callH: Math.min(240, r.callMaxH) });
      expect(c(second)).toEqual(c(first));
      expect(first.row2Top).toBeGreaterThan(0);
    });
  }
});

describe('callLeftNow (the call panel is centred in the first frame its width changes)', () => {
  for (const [w, people] of [[1024, 261], [1280, 206], [1440, 240]] as const) {
    for (const callW of [0, 220, 466, 900, 5000]) {
      it(`${w} px wide, panel ${callW} px: same left as the last pass would write`, () => {
        const sides = { viewW: w, peopleW: people, peopleH: 200, card: { side: 'left' as const, w: 300, h: 160 }, sidePanelLeft: w - 16 - 340 };
        const input = {
          ...sides, viewH: 768, view: '3d' as const, mapW: 40, mapH: 30, switchW: 190, barH: BAR_H,
          pillsW: 260, pillsH: 28, callW: 466, chatH: 130, bottomRightH: 120, bottomCentreH: 40,
        };
        const last = topBand(input); // the last pass: its bounds and the page width are what the observer keeps
        const now = topBand({ ...input, callW }); // the next pass, were the panel this wide
        expect(callLeftNow(callW, { left: last.callBoundLeft, right: last.callBoundRight }, w)).toBe(now.callLeft);
      });
    }
  }
});

describe('the #callPanel observer in src/hudZones.ts', () => {
  const zones = fs.readFileSync(path.resolve(__dirname, '../..', 'src/hudZones.ts'), 'utf8');
  const start = zones.indexOf('function callPanelNow');
  const body = start < 0 ? '' : zones.slice(start, zones.indexOf('\n}\n', start));
  it('has its own function that writes only --hud-call-left, through written, then asks for a pass', () => {
    expect(body).not.toBe('');
    expect(body).toMatch(/callLeftNow\(/);
    expect(body).toMatch(/changedEntries\(written, \{ '--hud-call-left': px\(/);
    expect(body).toMatch(/scheduleHudLayout\(\)/);
    expect(body).not.toMatch(/--hud-centre-top/);
    expect(body.match(/--hud-[a-z-]+/g)).toEqual(['--hud-call-left']);
  });
  it('reads the width as the pass does, and does nothing without a last pass, a hidden panel or a hidden #hud', () => {
    expect(body).toMatch(/getBoundingClientRect\(\)\.width/);
    expect(body).toMatch(/!callBounds/);
    expect(body).toMatch(/hud\.hidden|hud\?\.hidden|!hud/);
    expect(body).toMatch(/panel\.hidden|!panel/);
    expect(body).toMatch(/width <= 0|!\(width > 0\)|width === 0/);
  });
  it('is hooked to a ResizeObserver of its own on #callPanel', () => {
    expect(zones).toMatch(/new ResizeObserver\(callPanelNow\)/);
  });
  it('the header says plainly that this observer writes inside its callback, and why that is safe', () => {
    const header = zones.slice(0, zones.indexOf('\nimport '));
    expect(header).not.toMatch(/nothing is written inside a callback/);
    expect(header).toMatch(/callPanelNow[\s\S]{0,400}writes inside its own callback/);
    expect(header).toMatch(/not loop|cannot loop|no loop/);
  });
  it('the pass keeps the bounds it computed for that observer', () => {
    expect(zones).toMatch(/callBounds = \{ left: band\.callBoundLeft, right: band\.callBoundRight, viewW \}/);
  });
});

describe('hintPriority (one hint at a time on the hint line)', () => {
  const none = { deskHint: false, deskCue: false, lockHint: false };
  it('is null when nothing wants to show', () => {
    expect(hintPriority(none)).toBeNull();
  });
  it('shows the one that wants to', () => {
    for (const id of HINT_ORDER) expect(hintPriority({ ...none, [id]: true })).toBe(id);
  });
  it('the desk hint beats the desk cue, and both beat "Click to look around"', () => {
    expect(hintPriority({ deskHint: true, deskCue: true, lockHint: true })).toBe('deskHint');
    expect(hintPriority({ deskHint: false, deskCue: true, lockHint: true })).toBe('deskCue');
    expect(hintPriority({ deskHint: false, deskCue: false, lockHint: true })).toBe('lockHint');
  });
  it('lists each hint once, and answers with one of them for every combination', () => {
    expect(new Set(HINT_ORDER).size).toBe(HINT_ORDER.length);
    expect(HINT_ORDER).toHaveLength(3);
    for (let m = 0; m < 8; m++) {
      const wanted: Record<HintId, boolean> = { deskHint: !!(m & 1), deskCue: !!(m & 2), lockHint: !!(m & 4) };
      const r = hintPriority(wanted);
      if (m === 0) expect(r).toBeNull();
      else expect(wanted[r as HintId]).toBe(true); // r is not null here (m > 0)
    }
  });
});

// The hint line in the page: src/main.ts asks hintPriority for the one hint to show; src/office-ui.ts writes the desk hint only when it changed.
describe('the hint line in src/main.ts and src/office-ui.ts', () => {
  const root = path.resolve(__dirname, '../..');
  const main = fs.readFileSync(path.join(root, 'src/main.ts'), 'utf8');
  const ui = fs.readFileSync(path.join(root, 'src/office-ui.ts'), 'utf8');

  it('shows the hint hintPriority picks from the three that want to, and hides the other two', () => {
    expect(main).toMatch(/hintPriority\(\{ deskHint: !!wantDeskId, deskCue: !!wantCue\.text, lockHint: wantLook \}\)/);
    expect(main).toMatch(/showDeskHint\(winner === 'deskHint' \? wantDeskId : null\)/);
    expect(main).toMatch(/winner === 'deskCue'/);
    expect(main).toMatch(/hidden !== \(winner !== 'lockHint'\)|const hide = winner !== 'lockHint'/);
  });
  it('the three callers only say what they want; none of them shows or hides a hint itself', () => {
    expect(main).not.toMatch(/showDeskHint\(mode === '3d'/);
    expect(main).not.toMatch(/\$\('lockHint'\)\.hidden = !\(/);
    expect(main).not.toMatch(/ showDeskCue\(view \?/);
    expect(main).toMatch(/wantDeskId = mode === '3d' && !deskCardOpen\(\) \? facedDesk\(\) : null/);
    expect(main).toMatch(/wantLook = mode === '3d'/);
    expect(main).toMatch(/wantCue = /);
  });
  it('writes the desk hint to the page only when its words change', () => {
    expect(ui).toMatch(/if \(text === hintShown\) return;/);
  });
  it('the hint line is in the bottom-centre cell: the zones script measures the cell without it and no longer places a look hint or writes a form', () => {
    const zones = fs.readFileSync(path.join(root, 'src/hudZones.ts'), 'utf8');
    expect(zones).toMatch(/byId\('hintLine'\)/); // its height is taken out of the bottom-centre cell
    expect(zones).not.toMatch(/lockHint|hintIn|hud-hint|hintTop|cueH|cueShows/);
  });
  it('the three hints are one element each in #hintLine, in index.html', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const line = html.slice(html.indexOf('id="hintLine"'), html.indexOf('data-hud-zone="centre"'));
    for (const id of ['deskHint', 'deskCue', 'lockHint', 'invertLook']) expect(line, id).toContain(`id="${id}"`);
    expect(html.match(/id="lockHint"/g)).toHaveLength(1);
    expect(html.match(/id="deskCue"/g)).toHaveLength(1);
  });
});

describe('the bottom-centre zone (hint line, health box) sits over the bar, not beside it (FC2.11)', () => {
  const root = path.resolve(__dirname, '../..');
  const zones = fs.readFileSync(path.join(root, 'src/hudZones.ts'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'src/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

  // The grid puts the chat column (420 px wide when the page allows) at the left inset, the zone's cell after the gap, a 0-wide third column,
  // and the zone is centred in its cell: its natural left is the cell's left plus half the room left over.
  const chatRight = (viewW: number) => HUD_INSET + Math.min(420, Math.max(260, viewW - 2 * HUD_INSET));
  const natural = (viewW: number, w: number) => {
    const cellLeft = chatRight(viewW) + HUD_GAP, cellW = viewW - HUD_INSET - cellLeft;
    return cellLeft + Math.max(0, (cellW - Math.min(w, cellW)) / 2);
  };
  const leftFor = (viewW: number, w = 452) => Math.round(natural(viewW, w)) + bottomCentreShift(w, viewW, chatRight(viewW), natural(viewW, w));

  it('the bounds are the chat column\'s right edge plus the gap, and the page inset', () => {
    expect(bottomCentreBounds(1440, 436)).toEqual({ left: 436 + HUD_GAP, right: 1440 - HUD_INSET });
  });
  it('a 452 px line is page-centred at 1920 and 1440', () => {
    expect(leftFor(1920)).toBe(734);
    expect(leftFor(1440)).toBe(494);
  });
  it('at 1280 the chat column\'s edge is the left bound (444); at 1024 and 900 the line stays inside the room right of the chat, as near the middle as it allows', () => {
    expect(leftFor(1280)).toBe(444);
    expect(leftFor(1024)).toBe(444);
    expect(leftFor(900)).toBe(444);
    for (const w of [1024, 900]) expect(leftFor(w)).toBeGreaterThanOrEqual(chatRight(w) + HUD_GAP);
  });
  it('the shift is measured from the natural place: the second pass (shift taken off, same box) is the same shift, so it writes nothing', () => {
    const n = Math.round(natural(1440, 452));
    const shift = bottomCentreShift(452, 1440, chatRight(1440), n);
    expect(shift).not.toBe(0);
    // after the write the box sits at n + shift; the pass reads that box, takes the shift it wrote off, and gets n again
    const boxLeft = n + shift;
    expect(bottomCentreShift(452, 1440, chatRight(1440), boxLeft - shift)).toBe(shift);
  });
  it('the bounds do not depend on the chat being open: only the column, not the chat\'s own height or text, is read', () => {
    expect(zones).toMatch(/gridTemplateColumns/);
  });

  it('the pass writes the zone\'s shift as --hud-bc-dx only when it changed, reads it after the property writes and takes the last shift off', () => {
    expect(zones).toMatch(/const bottomShift = new WeakMap<HTMLElement, number>\(\)/);
    const at = zones.indexOf("zone('bottom-centre')", zones.indexOf('// 4. Place the dialogs'));
    expect(at).toBeGreaterThan(zones.indexOf('for (const [k, v] of props) root.style.setProperty(k, v);'));
    const block = zones.slice(at, zones.indexOf('// Newest notice stays in view'));
    expect(block).toMatch(/bottomCentreShift\(/);
    expect(block).toMatch(/box\.left - was/);
    expect(block).toMatch(/if \(dx !== was\)/);
    expect(block).toMatch(/setProperty\('--hud-bc-dx'/);
    expect(block).toMatch(/!(\(box\.width > 0\)|box\.width)|box\.width > 0/); // an empty zone (no width) writes nothing
  });
  it('the style sheet moves the zone by it with a relative left, no size change', () => {
    const body = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].trim() === '[data-hud-zone="bottom-centre"]').map((m) => m[2]).join(';');
    expect(body).toMatch(/position\s*:\s*relative/);
    expect(body).toMatch(/left\s*:\s*var\(--hud-bc-dx,\s*0px\)/);
  });
  it('the header comment lists the zone\'s shift as a write that moves a piece without resizing it', () => {
    expect(zones.slice(0, zones.indexOf('import ')).replace(/\s+/g, ' ')).toMatch(/bottom-centre zone[^.]*(shift|moved)/i);
  });
});
