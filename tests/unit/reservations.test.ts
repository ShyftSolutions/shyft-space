import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PAGE_STATE_TEXT, chipRungs, firstFitting, focusAfterCancel, pageState, whoLineText } from '../../src/reservations/panel';

describe('no notes', () => {
  it('the panel has no text field, text area or note anywhere (only buttons and the three selects of the confirm pop)', () => {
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
    const guard = keys.indexOf('if (!c || this.pop) return;');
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
