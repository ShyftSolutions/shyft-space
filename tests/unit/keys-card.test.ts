import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { KEYS_SEEN_KEY, KEYS_SEEN_VALUE, keysCardFirstTime, keysCardRows } from '../../src/hudText';

describe('keysCardFirstTime (the keys card opens by itself once per browser)', () => {
  it('shows it when the browser has no flag yet', () => {
    expect(keysCardFirstTime(null)).toBe(true);
  });
  it('does not show it again once the flag is stored', () => {
    expect(keysCardFirstTime(KEYS_SEEN_VALUE)).toBe(false);
  });
  it('shows it again for any value that is not the one this version writes', () => {
    expect(keysCardFirstTime('')).toBe(true);
    expect(keysCardFirstTime('0')).toBe(true);
    expect(keysCardFirstTime('true')).toBe(true);
  });
  it('with storage blocked nothing can be read back (null), so it shows on every load until closed', () => {
    for (let load = 0; load < 3; load++) expect(keysCardFirstTime(null)).toBe(true);
  });
  it('the flag has one fixed name', () => {
    expect(KEYS_SEEN_KEY).toBe('keysSeen');
    expect(KEYS_SEEN_VALUE).toBe('1');
  });
});

describe('keysCardRows (the keys for the view you are in, and in a match)', () => {
  const said = (rows: ReturnType<typeof keysCardRows>) => rows.map((r) => `${r.keys.join('/')}: ${r.what}`);
  it('lists the map view keys', () => {
    const rows = said(keysCardRows('2d', false));
    expect(rows).toContain('V: First person');
    for (const want of ['WASD/Arrows: Move', 'Shift: Go-cart: get in, or put it away', 'Space: Jump', 'Enter: Chat', 'M: Microphone', 'C: Camera', 'G: Go to your desk', 'X: Pet or plant']) expect(rows).toContain(want);
    expect(rows.some((r) => r.startsWith('+/-'))).toBe(true); // zoom
    expect(rows.some((r) => /^Mouse|^←/.test(r))).toBe(false); // looking around is first person only
  });
  it('lists the first person keys: look, turn, the desk menu, and V back to the map', () => {
    const rows = said(keysCardRows('3d', false));
    expect(rows).toContain('V: Map');
    expect(rows.some((r) => r.startsWith('Mouse'))).toBe(true);
    expect(rows.some((r) => r.startsWith('←/→'))).toBe(true);
    expect(rows).toContain('F: Desk menu');
    expect(rows.some((r) => r.startsWith('+/-'))).toBe(false); // zoom is the map's
  });
  it('lists P for the Pointing board in both views (not in a match)', () => {
    for (const view of ['2d', '3d'] as const) expect(said(keysCardRows(view, false)), view).toContain('P: Pointing board (in a Pointing room)');
    expect(said(keysCardRows('3d', true)).some((r) => r.startsWith('P:'))).toBe(false);
  });
  it('lists R for the Reservation board in both views (not in a match)', () => {
    for (const view of ['2d', '3d'] as const) expect(said(keysCardRows(view, false)), view).toContain('R: Reservations (book a test box)');
    expect(said(keysCardRows('3d', true)).some((r) => r.startsWith('R:'))).toBe(false);
  });
  it('has no R row when the server has the Reservation board turned off, and every other row stays', () => {
    for (const view of ['2d', '3d'] as const) {
      const off = said(keysCardRows(view, false, false));
      expect(off.some((r) => r.startsWith('R:')), view).toBe(false);
      expect(off).toEqual(said(keysCardRows(view, false, true)).filter((r) => !r.startsWith('R:')));
    }
  });
  it('lists the match keys: shop, scoreboard, overview, and how to leave', () => {
    const rows = said(keysCardRows('3d', true));
    expect(rows.some((r) => r.startsWith('B'))).toBe(true);
    expect(rows.some((r) => r.startsWith('K') && /scoreboard/i.test(r))).toBe(true);
    expect(rows.some((r) => r.startsWith('V') && /overview/i.test(r))).toBe(true);
    expect(rows.some((r) => /Leave match/.test(r))).toBe(true);
    expect(rows.some((r) => r.startsWith('M:'))).toBe(false); // no mic keys in the match list
  });
  it('names the go-cart in both views and never in a match, where Shift still runs', () => {
    for (const view of ['2d', '3d'] as const) {
      expect(said(keysCardRows(view, false)), view).toContain('Shift: Go-cart: get in, or put it away');
      const match = keysCardRows(view, true);
      expect(match.some((r) => /cart/i.test(r.what)), view).toBe(false);
      expect(match.filter((r) => r.keys.includes('Shift')).map((r) => r.what), view).toEqual(['Run']);
    }
  });
  it('says Tab moves between the buttons and never that it switches the view, and Esc closes', () => {
    for (const [view, match] of [['2d', false], ['3d', false], ['3d', true]] as const) {
      const rows = keysCardRows(view, match);
      const tab = rows.find((r) => r.keys.includes('Tab'));
      expect(tab?.what, `${view} ${match}`).toMatch(/buttons/i);
      expect(tab?.what).not.toMatch(/view|first person|map/i);
      expect(rows.some((r) => r.keys.includes('Esc'))).toBe(true);
    }
  });
  it('every row has keys and words', () => {
    for (const view of ['2d', '3d'] as const) for (const match of [false, true]) {
      for (const r of keysCardRows(view, match)) {
        expect(r.keys.length).toBeGreaterThan(0);
        expect(r.keys.every((k) => k.trim() !== '')).toBe(true);
        expect(r.what.trim()).not.toBe('');
      }
    }
  });
});

describe('the keys card in the page and in src/main.ts', () => {
  const root = path.resolve(__dirname, '../..');
  const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
  const main = read('src/main.ts');
  it('opens by itself once per browser: the flag is read and written through src/storage.ts', () => {
    expect(main).toMatch(/keysCardFirstShow\(readLocal\(KEYS_SEEN_KEY\), builder\.active\)/);
    expect(main).toMatch(/writeLocal\(KEYS_SEEN_KEY, KEYS_SEEN_VALUE\)/);
  });
  it('shows it on the first welcome only (a reconnect does not open it again)', () => {
    expect(main).toMatch(/let keysAutoShown = false;/);
    expect(main).toMatch(/case 'welcome':[\s\S]{0,2500}showKeysCardFirstTime\(\)/);
  });
  it('writes the card only when what it says changed, and builds it from keysCardRows', () => {
    expect(main).toMatch(/keysCardRows\(/);
    expect(main).toMatch(/if \(key !== keysKey\) \{\s*keysKey = key;/);
  });
  it('has a close button, opens with ? and closes with Esc', () => {
    expect(read('index.html')).toMatch(/id="keysClose"[^>]*aria-label="Close keys"/);
    expect(main).toMatch(/e\.key === '\?'/);
    expect(main).toMatch(/hudPanels\.toggle\('keys'\)/);
    expect(main).toMatch(/e\.key === 'Escape' && hudPanels\.escape\(\)/); // Esc closes it like any side panel and puts focus back on the Keys button
  });
});
