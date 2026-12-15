import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { OPEN_FLOOR_NAME, firstFew, placeChipText } from '../../src/hudText';

describe('placeChipText', () => {
  const at = (over: Partial<Parameters<typeof placeChipText>[0]> = {}) => placeChipText({ place: 'Meeting Room B', isPrivate: false, others: 3, talking: 0, ...over });

  it('names the room and counts the office: "4 in the office" is you and three others', () => {
    expect(at()).toEqual({ name: 'Meeting Room B', count: '4 in the office', privateMark: '', here: '', showOffice: true, label: 'Meeting Room B, 4 in the office' });
  });
  it('says "Just you" when nobody else is here', () => {
    expect(at({ others: 0 }).count).toBe('Just you');
    expect(at({ others: 0 }).label).toBe('Meeting Room B, Just you');
  });
  it('says how many are talking when you are in a conversation (you included)', () => {
    expect(at({ talking: 3 }).count).toBe('3 talking');
    expect(at({ talking: 2, others: 9 }).count).toBe('2 talking');
  });
  it('one person is not a conversation', () => {
    expect(at({ talking: 1 }).count).toBe('4 in the office');
    expect(at({ talking: 1, others: 0 }).count).toBe('Just you');
  });
  it('a private room carries "Private" in the text and in the label, in either view', () => {
    const r = at({ isPrivate: true, talking: 2 });
    expect(r.privateMark).toBe('Private');
    expect(r.label).toBe('Meeting Room B, Private, 2 talking');
    expect(at({ isPrivate: false }).privateMark).toBe('');
  });
  it('a private room also says how many are in it ("<n> here", as the old banner did), in the text and the label', () => {
    const r = at({ isPrivate: true, occupants: 3, talking: 0 });
    expect(r.here).toBe('3 here');
    expect(r.label).toBe('Meeting Room B, Private, 3 here, 4 in the office');
    expect(at({ isPrivate: true, occupants: 0 }).here).toBe('0 here');
    expect(at({ isPrivate: true }).here).toBe('');
    expect(at({ isPrivate: false, occupants: 3 }).here).toBe('');
    expect(at({ isPrivate: false, occupants: 3 }).label).toBe('Meeting Room B, 4 in the office');
  });
  it('shows the faces and the office count everywhere except a private room whose head count is known (the label keeps both)', () => {
    expect(at().showOffice).toBe(true);
    expect(at({ isPrivate: true }).showOffice).toBe(true); // no head count: the count stays
    expect(at({ isPrivate: false, occupants: 3 }).showOffice).toBe(true);
    expect(at({ place: null, others: 24 }).showOffice).toBe(true);
    expect(at({ isPrivate: true, occupants: 3 }).showOffice).toBe(false);
    expect(at({ isPrivate: true, occupants: 0 }).showOffice).toBe(false);
    expect(at({ isPrivate: true, occupants: 3, talking: 3 }).showOffice).toBe(false);
    expect(at({ isPrivate: true, occupants: 3, talking: 3 }).label).toBe('Meeting Room B, Private, 3 here, 3 talking');
  });
  it('on the open floor it names the open office', () => {
    expect(at({ place: null }).name).toBe(OPEN_FLOOR_NAME);
    expect(at({ place: undefined }).name).toBe(OPEN_FLOOR_NAME);
    expect(at({ place: '   ' }).name).toBe(OPEN_FLOOR_NAME);
    expect(at({ place: null }).label).toBe(`${OPEN_FLOOR_NAME}, 4 in the office`);
  });
  it('keeps a long name whole (the style sheet cuts it with an ellipsis; the label says it all)', () => {
    const long = 'The very long name of a meeting room that nobody could fit';
    expect(at({ place: long }).name).toBe(long);
    expect(at({ place: long }).label.startsWith(long)).toBe(true);
  });
  it('trims the name and tolerates odd counts', () => {
    expect(at({ place: '  Lounge ' }).name).toBe('Lounge');
    expect(at({ others: -2 }).count).toBe('Just you');
    expect(at({ others: Number.NaN }).count).toBe('Just you');
    expect(at({ others: 29.9 }).count).toBe('30 in the office');
  });
});

// ---- The chip in the page (index.html, src/style.css, src/main.ts, src/office-ui.ts, src/hudZones.ts) ----
const root = path.resolve(__dirname, '../..');
const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
const html = read('index.html').replace(/<!--[\s\S]*?-->/g, '');
const css = read('src/style.css').replace(/\/\*[\s\S]*?\*\//g, '');
const main = read('src/main.ts');
const rule = (selector: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].trim() === selector).map((m) => m[2]).join(';');
const tag = (id: string) => new RegExp(`<[a-z]+[^>]*\\bid="${id}"[^>]*>`).exec(html)?.[0] ?? '';

describe('the place chip markup', () => {
  it('is a button at the top left that names itself, opens the people list and says whether it is open', () => {
    const t = tag('placeChip');
    expect(t).toMatch(/^<button\b/);
    expect(t).toMatch(/type="button"/);
    expect(t).toMatch(/aria-expanded="false"/);
    expect(t).toMatch(/aria-controls="people"/);
    expect(t).toMatch(/aria-label="[^"]+"/);
    expect(t).not.toMatch(/\btitle=/);
    const zone = html.slice(html.indexOf('data-hud-zone="top-left"'), html.indexOf('data-hud-zone="top-right"'));
    expect(zone.indexOf('id="placeChip"')).toBeGreaterThan(-1);
    expect(zone.indexOf('id="placeChip"')).toBeLessThan(zone.indexOf('id="people"'));
  });

  it('keeps the people list closed until the chip is used (Q5: one flag, `hidden` here and `peopleOpen = false` in the code)', () => {
    expect(tag('people')).toMatch(/\bhidden\b/);
    expect(read('src/office-ui.ts')).toMatch(/let peopleOpen = false;/);
  });

  it('has the area name, the lock with "Private", the faces and the count as its parts', () => {
    const chip = html.slice(html.indexOf('id="placeChip"'), html.indexOf('</button>', html.indexOf('id="placeChip"')));
    for (const part of ['chipIcon', 'chipName', 'chipLock', 'chipFaces', 'chipCount']) expect(chip, part).toContain(`class="${part}"`);
    expect(chip).toMatch(/class="chipLock"[^>]*hidden/);
    expect(main).toMatch(/chipLockText/); // the lock's words are one span the code fills with "Private · <n> here"
    expect(read('src/office-ui.ts')).toMatch(/chipLockText[\s\S]{0,80}t\.here/);
  });

  it('announces a change of place politely, and the old area pills are gone', () => {
    expect(tag('placeLive')).toMatch(/aria-live="polite"/);
    for (const gone of ['id="zone"', 'id="areaBanner"']) expect(html, gone).not.toContain(gone);
    expect(read('src/office-ui.ts')).not.toMatch(/areaBanner/);
    expect(main).not.toMatch(/\$\('zone'\)/);
  });
});

describe('the place chip styles', () => {
  it('ends a long place name in an ellipsis and keeps the count whole', () => {
    const name = rule('#placeChip .chipName');
    expect(name).toMatch(/overflow\s*:\s*hidden/);
    expect(name).toMatch(/text-overflow\s*:\s*ellipsis/);
    expect(name).toMatch(/min-width\s*:\s*0/);
    expect(rule('#placeChip .chipCount')).toMatch(/flex\s*:\s*none/);
    expect(rule('#placeChip')).toMatch(/max-width\s*:/);
  });

  it('is up to 360 px wide (still never wider than the page less 32 px), so "Open Office", three faces and "25 in the office" fit', () => {
    expect(rule('#placeChip')).toMatch(/max-width\s*:\s*min\(360px,\s*calc\(100vw - 32px\)\)/);
  });

  it('hides the faces and the count with the `hidden` attribute, which nothing in the style sheet can override', () => {
    expect(css).toMatch(/\[hidden\]\s*\{\s*display\s*:\s*none\s*!important/);
    for (const part of ['chipFaces', 'chipCount', 'chipLock']) {
      const decl = rule(`#placeChip .${part}`);
      expect(decl, part).not.toMatch(/display\s*:[^;]*!important/);
      expect(html, part).toMatch(new RegExp(`class="${part}"`));
    }
  });

  it('rings a keyboard-focused chip and marks an open one in the soft accent', () => {
    expect(rule('#placeChip:focus-visible')).toMatch(/outline\s*:\s*2px solid var\(--accent-soft\)/);
    expect(rule('#placeChip[aria-expanded="true"]')).toMatch(/var\(--accent-soft\)/);
  });

  it('lets the open people list scroll inside the room the zone leaves', () => {
    expect(rule('#people')).toMatch(/overflow\s*:\s*auto/);
    expect(rule('#people')).toMatch(/min-height\s*:\s*0/);
  });
});

describe('the place chip in src/main.ts and src/hudZones.ts', () => {
  it('Esc closes the open list and puts the focus back on the chip', () => {
    expect(main).toMatch(/e\.key === 'Escape' && isPeopleOpen\(\)[\s\S]{0,160}placeChip/);
    expect(main).toMatch(/function hudOverlayOpen\(\)[\s\S]{0,260}isPeopleOpen\(\)/); // an open list is "something open": Esc closes it before it blurs the chip
  });
  it('a click on the chip leaves no focus on it; a key press does', () => {
    expect(read('src/office-ui.ts')).toMatch(/placeChip[\s\S]{0,400}e\.detail > 0/);
  });
  it('the layout reads the chip and the list as what stands at the top left', () => {
    const zones = read('src/hudZones.ts');
    expect(zones).toMatch(/byId\('placeChip'\)/);
    expect(main).toMatch(/for \(const id of \[[^\]]*'placeChip'[^\]]*\]\) observer\.observe/);
  });
  it('writes the chip from placeChipText and only when it changed', () => {
    const ui = read('src/office-ui.ts');
    expect(ui).toMatch(/placeChipText\(/);
    expect(ui).toMatch(/if \(key === chipKey && sameFaces\) return;/);
  });
  it('the change key holds showOffice, and the faces and the count are shown or hidden from it when the key changes (also when the faces did not)', () => {
    const ui = read('src/office-ui.ts');
    expect(ui).toMatch(/const key = `[^`]*\$\{t\.showOffice\}[^`]*`;/);
    expect(ui).toMatch(/querySelector<HTMLElement>\('\.chipFaces'\)!\.hidden = !t\.showOffice/);
    expect(ui).toMatch(/querySelector<HTMLElement>\('\.chipCount'\)!\.hidden = !t\.showOffice/);
    // both writes sit in the key branch, not in the `!sameFaces` branch
    const keyBranch = ui.slice(ui.indexOf('if (key !== chipKey) {'), ui.indexOf('if (!sameFaces) {'));
    expect(keyBranch).toMatch(/chipFaces[\s\S]*chipCount/);
  });
});

describe('firstFew (the faces on the chip, without a list of everyone)', () => {
  it('takes the first n of any iterable, mapped, in order', () => {
    expect(firstFew(new Map([['a', 1], ['b', 2], ['c', 3], ['d', 4]]).values(), 3, (n) => n * 10)).toEqual([10, 20, 30]);
    expect(firstFew(new Set(['x']), 3, (v) => v)).toEqual(['x']);
    expect(firstFew([], 3, (v) => v)).toEqual([]);
  });
  it('stops pulling after n: a long iterable is not walked to the end', () => {
    let pulled = 0;
    function* many() {
      for (let i = 0; i < 1000; i++) {
        pulled++;
        yield i;
      }
    }
    expect(firstFew(many(), 3, (v) => v)).toEqual([0, 1, 2]);
    expect(pulled).toBe(3);
  });
  it('renderZone uses it instead of spreading every player into an array each frame', () => {
    const main = fs.readFileSync(path.resolve(__dirname, '../..', 'src/main.ts'), 'utf8');
    const body = main.slice(main.indexOf('function renderZone'), main.indexOf('renderer2d.areaLabel'));
    expect(body).toMatch(/firstFew\(others\.values\(\), 3,/);
    expect(body).not.toMatch(/\[\.\.\.others/);
  });
});
