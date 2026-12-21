import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BAR_BUTTON_W, BAR_GAP, BAR_GROUP_SEP, BAR_H, BAR_PAD } from '../../src/hudLayout';
import { barButtons, type BarContext } from '../../src/hudSlots';
import { deviceBlockedReason, deviceButtonLabel } from '../../src/hudText';

const root = path.resolve(__dirname, '../..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
const css = fs.readFileSync(path.join(root, 'src/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const main = fs.readFileSync(path.join(root, 'src/main.ts'), 'utf8');

/** The bar's markup, cut out of the page: its groups, each a list of button tags in order. */
const barHtml = (() => {
  const start = html.indexOf('<div id="bar"');
  expect(start, '#bar in index.html').toBeGreaterThan(-1);
  const end = html.indexOf('<div id="join"', start);
  return html.slice(start, end);
})();
const groups = [...barHtml.matchAll(/<div class="grp">([\s\S]*?)<\/div>/g)].map((m) => [...m[1].matchAll(/<button\b([^>]*)>/g)].map((b) => b[1]));
const idOf = (attrs: string) => /\bid="([^"]+)"/.exec(attrs)?.[1] ?? '';
const buttons = groups.flat();

const rules = (text: string) => [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
const rule = (selector: string) => rules(css).filter((r) => r.selector === selector).map((r) => r.body).join(';');
const FULL: BarContext = { inMatch: false, isHost: false, isAdmin: true, canBuild: true, reservations: true };

describe('the bar markup', () => {
  it('is one toolbar named for screen readers, in a zone of its own', () => {
    expect(barHtml).toMatch(/^<div id="bar" role="toolbar" aria-label="[^"]+">/);
    expect(html).toMatch(/<div data-hud-zone="bar">\s*<div id="bar"/);
  });

  it('names every button in aria-label and gives none a title (the tip shows the name)', () => {
    expect(buttons.length).toBeGreaterThan(10);
    for (const attrs of buttons) {
      expect(attrs, idOf(attrs)).toMatch(/\baria-label="[^"]+"/);
      expect(attrs, idOf(attrs)).not.toMatch(/\btitle=/);
    }
  });

  it('has each button id once: the ids the tools and tests know, and the new ones', () => {
    const ids = buttons.map(idOf);
    const want = ['micBtn', 'camBtn', 'deskBtn', 'characterBtn', 'statusBtn', 'petsBtn', 'arenaBtn', 'adminBtn', 'buildBtn', 'shareBtn', 'chatBtn', 'keysBtn', 'leaveMatchBtn', 'reserveBtn'];
    expect([...ids].sort()).toEqual([...want].sort());
    for (const id of want) expect(html.match(new RegExp(`id="${id}"`, 'g')), id).toHaveLength(1);
  });

  it('has the groups of the full bar (barButtons), with Leave match in front of Arena for the slim bar', () => {
    const full = barButtons(FULL);
    const markup = groups.map((g) => g.map(idOf).filter((id) => id !== 'leaveMatchBtn'));
    expect(markup).toEqual(full);
    const ids = buttons.map(idOf);
    const slim = barButtons({ ...FULL, inMatch: true, isHost: true }).flat();
    expect(ids.filter((id) => slim.includes(id as never))).toEqual(slim);
  });

  it('every button is a plain button that does not submit anything and names its panel where it opens one', () => {
    for (const attrs of buttons) expect(attrs, idOf(attrs)).toMatch(/\btype="button"/);
    for (const id of ['statusBtn', 'petsBtn', 'arenaBtn', 'reserveBtn', 'adminBtn', 'buildBtn', 'keysBtn']) {
      const attrs = buttons.find((a) => idOf(a) === id) ?? '';
      expect(attrs, id).toMatch(/\baria-expanded="false"/);
      expect(attrs, id).toMatch(/\baria-controls="[^"]+"/);
    }
  });

  it('keys go in aria-keyshortcuts', () => {
    const key = (id: string) => /aria-keyshortcuts="([^"]+)"/.exec(buttons.find((a) => idOf(a) === id) ?? '')?.[1];
    expect([key('micBtn'), key('camBtn'), key('deskBtn'), key('buildBtn'), key('chatBtn'), key('reserveBtn')]).toEqual(['M', 'C', 'G', 'B', 'Enter', 'R']);
  });

  it('the top bar, its two pills, the help text and the floating Build button are gone', () => {
    for (const gone of ['id="topright"', 'id="modes"', 'id="meGroup"', 'id="placesGroup"', 'id="help"', 'class="float"']) expect(html, gone).not.toContain(gone);
    expect(html).toContain('id="viewToggle"');
  });
});

describe('the bar styles', () => {
  const px = (body: string, prop: string) => Number(new RegExp(`(^|[;\\s])${prop}\\s*:\\s*(\\d+)px`).exec(body)?.[2]);

  it('use the numbers of src/hudLayout.ts', () => {
    expect(Number(/--bar-h\s*:\s*(\d+)px/.exec(rule(':root'))?.[1])).toBe(BAR_H);
    const bar = rule('#bar');
    expect(bar).toMatch(/height\s*:\s*var\(--bar-h\)/);
    expect(px(bar, 'padding')).toBe(BAR_PAD);
    const button = rule('#bar button');
    expect(px(button, 'width')).toBe(BAR_BUTTON_W);
    expect(px(button, 'height')).toBe(BAR_BUTTON_W);
    expect(px(rule('#bar .grp'), 'gap')).toBe(BAR_GAP);
    expect(px(rule('#bar .grp:not([hidden]) ~ .grp:not([hidden])'), 'margin-left')).toBe(BAR_GROUP_SEP);
  });

  it('keep the box exactly BAR_H high: the frame is a shadow ring, not a border', () => {
    const bar = rule('#bar');
    expect(bar).not.toMatch(/(^|[;\s])border\s*:/);
    expect(bar).toMatch(/box-shadow\s*:\s*0 0 0 1px var\(--line\)/);
  });

  it('put the bottom band right above the bar', () => {
    expect(rule('[data-hud-zone="bottom"]')).toMatch(/bottom\s*:\s*calc\(16px \+ var\(--bar-h\) \+ 8px\)/);
  });

  it('show the tip from the button itself, on hover and on keyboard focus, and draw no tip from a title', () => {
    expect(rule('#bar button::after')).toMatch(/content\s*:\s*attr\(aria-label\)/);
    expect(rule('#bar button[aria-keyshortcuts]::after')).toMatch(/attr\(aria-label\)[^;]*attr\(aria-keyshortcuts\)/);
    expect(rules(css).some((r) => /#bar button:hover::after/.test(r.selector) && /#bar button:focus-visible::after/.test(r.selector) && /opacity\s*:\s*1/.test(r.body))).toBe(true);
    expect(rule('#bar button::after')).toMatch(/z-index\s*:\s*var\(--z-tip\)/);
    expect(rule('#bar button::after')).toMatch(/pointer-events\s*:\s*none/);
  });

  it('fade the tip only for people who accept motion', () => {
    expect(rule('#bar button::after')).toMatch(/transition\s*:\s*opacity/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*#bar button::after\s*\{\s*transition\s*:\s*none/);
  });

  it('keep the tip inside the window at the two ends of the bar', () => {
    expect(rule('#bar .grp:first-child > button:first-child::after')).toMatch(/left\s*:\s*0/);
    expect(rule('#bar .grp:last-child > button:last-child::after')).toMatch(/right\s*:\s*0/);
  });

  it('ring a keyboard-focused button in the soft accent (never the plain accent)', () => {
    expect(rule('#bar button:focus-visible')).toMatch(/outline\s*:\s*2px solid var\(--accent-soft\)/);
    expect(rule('#bar button.on')).toMatch(/var\(--accent-soft\)/);
  });

  it('give the bar a z-index from the scale and no stacking context to its zone', () => {
    expect(rule('#bar')).toMatch(/z-index\s*:\s*var\(--z-centre\)/);
    expect(rule('[data-hud-zone="bar"]')).not.toMatch(/z-index|transform|opacity|filter/);
  });
});

describe('the bar in src/main.ts', () => {
  it('sets every title-free button picture from src/icons.ts and never writes a title on a bar button', () => {
    expect(main).toMatch(/BAR_ICONS/);
    expect(main).not.toMatch(/(buildBtn|characterBtn|micBtn|camBtn)\.title\s*=/);
  });

  it('a click blurs the button only when the mouse made it (a key press keeps focus: rule F1)', () => {
    for (const id of ['micBtn', 'camBtn', 'buildBtn', 'petsBtn', 'arenaBtn', 'characterBtn', 'keysBtn']) {
      const at = main.indexOf(id.includes('Btn') && id !== 'petsBtn' && id !== 'arenaBtn' && id !== 'characterBtn' ? `${id}.onclick` : `$<HTMLButtonElement>('${id}').onclick`);
      expect(at, id).toBeGreaterThan(-1);
      const body = main.slice(at, at + 400);
      expect(body, id).toMatch(/blurAfterMouse\(e\)/);
      expect(body.slice(0, body.indexOf('blurAfterMouse')), id).not.toMatch(/\bBtn\.blur\(\)|currentTarget as HTMLElement\)\.blur/);
    }
    const ui = fs.readFileSync(path.join(root, 'src/office-ui.ts'), 'utf8');
    expect(ui).toMatch(/hudPanels\.toggle\('admin'\);\s*if \(e\.detail > 0\) btn\.blur\(\)/);
    expect(ui).toMatch(/claimOrWalk\(\);\s*if \(e\.detail > 0\)/);
    expect(fs.readFileSync(path.join(root, 'src/status.ts'), 'utf8')).toMatch(/hudPanels\.toggle\('status'\);\s*if \(e\.detail > 0\) btn\.blur\(\)/);
  });
});

// ---- Edge cases (ui-redesign 4.9): a blocked device, a locked mouse ----
describe('a blocked microphone or camera', () => {
  it('says why in the button\'s name and tip: blocked in the browser, none found, needs a secure page', () => {
    expect(deviceBlockedReason('NotAllowedError')).toBe('blocked in your browser settings');
    expect(deviceBlockedReason('NotFoundError')).toBe('none found');
    expect(deviceBlockedReason('TypeError')).toBe('needs a secure connection');
    expect(deviceBlockedReason('insecure')).toBe('needs a secure connection'); // a plain http address, found before asking
    expect(deviceBlockedReason(undefined)).toBe('could not start');
    expect(deviceBlockedReason('SomethingElse')).toBe('could not start');
  });
  it('names the device with the reason, or alone when nothing is wrong', () => {
    expect(deviceButtonLabel('mic', null)).toBe('Microphone');
    expect(deviceButtonLabel('cam', null)).toBe('Camera');
    expect(deviceButtonLabel('mic', 'none found')).toBe('Microphone: none found');
    expect(deviceButtonLabel('cam', 'blocked in your browser settings')).toBe('Camera: blocked in your browser settings');
  });
  it('is written to the page through one function, only when it changed, and cleared once the device is on', () => {
    expect(main).toMatch(/function setDeviceBlocked\(/);
    expect(main).toMatch(/setDeviceBlocked\('mic', deviceBlockedReason\(r\.error\)\)/);
    expect(main).toMatch(/if \(on\.mic\) setDeviceBlocked\('mic', null\)/);
    expect(main).toMatch(/if \(deviceBlock\[which\] === reason\) return;/);
  });
  it('greys the button but leaves it clickable (the person may allow the device, then try again)', () => {
    expect(rule('#bar button.blocked')).toMatch(/opacity\s*:\s*0?\.\d+/);
    expect(rule('#bar button.blocked')).not.toMatch(/pointer-events/);
  });
});

describe('a locked mouse in first person', () => {
  it('shows no tip over the bar (the pointer is hidden, so the button last under it stays "hovered")', () => {
    expect(main).toMatch(/toggleAttribute\('data-locked', document\.pointerLockElement === canvas\)/);
    expect(rule('body[data-locked] #bar button::after')).toMatch(/display\s*:\s*none/);
  });
});
