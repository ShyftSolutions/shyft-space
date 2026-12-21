import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { firstFitting, whoLineText } from '../../src/reservations/panel';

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
