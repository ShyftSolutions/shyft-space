import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PAGE_STATE_TEXT, wholeLine, chipRungs, firstFitting, focusAfterCancel, hourOffsets, joinBookings, pageState, restStaysLine, rowBlocks, scrollForColumn, stopLine, whoLineText, windowPlace } from '../../src/reservations/panel';
import { daySlots, fullLabel, glanceWords, hourLabel, shortRange, spanLabel } from '../../src/reservations/time';
import { HOUR, glance, type Booking } from '../../shared/reservations';
import { contrast } from '../../shared/themes';

describe('no notes', () => {
  it('the panel has no text field, text area or note anywhere (only buttons and the two selects of the booking window)', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../../src/reservations/panel.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(src).not.toMatch(/createElement\('(input|textarea)'|el\('(input|textarea)'/);
    expect(src).not.toMatch(/contentEditable/i);
    expect(src).not.toMatch(/\bnote\b|description/i);
  });
});

describe('the board on the page (read from the sources)', () => {
  const root = path.resolve(__dirname, '../..');
  const css = fs.readFileSync(path.join(root, 'src/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const main = fs.readFileSync(path.join(root, 'src/main.ts'), 'utf8');
  const rule = (sel: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].trim() === sel).map((m) => m[2]).join(';');

  it('is anchored on all four sides: 22 px from the window\'s edges (at most 1800 wide, centred), under the call panel, 12 px over the bar', () => {
    const body = rule('#reservePanel');
    expect(body).toMatch(/position\s*:\s*fixed/);
    expect(body).toMatch(/top\s*:\s*calc\(var\(--hud-centre-top[^)]*\)\s*\+\s*4px\)/);
    expect(body).toMatch(/bottom\s*:\s*calc\(16px\s*\+\s*var\(--bar-h\)\s*\+\s*12px\)/);
    expect(body).toMatch(/left\s*:\s*max\(22px,\s*calc\(50%\s*-\s*900px\)\)/);
    expect(body).toMatch(/right\s*:\s*max\(22px,\s*calc\(50%\s*-\s*900px\)\)/);
    expect(body).not.toMatch(/(^|[;\s])(height|width)\s*:/); // its size comes from its four edges, never from its content
  });

  it('has one header row, the day strip on the nav row, and rows that share the grid height (36 px at least)', () => {
    const src = fs.readFileSync(path.join(root, 'src/reservations/panel.ts'), 'utf8');
    expect(src).not.toContain("'rvBands'");
    expect(src).toMatch(/this\.nav\.replaceChildren\([^)]*this\.strip/);
    expect(src).toContain('const MIN_ROW_H = 36;');
  });

  it('an open chat lies over the board', () => {
    expect(css).toMatch(/:root:has\(#reservePanel:not\(\[hidden\]\)\) #chat\[data-open="true"\]\s*\{\s*z-index:\s*var\(--z-join\)/);
  });

  it('Esc closes an open chat before the board, and closing the chat gives the focus back to the board', () => {
    expect(main.indexOf('chatOpen && reservations.isOpen')).toBeGreaterThan(-1);
    expect(main.indexOf('chatOpen && reservations.isOpen')).toBeLessThan(main.indexOf('hudPanels.escapeCentre()'));
    expect(main).toContain('reservations.focusBack()');
  });
});


describe('the board has no copy of its own, no seed and no storage (the server holds the bookings)', () => {
  const dir = path.resolve(__dirname, '../../src/reservations');
  it('reads no localStorage, listens for no storage event, and has no sample bookings or owner key', () => {
    for (const file of fs.readdirSync(dir)) {
      const src = fs.readFileSync(path.join(dir, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(src, file).not.toMatch(/localStorage|sessionStorage|'storage'|seedBookings|ownerKey|STORAGE_KEY/);
    }
  });
  it('the panel takes its list, its apps and its clock from the client, and books and cancels only through it', () => {
    const src = fs.readFileSync(path.join(dir, 'panel.ts'), 'utf8');
    expect(src).toContain('this.client.book(');
    expect(src).toContain('this.client.cancel(');
    expect(src).not.toMatch(/Date\.now\(\)|\bAPPS\b/);
  });
});

describe('guests and a read-only board (the page only words it; the server refuses the request as well)', () => {
  it('the who line tells a guest to join with a name, and a read-only board that nothing can change', () => {
    expect(whoLineText(null, false, 'UTC (UTC)')).toBe('Join with your name to book · times in your time zone: UTC (UTC)');
    expect(whoLineText('Jesse', true, 'UTC (UTC)')).toBe("Bookings can't be changed on this server right now · times in your time zone: UTC (UTC)");
    expect(whoLineText('Jesse', false, 'UTC (UTC)')).toBe('Booking as Jesse · times in your time zone: UTC (UTC)');
  });
  it('a free hour opens the booking pop only when the client can book (a click, a drag and Enter all ask first)', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../src/reservations/panel.ts'), 'utf8');
    const asked = src.match(/this\.cannotBook\(\)/g) ?? [];
    expect(asked.length).toBeGreaterThanOrEqual(2); // pointer down (so a drag never starts) and Enter
    expect(src).toContain('if (this.client.canBook) return false;');
    expect(src).toMatch(/if \(this\.cannotBook\(\)\) return;\n\s+const row = Number\(c\.dataset\.row\);/); // before a drag starts
    expect(src).toMatch(/if \(!this\.client\.canBook\) return \{ code: this\.client\.me === null \? 'guest' : 'read-only' \}/); // and the pop's own check
  });
});

describe('the words that fit', () => {
  it('takes the first wording that fits, and the shortest when none does', () => {
    const words = ['Jordan until tomorrow 8 AM', 'Jordan until Tue 8 AM', 'Jordan until 8 AM'];
    expect(firstFitting(words, () => true)).toBe(words[0]);
    expect(firstFitting(words, (t) => t.length <= 21)).toBe(words[1]);
    expect(firstFitting(words, () => false)).toBe(words[2]);
    expect(firstFitting([], () => true)).toBe('');
  });
});

describe('focus after a cancel from Mine', () => {
  const keys = ['cancel-a', 'cancel-b', 'cancel-c'];
  it('goes to the next row, else the one above, else nowhere (the grid)', () => {
    expect(focusAfterCancel(keys, 'cancel-a')).toBe('cancel-b');
    expect(focusAfterCancel(keys, 'cancel-b')).toBe('cancel-c');
    expect(focusAfterCancel(keys, 'cancel-c')).toBe('cancel-b');
    expect(focusAfterCancel(['cancel-a'], 'cancel-a')).toBeNull();
    expect(focusAfterCancel([], 'cancel-a')).toBeNull();
  });
  it('still picks a row when the cancelled one is not listed', () => {
    expect(focusAfterCancel(['cancel-x'], 'cancel-a')).toBe('cancel-x');
  });
});

describe('chip rungs', () => {
  it('keep the name first, then say "Busy" with the same time', () => {
    const rungs = chipRungs(['Jordan until tomorrow 8 AM', 'Jordan until Tue 8 AM', 'Busy until Tue 8 AM'], 'Jordan');
    expect(rungs).toEqual([
      { name: 'Jordan', rest: ' until tomorrow 8 AM' },
      { name: 'Jordan', rest: ' until Tue 8 AM' },
      { name: 'Busy', rest: ' until Tue 8 AM' },
    ]);
  });
  it('a name that starts like the Busy wording is still told apart', () => {
    expect(chipRungs(['B until 3 PM', 'Busy until 3 PM'], 'B')).toEqual([{ name: 'B', rest: ' until 3 PM' }, { name: 'Busy', rest: ' until 3 PM' }]);
  });
});

// The board page's mode and the link out of the office (read from the sources: the panel needs a document and the tests run in node).
describe('the board page mode of the panel', () => {
  const root = path.resolve(__dirname, '../..');
  const panel = fs.readFileSync(path.join(root, 'src/reservations/panel.ts'), 'utf8');
  const code = panel.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const css = fs.readFileSync(path.join(root, 'src/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

  it('has three states from the client: connecting until the first welcome, off after a welcome without the board, on with it', () => {
    expect(pageState(false, false)).toBe('connecting');
    expect(pageState(false, true)).toBe('off');
    expect(pageState(true, true)).toBe('on');
    expect(pageState(true, false)).toBe('on'); // the board itself is the proof of a welcome
    expect(PAGE_STATE_TEXT.connecting).toBe('Connecting…');
    expect(PAGE_STATE_TEXT.off).toBe('The reservation board is turned off.');
  });

  it('reaches off -> on and on -> off without a reload: every client change goes through syncPage, which opens and stops the board', () => {
    expect(code).toMatch(/refresh\(\): void \{\s*if \(this\.page\) return this\.syncPage\(\);/);
    const sync = code.slice(code.indexOf('private syncPage'));
    expect(sync).toMatch(/pageState\(this\.client\.enabled, this\.hooks\.welcomed\?\.\(\) \?\? true\)/);
    expect(sync).toMatch(/state !== 'on'\) \{[^}]*this\.shut\(\);/); // not "on": the board stops
    expect(sync).toMatch(/else this\.open\(false\)/); // on again: it opens
    expect(code).toMatch(/if \(this\.page\) \{\s*this\.syncPage\(\);\s*return;/); // and shows "Connecting…" from construction
  });

  it('has no × and cannot be closed: close() does nothing in page mode, and the off branch uses the private stop, not close()', () => {
    expect(code).toMatch(/if \(!this\.page\) \{\s*const close = btn\('rvClose'/);
    expect(code).toMatch(/close\(\): void \{\s*if \(this\.page \|\| !this\.open_\) return;/);
    const sync = code.slice(code.indexOf('private syncPage'), code.indexOf('toggle('));
    expect(sync).not.toMatch(/this\.close\(\)/);
  });

  it('does not ask the hud: no side-panel check, no centre toggling, no bar button, in page mode', () => {
    expect(code).toMatch(/if \(!this\.page\) \{\s*if \(!hudPanels\.canOpen\('keys'\)\) return false;/);
    expect(code).toMatch(/if \(!this\.page\) hudPanels\.setCentre\('reservations', true\)/);
    expect(code).toMatch(/this\.hooks\.opener\?\.setAttribute/);
    expect(code).toMatch(/this\.hooks\.onOpen\?\.\(\)/);
    const ctor = code.slice(code.indexOf('constructor(private root'), code.indexOf('/** Office time'));
    expect(ctor.indexOf('return;')).toBeLessThan(ctor.indexOf('hudPanels.registerCentre'));
  });

  it('Esc closes only an open pop (the one Escape branch is the pop\'s), and the page has no centre-dialog Esc', () => {
    const keys = code.slice(code.indexOf('private onKey'));
    expect(keys.match(/'Escape'/g)).toHaveLength(1);
    expect(keys).toMatch(/e\.key === 'Escape' && this\.pop/);
  });

  it('puts one header link on both boards, made with at(): the office\'s opens /reservations in a new tab, the page\'s goes back to /', () => {
    expect(code).toContain("this.page ? 'Open the office' : 'Open as its own page'");
    expect(code).toContain("link.href = at(this.page ? '/' : '/reservations');");
    expect(code).toMatch(/if \(!this\.page\) \{\s*link\.target = '_blank';\s*link\.rel = 'noopener';/);
    expect(code).toMatch(/import \{ at \} from '\.\.\/base'/);
    expect(code).toMatch(/this\.head\.append\(title, this\.msg, this\.whoLine, link\)/);
  });

  it('keeps the link keyboard reachable: a real anchor with an address, and Enter is only prevented on a grid cell', () => {
    expect(code).toMatch(/el\('a', 'rvLink'/);
    expect(code).not.toMatch(/rvLink[^;]*tabIndex\s*=\s*-1/);
    const keys = code.slice(code.indexOf('private onKey'));
    const guard = keys.indexOf("if (!c || this.pop?.kind === 'cancel') return;");
    expect(guard).toBeGreaterThan(-1);
    // every preventDefault for Enter/Space comes after the "is it a cell" guard, so the browser's own Enter on the link still runs
    expect(keys.indexOf("case 'Enter'")).toBeGreaterThan(guard);
    expect(keys.slice(0, guard)).not.toMatch(/preventDefault\(\)[^]*'Enter'/);
    expect(keys.slice(0, guard).match(/preventDefault/g)).toHaveLength(1); // the pop's Esc only
    expect(css).toMatch(/#reservePanel \.rvLink:focus-visible\s*\{[^}]*outline/);
  });

  it('puts the board in the window on the page: in the flow between 16 px margins, with no hud sizes', () => {
    const rule = (sel: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].trim() === sel).map((m) => m[2]).join(';');
    expect(rule('body.rv-page')).toMatch(/padding\s*:\s*16px/);
    const panelRule = rule('body.rv-page #reservePanel');
    expect(panelRule).toMatch(/position\s*:\s*relative/);
    expect(panelRule).toMatch(/flex\s*:\s*1 1 auto/);
    expect(panelRule).not.toMatch(/--hud-/);
  });
});

describe('the words on a busy chip keep their space', () => {
  const css = fs.readFileSync(path.resolve(__dirname, '../../src/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('the time keeps its leading space: the first line is a flex row, which would drop it ("Jesseuntil 4 PM")', () => {
    expect(chipRungs(['Jesse until 4 PM', 'Busy until 4 PM'], 'Jesse').map((r) => r.rest)).toEqual([' until 4 PM', ' until 4 PM']);
    expect(/#reservePanel \.rvChipTime\s*\{([^}]*)\}/.exec(css)?.[1]).toMatch(/white-space\s*:\s*pre\b/);
  });
});

describe('booking blocks (one block for the whole booking, in the columns of the grid)', () => {
  const slots = daySlots(new Date(2026, 11, 22).getTime(), 2); // Tue Dec 22 and Wed Dec 23
  const n = slots.length;
  const book = (id: string, col: number, hours: number, owner = 'me', app = 'box'): Booking => ({ id, app, owner, name: owner === 'me' ? 'Sanjay' : 'Jesse', start: slots[0] + col * HOUR, hours });
  const early = slots[0] - 6 * HOUR;
  const blocks = (list: Booking[], now = slots[9]) => rowBlocks(list, 'box', slots, 'me', now);

  it('spans its columns, says "You" for mine and the name for others, and gives the hours under it', () => {
    const [mine, other] = blocks([book('a', 9, 7), book('b', 18, 2, 'j')]);
    expect(mine).toMatchObject({ id: 'a', from: 9, to: 16, mine: true, name: 'You', hours: `${hourLabel(slots[9])} – ${hourLabel(slots[16])}` });
    expect(other).toMatchObject({ id: 'b', from: 18, to: 20, mine: false, name: 'Jesse', hours: `${hourLabel(slots[18])} – ${hourLabel(slots[20])}` });
  });

  it('a booking that began before the first column starts at column 0 and says only until when ("6 PM – 12 PM" looks backwards)', () => {
    const [b] = blocks([{ ...book('a', 0, 18), start: early }]);
    expect(b).toMatchObject({ from: 0, to: 12, hours: `until ${hourLabel(slots[12])}` });
    expect(blocks([book('a', 0, 3)])[0].hours).toBe(`${hourLabel(slots[0])} – ${hourLabel(slots[3])}`); // starting on the first column is not before it
  });

  it('a booking that ends after the last column stops at the last column', () => {
    expect(blocks([book('a', n - 2, 5)])[0]).toMatchObject({ from: n - 2, to: n });
  });

  it('a 1-hour booking gives its hours compactly; a one-column sliver of a longer one the name only', () => {
    expect(blocks([book('a', 10, 1)])[0]).toMatchObject({ from: 10, to: 11, hours: shortRange(slots[10], slots[11]) });
    expect(blocks([{ ...book('a', 0, 7), start: early }])[0]).toMatchObject({ from: 0, to: 1, hours: '' });
    expect(blocks([book('a', n - 1, 3)])[0]).toMatchObject({ from: n - 1, to: n, hours: '' });
  });

  it('knows where each hour of a box starts, day columns included', () => {
    expect(hourOffsets(slots, 22, 26)).toEqual([{ at: 0, wide: 0 }, { at: 1, wide: 0 }, { at: 2, wide: 0 }, { at: 3, wide: 1 }, { at: 4, wide: 1 }]);
    expect(hourOffsets(slots, 0, 1)).toEqual([{ at: 0, wide: 0 }, { at: 1, wide: 1 }]);
  });

  it('back-to-back bookings of the same person are one block with the whole hours', () => {
    const [b, ...rest] = blocks([book('b', 11, 2), book('a', 9, 2)]);
    expect(rest).toEqual([]);
    expect(b).toMatchObject({ id: 'a', from: 9, to: 13, hours: `${hourLabel(slots[9])} – ${hourLabel(slots[13])}` });
    expect(b.parts).toEqual([{ id: 'a', at: 0, n: 2, wideAt: 0, wide: 0 }, { id: 'b', at: 2, n: 2, wideAt: 0, wide: 0 }]);
  });

  it('a joined run that began before the first column says until when, and knows where each part lies', () => {
    const [b] = blocks([{ ...book('a', 0, 6), start: early }, book('b', 0, 2), book('c', 22, 3, 'j')]);
    expect(b).toMatchObject({ from: 0, to: 2, hours: `until ${hourLabel(slots[2])}` });
    expect(b.parts).toEqual([{ id: 'b', at: 0, n: 2, wideAt: 0, wide: 1 }]); // the part that ended before the first column has no hour to light
    expect(blocks([book('c', 22, 3, 'j'), book('d', 25, 1, 'j')])[0].parts).toEqual([{ id: 'c', at: 0, n: 3, wideAt: 0, wide: 1 }, { id: 'd', at: 3, n: 1, wideAt: 1, wide: 0 }]);
  });

  it('leaves out other apps and bookings outside the columns', () => {
    expect(blocks([book('a', 9, 2, 'me', 'other'), book('b', n, 2), { ...book('c', 0, 6), start: early }])).toEqual([]);
    expect(rowBlocks([book('a', 9, 2)], 'box', [], 'me', 0)).toEqual([]);
  });

  it('counts the wider day columns it covers (the first column and each midnight), so its width matches the grid', () => {
    expect(blocks([book('a', 9, 2)])[0].wide).toBe(0);
    expect(blocks([{ ...book('a', 0, 18), start: early }])[0].wide).toBe(1);
    expect(blocks([book('a', 23, 2)])[0].wide).toBe(1);
    expect(blocks([book('a', 22, 2)])[0].wide).toBe(0); // ends at midnight: the day column is the next one
  });

  it('is done once it has ended, not while it is running', () => {
    expect(blocks([book('a', 7, 2)], slots[9])[0].done).toBe(true);
    expect(blocks([book('a', 7, 3)], slots[9])[0].done).toBe(false);
  });
});

describe('the look of the booking blocks (read from the sources)', () => {
  const root = path.resolve(__dirname, '../..');
  const css = fs.readFileSync(path.join(root, 'src/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const panel = fs.readFileSync(path.join(root, 'src/reservations/panel.ts'), 'utf8');
  const rule = (sel: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].trim() === sel).map((m) => m[2]).join(';');
  const token = (name: string) => new RegExp(`${name}\\s*:\\s*(#[0-9a-fA-F]{6})\\s*;`).exec(css)?.[1] ?? `no ${name}`;
  // the empty grid: the free cell's white wash over the grid's own ink
  const wash = Number(/rgba\(255, 255, 255, ([0-9.]+)\)/.exec(rule('#reservePanel .rvCell.free'))?.[1]);
  const over = (top: string, under: string, a: number) =>
    '#' + [1, 3, 5].map((i) => Math.round(parseInt(top.slice(i, i + 2), 16) * a + parseInt(under.slice(i, i + 2), 16) * (1 - a)).toString(16).padStart(2, '0')).join('');

  it('every block stands out from the grid (3:1 by fill or edge) with white text at 4.5:1 on its fill', () => {
    const grid = over('#ffffff', token('--ink'), wash);
    expect(rule('#reservePanel .rvBlock')).toMatch(/background\s*:\s*var\(--accent\)/);
    expect(rule('#reservePanel .rvBlock')).toMatch(/border\s*:\s*2px solid var\(--accent-soft\)/);
    expect(rule('#reservePanel .rvBlock')).toMatch(/color\s*:\s*#fff/);
    expect(rule('#reservePanel .rvBlock.other')).toMatch(/background\s*:\s*var\(--slate\)/);
    expect(rule('#reservePanel .rvBlock.other')).toMatch(/border-color\s*:\s*var\(--slate-edge\)/);
    for (const [fill, edge] of [['--accent', '--accent-soft'], ['--slate', '--slate-edge']]) {
      expect(Math.max(contrast(token(fill), grid), contrast(token(edge), grid)), `${fill} on the grid`).toBeGreaterThanOrEqual(3);
      expect(contrast('#ffffff', token(fill)), `text on ${fill}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  // the block's space above and below in a row `rh` high, from the rule on the cell
  const inset = (rh: number) => {
    const m = /--block-inset\s*:\s*max\((\d+)px, calc\(\(var\(--rh\) - (\d+)px\) \* ([0-9.]+)\)\)/.exec(rule('#reservePanel .rvCell'));
    return Math.max(Number(m?.[1]), (rh - Number(m?.[2])) * Number(m?.[3]));
  };
  const lowest = Number(/MIN_ROW_H = (\d+)/.exec(panel)?.[1]);
  const height = (rh: number) => rh - 1 - 2 * inset(rh); // 1: the row's own line

  it('is flatter than its row, more so in a tall one, while the lowest row keeps 2 px', () => {
    expect(inset(lowest)).toBe(2);
    expect(Math.abs(height(88) - 70)).toBeLessThanOrEqual(1);
    expect(inset(312)).toBeGreaterThan(inset(88));
    expect(rule('#reservePanel .rvBlock')).toMatch(/top\s*:\s*var\(--block-inset\); bottom\s*:\s*var\(--block-inset\)/);
    expect(rule('#reservePanel .rvCell')).toMatch(/(^|[;\s])height\s*:\s*var\(--rh\)/); // the cell, and so the click, keeps the whole row
  });

  it('lines the focus ring of a booked hour up with the block', () => {
    expect(rule('#reservePanel .rvCell.booked:focus-visible::after')).toMatch(/inset\s*:\s*var\(--block-inset\) 0/);
  });

  it('fits its two lines inside the lowest row (36 px)', () => {
    const lineBox = (sel: string) => {
      const m = /font\s*:\s*\d+ ([0-9.]+)px\/([0-9.]+)/.exec(rule(sel));
      return Number(m?.[1]) * Number(m?.[2]);
    };
    const edge = Number(/border\s*:\s*(\d+)px/.exec(rule('#reservePanel .rvBlock'))?.[1]);
    expect(lineBox('#reservePanel .rvName') + lineBox('#reservePanel .rvWhen')).toBeLessThanOrEqual(height(lowest) - 2 * edge + 0.1);
  });

  it('dims a finished block lightly, with no filter (a filter would trap the text under the focus ring)', () => {
    const shade = Number(/inset 0 0 0 100vmax rgba\(0, 0, 0, ([0-9.]+)\)/.exec(rule('#reservePanel .rvBlock.done, #reservePanel .rvBlock.done > :not(.rvLit, .rvGuides)'))?.[1]);
    const edgeKeeps = (sel: string) => Number(/color-mix\(in srgb, var\(--[a-z-]+\) ([0-9]+)%, var\(--ink\)\)/.exec(rule(sel))?.[1]) / 100;
    const grid = over('#ffffff', token('--ink'), wash);
    expect(shade).toBeGreaterThan(0);
    for (const [fill, edge, sel] of [['--accent', '--accent-soft', '#reservePanel .rvBlock.done'], ['--slate', '--slate-edge', '#reservePanel .rvBlock.other.done']]) {
      expect(contrast('#ffffff', over('#000000', token(fill), shade)), `text on ${fill}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(over(token(edge), token('--ink'), edgeKeeps(sel)), grid), `${edge} on the grid`).toBeGreaterThanOrEqual(3);
    }
    expect(css).not.toMatch(/\.rv(Block|Name|When)[^{}]*\{[^}]*(filter|opacity)\s*:/);
  });

  it('is one element that lets the pointer through to the cells, with no hour lines through it', () => {
    expect(rule('#reservePanel .rvBlock')).toMatch(/position\s*:\s*absolute/);
    expect(rule('#reservePanel .rvBlock')).toMatch(/pointer-events\s*:\s*none/);
    expect(rule('#reservePanel .rvBlock')).not.toMatch(/overflow|z-index|opacity/); // any of these breaks the sticky name or the stacking
    expect(rule('#reservePanel .rvCell.joined')).toMatch(/border-right-color\s*:\s*transparent/);
    expect(rule('#reservePanel .rvCell.cont.dayStart')).toMatch(/border-left-color\s*:\s*transparent/);
    expect(css).not.toMatch(/\.rvCell\.(mine|other)[^{]*\{[^}]*background/);
    expect(css).not.toMatch(/\.rvCell\.past\s*\{/); // a running booking is never dimmed through its cells
    expect(panel).toMatch(/block\.setAttribute\('aria-hidden', 'true'\)/); // the cells keep the spoken words
  });

  it('keeps the name and the hours beside the app column, each on its own, over the "now" line', () => {
    const line = rule('#reservePanel .rvName, #reservePanel .rvWhen');
    expect(line).toMatch(/position\s*:\s*sticky/);
    expect(line).toMatch(/left\s*:\s*116px/);
    expect(line).toMatch(/width\s*:\s*max-content/); // as short as its own words, so a short name stays until the block is nearly gone
    expect(line).toMatch(/background\s*:\s*inherit/); // solid behind the words, so the line never shows between letters
    expect(line).toMatch(/z-index\s*:\s*var\(--z-overlay\)/);
    expect(panel + css).not.toContain('rvLabel');
    expect(rule('#reservePanel .rvNowLine')).toMatch(/z-index\s*:\s*var\(--z-world\)/);
    expect(rule('#reservePanel .rvH')).toMatch(/z-index\s*:\s*var\(--z-side\)/); // the hour row stays above the names
  });

  it('draws the focus ring of a booked hour over the block but behind its words', () => {
    const ring = rule('#reservePanel .rvCell.booked:focus-visible::after');
    expect(ring).toMatch(/z-index\s*:\s*var\(--z-world\)/);
    expect(ring).toMatch(/border\s*:\s*2px solid #fff/);
  });

  it('lights the part of my box that a click would cancel (the whole of a single booking), with white text at 4.5:1', () => {
    const lit = rule('#reservePanel .rvLit');
    const a = Number(/rgba\(255, 255, 255, ([0-9.]+)\)/.exec(lit)?.[1]);
    const lifted = over('#ffffff', token('--accent'), a);
    expect(contrast('#ffffff', lifted)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(lifted, token('--accent'))).toBeGreaterThanOrEqual(1.2); // seen to change
    expect(lit).toMatch(/clip-path\s*:\s*inset\(/);
    expect(lit).toMatch(/display\s*:\s*none/);
    expect(rule('#reservePanel .rvLit.on')).toMatch(/display\s*:\s*block/);
    expect(css + panel).not.toContain('accent-hover');
    const method = (name: string) => new RegExp(`\\n  private ${name}\\([^]*?\\n  }\\n`).exec(panel)?.[0] ?? '';
    expect(method('onHover')).toMatch(/this\.hoverBlock\(c\)/);
    expect(method('hoverBlock')).toMatch(/dataset\.state === 'mine'/);
    expect(method('hoverBlock')).toMatch(/classList\.remove\('on'\)[^]*classList\.add\('on'\)/);
    expect(panel).toMatch(/'pointerleave', \(\) => \{\s*this\.hoverBlock\(null\);/);
    expect(method('renderGrid')).toMatch(/this\.hoverBlock\(null\)/); // a redraw starts with none lit
  });
});

describe('scrolling to an hour', () => {
  it('leaves the whole column before it in view, whatever that column is wide', () => {
    const columns = [78, 66, 66, 78, 66].reduce<{ offsetLeft: number; offsetWidth: number }[]>(
      (out, w) => [...out, { offsetLeft: out.length ? out[out.length - 1].offsetLeft + out[out.length - 1].offsetWidth : 112, offsetWidth: w }], []);
    expect(scrollForColumn(columns, 4)).toBe(78 + 66 + 66); // the wide column before stays whole
    expect(scrollForColumn(columns, 3)).toBe(78 + 66);
    expect(scrollForColumn(columns, 1)).toBe(0);
    expect(scrollForColumn(columns, 0)).toBe(0);
  });
});

describe('a tidy board (read from the sources)', () => {
  const root = path.resolve(__dirname, '../..');
  const css = fs.readFileSync(path.join(root, 'src/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const panel = fs.readFileSync(path.join(root, 'src/reservations/panel.ts'), 'utf8');
  const rule = (sel: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].trim() === sel).map((m) => m[2]).join(';');
  const alpha = (text: string) => Number(/rgba\(255, 255, 255, ([0-9.]+)\)/.exec(text)?.[1]);
  const px = (name: string) => Number(new RegExp(`${name}\\s*:\\s*(\\d+)px`).exec(rule('#reservePanel'))?.[1]);

  it('does not write "Today" a third time beside the date', () => {
    expect(panel + css).not.toContain('rvTodayTag');
  });

  it('gives the "you have a booking" dot its own place in every day pill, off the words', () => {
    expect(panel).toMatch(/el\('span', mineDays\.has\(d\) \? 'rvPillDot on' : 'rvPillDot'\)/);
    expect(rule('#reservePanel .rvPillDot')).not.toMatch(/position\s*:\s*absolute/);
    expect(rule('#reservePanel .rvPillDot')).not.toMatch(/background/);
    expect(rule('#reservePanel .rvPillDot.on')).toMatch(/background\s*:\s*var\(--accent-soft\)/);
  });

  it('has hour columns of 66 px, and more room (78 px) for the ones that name a day; the grid and blocks count them', () => {
    expect(px('--cw')).toBe(66);
    expect(px('--dw')).toBe(78);
    expect(rule('#reservePanel .rvH.dayCol')).toMatch(/width\s*:\s*var\(--dw\)[^]*min-width\s*:\s*var\(--dw\)/);
    expect(rule('#reservePanel .rvGrid')).toContain('var(--days, 0) * (var(--dw) - var(--cw))');
    expect(rule('#reservePanel .rvBlock')).toContain('var(--wide, 0) * (var(--dw) - var(--cw))');
    expect(panel).toMatch(/setProperty\('--days'/);
    expect(panel).toMatch(/setProperty\('--wide'/);
  });

  it('dims past hours quietly instead of cutting a black column', () => {
    const past = rule('#reservePanel .rvCell.free.past');
    expect(past).not.toMatch(/opacity|transparent/);
    expect(alpha(past)).toBeGreaterThanOrEqual(0.03); // only slightly dimmer than a free hour
    expect(alpha(past)).toBeLessThan(alpha(rule('#reservePanel .rvCell.free')));
  });

  it('draws the row lines clearer than the column lines', () => {
    for (const sel of ['#reservePanel .rvCell', '#reservePanel .rvApp']) {
      expect(alpha(/border-bottom[^;]*/.exec(rule(sel))?.[0] ?? ''), sel).toBeGreaterThan(0.08);
    }
  });

  it('fills the whole square of a hovered free hour with a dashed "+" and the time it would book', () => {
    expect(css).not.toMatch(/\.rvCell\.free[^{},]*:hover\s*[,{]/);
    const hover = rule('#reservePanel .rvCell.free:not(.past):not(.sel):hover::after');
    expect(hover).toMatch(/content\s*:\s*'\+\\A' attr\(data-hour\)/);
    expect(hover).toMatch(/white-space\s*:\s*pre/);
    expect(hover).toMatch(/inset\s*:\s*2px;/); // the whole row height, not the booking boxes'
    expect(hover).toMatch(/border\s*:\s*1px dashed var\(--accent-soft\)/);
    expect(hover).toMatch(/pointer-events\s*:\s*none/);
    expect(hover).not.toMatch(/background/);
    const m = /font\s*:\s*\d+ ([0-9.]+)px\/([0-9.]+)/.exec(hover);
    expect(2 * Number(m?.[1]) * Number(m?.[2])).toBeLessThanOrEqual(36 - 1 - 2 * 2 - 2 * 1); // two lines in the lowest row
    expect(panel).toMatch(/td\.dataset\.hour = shortRange\(s, s \+ HOUR\)/);
  });
});

describe('touching bookings of one person are drawn as one (the saved bookings stay as they are)', () => {
  const day = new Date(2026, 11, 22).getTime();
  const slots = daySlots(day, 2);
  const now = slots[9];
  const book = (id: string, col: number, hours: number, owner = 'c', app = 'box', name = 'Christopher'): Booking => ({ id, app, owner, name, start: slots[col], hours });
  const spans = (list: Booking[]) => joinBookings(list).map((j) => [j.app, j.start, j.hours, j.parts.map((p) => p.id).join('+')]);

  it('joins two or three in a row, whatever order they come in, and leaves the list it was given alone', () => {
    expect(spans([book('b', 12, 3), book('a', 11, 1)])).toEqual([['box', slots[11], 4, 'a+b']]);
    const list = [book('a', 9, 1), book('c', 12, 2), book('b', 10, 2)];
    expect(spans(list)).toEqual([['box', slots[9], 5, 'a+b+c']]);
    expect(list.map((b) => [b.id, b.hours])).toEqual([['a', 1], ['c', 2], ['b', 2]]);
  });

  it('keeps apart another owner with the same name, another name, a gap, and another app', () => {
    expect(spans([book('a', 11, 1), book('b', 12, 1, 'other-c')])).toHaveLength(2);
    expect(spans([book('a', 11, 1), book('b', 12, 1, 'c', 'box', 'Chris')])).toHaveLength(2);
    expect(spans([book('a', 11, 1), book('b', 13, 1)])).toHaveLength(2);
    expect(spans([book('a', 11, 1), book('b', 12, 1, 'c', 'shredder')])).toHaveLength(2);
    expect(spans([book('a', 11, 1), book('x', 12, 1, 'j'), book('b', 13, 1)])).toHaveLength(3);
  });

  it('gives the top card the end of the whole run', () => {
    const list = [book('a', 9, 3), book('b', 12, 3)];
    expect(glanceWords(glance(list, 'box', now), now).main[0]).toBe(`Christopher until ${hourLabel(slots[12])}`);
    const words = glanceWords(glance(joinBookings(list), 'box', now), now);
    expect(words.main[0]).toBe(`Christopher until ${hourLabel(slots[15])}`);
    expect(words.sub[0]).toBe(`Free at ${hourLabel(slots[15])}`);
    const src = fs.readFileSync(path.resolve(__dirname, '../../src/reservations/panel.ts'), 'utf8');
    expect(src).toMatch(/glance\(runs, a\.id, now\)/);
  });

  it('says what stays booked when one booking of a longer box is cancelled, and nothing for a single one', () => {
    const list = [book('a', 11, 1), book('b', 12, 3), book('c', 15, 1)];
    const range = (x: number, y: number) => `${hourLabel(slots[x])} – ${hourLabel(slots[y])}`;
    expect(restStaysLine(list, 'a', now)).toBe(`The rest stays booked: ${range(12, 16)}.`);
    expect(restStaysLine(list, 'b', now)).toBe(`The rest stays booked: ${range(11, 12)} and ${range(15, 16)}.`);
    expect(restStaysLine([book('a', 11, 1)], 'a', now)).toBe('');
    expect(restStaysLine(list, 'gone', now)).toBe('');
  });

  it('names the day of what stays when it is not the day of the cancelled booking', () => {
    const list = [book('a', 22, 2), book('b', 24, 2)];
    expect(restStaysLine(list, 'a', now)).toBe(`The rest stays booked: ${fullLabel(slots[24], now)} – ${hourLabel(slots[26])}.`);
  });
});

describe('the joined box in the panel (read from the sources)', () => {
  const root = path.resolve(__dirname, '../..');
  const css = fs.readFileSync(path.join(root, 'src/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const panel = fs.readFileSync(path.join(root, 'src/reservations/panel.ts'), 'utf8');
  const rule = (sel: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].trim() === sel).map((m) => m[2]).join(';');

  it('has no line inside: the cells join by the drawn run, not by the saved booking', () => {
    expect(panel).toMatch(/bookingAt\(runs, a\.id, slots\[i - 1\]\) === run\) td\.classList\.add\('cont'\)/);
    expect(panel).toMatch(/bookingAt\(runs, a\.id, slots\[i \+ 1\]\) === run\) td\.classList\.add\('joined'\)/);
  });

  it('tells and speaks the hours of my own saved booking, and the whole run for someone else', () => {
    expect(panel).toMatch(/const told = mine \? bk : run;/);
    expect(panel).toMatch(/rangeLabel\(told\.start, bookingEnd\(told\), now\)\}, \$\{hoursText\(told\.hours\)\}/);
  });

  it('puts the rest line in the cancel dialog, kept right while the dialog is open', () => {
    expect(panel).toMatch(/restStaysLine\(this\.bookings, pop\.id, /);
    expect(panel).toMatch(/else this\.popCheck\?\.\(\)/);
  });

  it('gives a one-hour block a tighter name at the normal size: the 66 px column has room for 6 or 7 letters', () => {
    const short = rule('#reservePanel .rvBlock.short .rvName, #reservePanel .rvBlock.short .rvWhen');
    expect(short).toMatch(/padding\s*:\s*0 1px/);
    expect(short).not.toMatch(/font|letter-spacing/);
    expect(panel).toMatch(/b\.to - b\.from === 1 \? ' short' : ''/);
  });
});

describe('small leftovers from the browser check (read from the sources)', () => {
  const root = path.resolve(__dirname, '../..');
  const css = fs.readFileSync(path.join(root, 'src/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const panel = fs.readFileSync(path.join(root, 'src/reservations/panel.ts'), 'utf8');
  const rule = (sel: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].trim() === sel).map((m) => m[2]).join(';');
  const alpha = (text: string) => Number(/rgba\(255, 255, 255, ([0-9.]+)\)/.exec(text)?.[1]);

  it('shows the ring on an hour only when the last input was the keyboard', () => {
    expect(panel).toMatch(/root\.addEventListener\('pointerdown', \(\) => \{\s*root\.dataset\.pointer = '';\s*\}, true\)/);
    // on the document and first in line: a Tab that comes from outside the board brings the ring back too
    expect(panel).toMatch(/document\.addEventListener\('keydown', \(e\) => \{\s*if \(OWN_KEYS\.has\(e\.code\) \|\| e\.key === 'Escape'\) delete root\.dataset\.pointer;\s*\}, true\)/);
    expect(rule('#reservePanel[data-pointer] .rvCell:focus-visible')).toMatch(/outline\s*:\s*none/);
    expect(rule('#reservePanel[data-pointer] .rvCell.booked:focus-visible::after')).toMatch(/content\s*:\s*none/);
  });

  it('washes booked hours like free ones, past ones included, under the block', () => {
    expect(alpha(rule('#reservePanel .rvCell.booked'))).toBe(alpha(rule('#reservePanel .rvCell.free')));
    expect(alpha(rule('#reservePanel .rvCell.booked.past'))).toBe(alpha(rule('#reservePanel .rvCell.free.past')));
    // a later cell of a block is not positioned, so its background paints below the block that reaches over it
    expect(rule('#reservePanel .rvCell.booked.cont')).toMatch(/position\s*:\s*static/);
    // with the keyboard ring on it (never after a click: that would leave a seam round the cell), it is positioned again, which the ring
    // needs, and washes only above and below the block
    expect(css).not.toMatch(/#reservePanel \.rvCell\.booked\.cont:focus-visible/);
    const focused = rule('#reservePanel:not([data-pointer]) .rvCell.booked.cont:focus-visible');
    expect(focused).toMatch(/position\s*:\s*relative/);
    // under the see-through border too, and a pixel into the block's edge, so no dark hairline is left at the sides or against the block
    expect(focused).toMatch(/top \/ 100% calc\(var\(--block-inset\) \+ 1px\) no-repeat border-box/);
    expect(focused).toMatch(/bottom \/ 100% calc\(var\(--block-inset\) \+ 2px\) no-repeat border-box/); // 1 more: the row's line
  });

  it('says "cancels the whole booking" only when nothing of the box stays', () => {
    expect(wholeLine(3, '')).toBe('Cancelling any hour cancels the whole booking.');
    expect(wholeLine(3, 'The rest stays booked: 1 PM – 3 PM.')).toBe('');
    expect(wholeLine(1, '')).toBe('');
    expect(panel).toMatch(/wholeLine\(b\.hours, rest\.textContent\)/);
  });
});

describe('the hour outlines in the box under the pointer (read from the sources)', () => {
  const root = path.resolve(__dirname, '../..');
  const css = fs.readFileSync(path.join(root, 'src/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const panel = fs.readFileSync(path.join(root, 'src/reservations/panel.ts'), 'utf8');
  const rule = (sel: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].trim() === sel).map((m) => m[2]).join(';');
  const alpha = (text: string) => Number(/rgba\(255, 255, 255, ([0-9.]+)\)/.exec(text)?.[1]);
  const method = (name: string) => new RegExp(`\\n  private ${name}\\([^]*?\\n  }\\n`).exec(panel)?.[0] ?? '';

  it('is one overlay, moved into the box under the pointer, mine or not, and gone when the pointer leaves', () => {
    expect(panel.match(/el\('span', 'rvGuides'\)/g)).toHaveLength(1);
    expect(method('outline')).toMatch(/this\.guides\.remove\(\)/);
    expect(method('outline')).toMatch(/block\.append\(this\.guides\)/);
    expect(method('outline')).not.toMatch(/mine/);
    expect(method('onHover')).toMatch(/this\.outline\(c\)/);
    expect(panel).toMatch(/'pointerleave', \(\) => \{\s*this\.hoverBlock\(null\);\s*this\.outline\(null\);/);
    expect(method('renderGrid')).toMatch(/this\.outline\(null\)/);
  });

  it('follows the keyboard focus on a booked hour too, but not a focus put back after a click', () => {
    expect(method('onFocusIn')).toMatch(/if \(!\('pointer' in this\.root\.dataset\)\) this\.outline\(c\)/);
    // the focus leaving falls back to the pointer's cell: a click moves the focus while the pointer is still on a box
    expect(panel).toMatch(/'focusout', \(\) => \{\s*this\.outline\(this\.under\);/);
    expect(method('onHover')).toMatch(/this\.under = c;/);
  });

  it('draws thin lines on the column lines and a soft outline of the hour, behind the words and fainter than my lit part', () => {
    expect(rule('#reservePanel .rvGuides')).toMatch(/z-index\s*:\s*var\(--z-world\)/);
    const line = rule('#reservePanel .rvHourLine');
    expect(line).toMatch(/width\s*:\s*1px/);
    expect(line).toMatch(/left\s*:\s*calc\(var\(--off\) - 3px\)/); // the column's own line: its hour starts 2 px left of the box's edge
    expect(alpha(line)).toBeGreaterThanOrEqual(0.25);
    expect(alpha(line)).toBeLessThanOrEqual(0.3);
    const box = rule('#reservePanel .rvHourBox');
    expect(box).toMatch(/border\s*:\s*1px solid rgba/);
    expect(box).not.toMatch(/background/); // the lit fill of my part stays the stronger signal
    expect(rule('#reservePanel .rvHourLine, #reservePanel .rvHourBox')).toContain('var(--wide-at) * (var(--dw) - var(--cw))');
  });
});

describe('where the booking window goes: beside the chosen hours, inside the board, never over them', () => {
  const bounds = { left: 0, top: 0, right: 1000, bottom: 800 };
  const size = { width: 340, height: 380 };
  const hours = (left: number, top: number, w = 66, h = 100) => ({ left, top, right: left + w, bottom: top + h });
  const over = (p: { left: number; top: number; maxHeight: number }, a: { left: number; top: number; right: number; bottom: number }, s = size) =>
    p.left < a.right && p.left + s.width > a.left && p.top < a.bottom && p.top + Math.min(s.height, p.maxHeight) > a.top;

  it('below when there is room, lined up with the first hour', () => {
    expect(windowPlace(hours(200, 100), size, bounds)).toEqual({ left: 200, top: 208, maxHeight: 800 });
  });

  it('above when below is too low, else beside (right, then left)', () => {
    expect(windowPlace(hours(200, 600), size, bounds)).toMatchObject({ left: 200, top: 212 });
    const short = { ...bounds, bottom: 600 };
    expect(windowPlace(hours(200, 250), size, short)).toMatchObject({ left: 274, top: 220 }); // kept inside at the bottom
    expect(windowPlace(hours(900, 250), size, short)).toMatchObject({ left: 552, top: 220 });
  });

  it('stays inside at the last column', () => {
    expect(windowPlace(hours(940, 100, 60), size, bounds).left).toBe(660);
  });

  it('takes the roomier of below and above, and scrolls inside it, when nothing fits', () => {
    const a = hours(0, 200, 1000);
    const p = windowPlace(a, size, { ...bounds, bottom: 560 });
    expect(p).toEqual({ left: 0, top: 308, maxHeight: 252 });
    expect(over(p, a)).toBe(false);
    expect(windowPlace(hours(0, 300, 1000), size, { ...bounds, bottom: 560 })).toEqual({ left: 0, top: 0, maxHeight: 292 });
  });

  it('never covers the chosen hours, wherever they are', () => {
    for (let left = 0; left <= 934; left += 33) {
      for (let top = 0; top <= 700; top += 25) {
        for (const w of [66, 270, 940]) {
          const a = hours(left, top, Math.min(w, 1000 - left));
          const p = windowPlace(a, size, bounds);
          expect(over(p, a), `${left},${top},${w}`).toBe(false);
          expect(p.left).toBeGreaterThanOrEqual(0);
          expect(p.left + size.width).toBeLessThanOrEqual(1000);
          expect(p.top).toBeGreaterThanOrEqual(0);
          expect(p.top + Math.min(size.height, p.maxHeight)).toBeLessThanOrEqual(800);
        }
      }
    }
  });
});

describe('the words in the booking window', () => {
  const day = new Date(2026, 11, 22).getTime();
  const at = (h: number) => day + h * HOUR;
  const now = at(9);

  it('give the chosen hours with AM or PM once when both ends share it, and the day when they run into the next', () => {
    expect(spanLabel(at(12), at(15), now)).toBe('12 – 3 PM');
    expect(spanLabel(at(11), at(14), now)).toBe('11 AM – 2 PM');
    expect(spanLabel(at(22), at(26), now)).toBe(`10 PM – Tomorrow 2 AM`);
  });

  it('say in one line what stops the free hours', () => {
    expect(stopLine({ name: 'Priya', owner: 'p', at: at(19) }, at(12), 'me', now)).toBe('Priya has it from 7 PM');
    expect(stopLine({ name: 'Sanjay', owner: 'me', at: at(19) }, at(12), 'me', now)).toBe('You have it from 7 PM');
    expect(stopLine({ name: 'Priya', owner: 'p', at: at(33) }, at(12), 'me', now)).toBe('Priya has it from Tomorrow 9 AM');
    expect(stopLine('longest', at(12), 'me', now)).toBe('24 hours is the longest booking');
    expect(stopLine('horizon', at(12), 'me', now)).toBe('You can book up to 14 days ahead');
    expect(stopLine(null, at(12), 'me', now)).toBe('');
  });
});

describe('the booking window (read from the sources)', () => {
  const root = path.resolve(__dirname, '../..');
  const css = fs.readFileSync(path.join(root, 'src/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const panel = fs.readFileSync(path.join(root, 'src/reservations/panel.ts'), 'utf8');
  const rule = (sel: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].trim() === sel).map((m) => m[2]).join(';');
  const method = (name: string) => new RegExp(`\\n  private ${name}\\([^]*?\\n  }\\n`).exec(panel)?.[0] ?? '';

  it('is its own dialog, not in the dimmed layer, and leaves the board live; the cancel window stays modal', () => {
    expect(panel).toMatch(/this\.bookEl\.setAttribute\('role', 'dialog'\)/);
    expect(panel).not.toMatch(/this\.bookEl\.setAttribute\('aria-modal'/);
    expect(method('renderPop')).toMatch(/const modal = pop\?\.kind === 'cancel';/);
    expect(method('renderPop')).toMatch(/this\.scrim\.hidden = !modal;\s*this\.bodyEl\.inert = modal;\s*this\.head\.inert = modal;/);
  });

  it('is redrawn by the 30 s tick (the cancel window is not), and placed again after a draw, a scroll and a new size', () => {
    expect(method('tick')).toMatch(/this\.pop\?\.kind === 'cancel'/);
    expect(method('syncPop')).toMatch(/this\.placeBook\(\)/);
    expect(panel).toMatch(/this\.scroll\.addEventListener\('scroll', \(\) => this\.placeBook\(\)\)/);
    expect(method('fit')).toMatch(/this\.placeBook\(\)/);
  });

  it('keeps the dashed box in the grid, over the blocks and under the app names, taking no pointer', () => {
    expect(method('renderGrid')).toMatch(/inner\.append\(table, this\.nowLine, this\.pick\)/);
    const pick = rule('#reservePanel .rvPick');
    expect(pick).toMatch(/border\s*:\s*2px dashed var\(--accent-soft\)/);
    expect(pick).toMatch(/pointer-events\s*:\s*none/);
    expect(pick).toMatch(/z-index\s*:\s*var\(--z-overlay\)/);
  });

  it('closes on a click on empty space, not on a control, a free hour or itself', () => {
    expect(method('onOutside')).toMatch(/composedPath\(\)\.includes\(this\.bookEl\)/);
    expect(method('onOutside')).toMatch(/closest\('button, a, select, td\.rvCell\.free:not\(\.past\)'\)/);
    expect(method('onOutside')).toMatch(/this\.closePop\(\)/);
  });

  it('a cancel from Mine leaves an open booking window where it is', () => {
    expect(method('onPointerDown')).toMatch(/this\.pop\?\.kind === 'cancel'/);
    expect(panel).toMatch(/const fromPop = this\.pop\?\.kind === 'cancel';/);
    expect(panel).toMatch(/if \(this\.pop\?\.kind === 'cancel'\) this\.pop = null;/);
  });

  it('keeps Tab inside, moves by arrows in a button group, and names who has a taken choice', () => {
    expect(method('onWindowKey')).toMatch(/e\.key === 'Tab'/);
    expect(method('onWindowKey')).toMatch(/closest\('\[role="group"\]'\)/);
    expect(panel).toMatch(/`\$\{box\.name\}, taken by \$\{by\}`/);
  });

  it('keeps Book and the taken boxes focusable while off (aria-disabled), so the focus never drops out of the window', () => {
    expect(panel).toMatch(/bookBtn\.setAttribute\('aria-disabled'/);
    expect(panel).not.toMatch(/bookBtn\.disabled =/);
  });

  it('is above the grid, scrolls inside itself when short of room, and has no dimming behind it', () => {
    const win = rule('#reservePanel .rvBook');
    expect(win).toMatch(/position\s*:\s*absolute/);
    expect(win).toMatch(/z-index\s*:\s*var\(--z-notice\)/);
    expect(win).toMatch(/overflow-y\s*:\s*auto/);
    expect(css).not.toContain('.rvField');
  });
});
