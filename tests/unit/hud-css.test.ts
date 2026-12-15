import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HINT_LINE_H, HUD_GAP, VIEW_SWITCH_H } from '../../src/hudLayout';
import { Z_SCALE } from '../../src/hudSlots';
import { STATUS_PRESETS } from '../../shared/status';

const root = path.resolve(__dirname, '../..');
const css = fs.readFileSync(path.join(root, 'src/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Every `selector { body }` rule, flattened (an @media wrapper's own selector is skipped). */
function rules(text: string): { selector: string; body: string }[] {
  const out: { selector: string; body: string }[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.push({ selector: m[1].trim().replace(/^@[^{]*$/, '').trim(), body: m[2] });
  return out;
}

function tsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...tsFiles(p));
    else if (e.name.endsWith('.ts')) out.push(p);
  }
  return out;
}

describe('the z-index scale', () => {
  const tokens = new Set(Z_SCALE.map((n) => `--z-${n}`));

  it('defines every token of the scale in :root, in rising order', () => {
    const rootBody = rules(css).find((r) => r.selector === ':root')?.body ?? '';
    const values = Z_SCALE.map((n) => {
      const m = new RegExp(`--z-${n}\\s*:\\s*(-?\\d+)\\s*;`).exec(rootBody);
      expect(m, `--z-${n} in :root`).not.toBeNull();
      return Number(m![1]);
    });
    expect([...values].sort((a, b) => a - b)).toEqual(values);
    expect(new Set(values).size).toBe(values.length);
  });

  it('every z-index in src/style.css is var(--z-…) from the scale', () => {
    const bad: string[] = [];
    for (const m of css.matchAll(/z-index\s*:\s*([^;}]+)/g)) {
      const value = m[1].trim();
      const tok = /^var\((--z-[a-z]+)\)$/.exec(value);
      if (!tok || !tokens.has(tok[1])) bad.push(value);
    }
    expect(bad).toEqual([]);
  });

  it('the full-screen screens and tooltips sit where the scale says', () => {
    const z = (sel: string) => {
      const r = rules(css).filter((x) => x.selector === sel && /z-index/.test(x.body));
      return /z-index\s*:\s*var\((--z-[a-z]+)\)/.exec(r[r.length - 1]?.body ?? '')?.[1];
    };
    expect(z('#join')).toBe('--z-join');
    expect(z('#studio')).toBe('--z-full');
    expect(z('#playerCard')).toBe('--z-tip');
    expect(z('#careMenu')).toBe('--z-tip');
    expect(z('#notices')).toBe('--z-notice');
    for (const id of ['#statusPanel', '#adminPanel', '#arenaPanel', '#petsPanel', '#deskLookPanel', '#builderPanel']) {
      expect(z(id), id).toBe('--z-side');
    }
    for (const id of ['#deskCard', '#arenaShop', '#arenaBoard']) expect(z(id), id).toBe('--z-centre');
  });

  it('the centre dialogs sit above the call panel', () => {
    const z = (sel: string) => {
      const r = rules(css).filter((x) => x.selector === sel && /z-index/.test(x.body));
      return /z-index\s*:\s*var\((--z-[a-z]+)\)/.exec(r[r.length - 1]?.body ?? '')?.[1];
    };
    const value = (token: string | undefined) => Number(new RegExp(`${token}\\s*:\\s*(\\d+)`).exec(css)?.[1]);
    expect(z('#callPanel')).toBeDefined();
    expect(value('--z-centre')).toBeGreaterThan(value(z('#callPanel')));
  });

  it('no zone rule creates a stacking context', () => {
    const bad = rules(css).filter(
      (r) =>
        /\[data-hud-zone/.test(r.selector) &&
        /(^|[;\s])(z-index|transform|opacity|filter|backdrop-filter)\s*:/.test(r.body),
    );
    expect(bad.map((r) => r.selector)).toEqual([]);
  });

  it('no zIndex is set from TypeScript in src/', () => {
    const hits = tsFiles(path.join(root, 'src')).filter((f) => /\bzIndex\b/.test(fs.readFileSync(f, 'utf8')));
    expect(hits.map((f) => path.relative(root, f))).toEqual([]);
  });
});

/** The bodies of every `@media … { … }` block, found by matching braces. */
function mediaBlocks(text: string): string[] {
  const out: string[] = [];
  const re = /@media[^{]*\{/g;
  while (re.exec(text)) {
    let depth = 1;
    let i = re.lastIndex;
    while (i < text.length && depth > 0) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}') depth--;
      i++;
    }
    out.push(text.slice(re.lastIndex, i - 1));
    re.lastIndex = i;
  }
  return out;
}

describe('the zones place the pieces; no special case does', () => {
  const placed = ['#placeChip', '#arenaBanner', '#deskCue', '#hintLine', '.ahTop', '#callPanel', '#deskCard', '#arenaShop', '#arenaBoard', '#lockHint', '#statusPanel', '#adminPanel', '#arenaPanel', '#petsPanel', '#deskLookPanel', '#builderPanel', '#people', '#chat', '#jamCard', '#notices', '#keysCard', '#bar'];
  const placing = /(^|[;\s{])(top|right|bottom|left|inset|max-height)\s*:/;
  const mentions = (selector: string) =>
    selector.split(',').some((part) => placed.some((id) => new RegExp(`${id}(?![\\w-])`).test(part)));

  it('no `body:has(` rule sets an offset or a max-height on them', () => {
    const bad = rules(css).filter((r) => /body:has\(/.test(r.selector) && mentions(r.selector) && placing.test(r.body));
    expect(bad.map((r) => r.selector)).toEqual([]);
  });

  it('no @media rule sets an offset or a max-height on them', () => {
    const bad = mediaBlocks(css)
      .flatMap((block) => rules(block))
      .filter((r) => mentions(r.selector) && placing.test(r.body));
    expect(bad.map((r) => r.selector)).toEqual([]);
  });

  it('placeZone and zoneLeft are gone from src/', () => {
    const hits = tsFiles(path.join(root, 'src')).filter((f) => /\b(placeZone|zoneLeft)\b/.test(fs.readFileSync(f, 'utf8')));
    expect(hits.map((f) => path.relative(root, f))).toEqual([]);
  });

  it('the music card has no left, right or bottom rule (the grid and its class place it)', () => {
    const bad = rules(css).filter((r) => /#jamCard(?![\w-])/.test(r.selector) && /(^|[;\s{])(left|right|bottom|inset)\s*:/.test(r.body));
    expect(bad.map((r) => r.selector)).toEqual([]);
  });
});

describe('the overlay markup (index.html)', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const at = (needle: string) => html.indexOf(needle);

  it('#hud, #join and #notices come in this order (the notices hide with `#hud[hidden] ~ #notices` and show over #join)', () => {
    const [hud, join, notices] = [at('id="hud"'), at('id="join"'), at('id="notices"')];
    expect(hud).toBeGreaterThan(-1);
    expect(join).toBeGreaterThan(hud);
    expect(notices).toBeGreaterThan(join);
    expect(css).toMatch(/#hud\[hidden\]\s*~\s*#notices\s*\{[^}]*display:\s*none/);
  });

  it('#notices is a sibling of #hud, not inside it', () => {
    const hudEnd = at('id="join"');
    expect(at('id="notices"')).toBeGreaterThan(hudEnd);
  });

  it('the seven side panels (the Keys card too) sit in the side slot, in the top-right zone', () => {
    const slot = html.slice(at('data-hud-zone="side"'), at('data-hud-zone="pills"'));
    for (const id of ['statusPanel', 'adminPanel', 'arenaPanel', 'petsPanel', 'keysCard', 'deskLookPanel', 'builderPanel']) expect(slot, id).toContain(`id="${id}"`);
  });

  it('the music card, chat and the hint column are in the bottom grid (no bottom-right column any more); the music card is a direct child of it', () => {
    const grid = html.slice(at('data-hud-zone="bottom"'), at('data-hud-zone="centre"'));
    for (const id of ['jamCard', 'chat', 'hintLine', 'deskHint', 'deskCue', 'lockHint']) expect(grid, id).toContain(`id="${id}"`);
    expect(grid).toMatch(/data-hud-zone="bottom-centre"[\s\S]*id="hintLine"/);
    expect(grid).toMatch(/id="hintLine"[\s\S]*id="deskHint"[\s\S]*id="deskCue"[\s\S]*id="lockHint"[\s\S]*id="invertLook"/);
    expect(grid).not.toContain('keysCard');
    expect(html).not.toContain('data-hud-zone="bottom-right"');
  });

  it('the bar is its own zone after the centre zone (its tips stand over the dialogs); the view switch heads the top-right zone, above the side slot', () => {
    expect(at('data-hud-zone="bar"')).toBeGreaterThan(at('data-hud-zone="centre"'));
    expect(at('data-hud-zone="bar"')).toBeLessThan(at('id="join"'));
    const right = html.slice(at('data-hud-zone="top-right"'), at('data-hud-zone="pills"'));
    expect(right.indexOf('id="viewToggle"')).toBeGreaterThan(-1);
    expect(right.indexOf('id="viewToggle"')).toBeLessThan(right.indexOf('data-hud-zone="side"'));
    expect(right).toMatch(/<div id="viewToggle" role="group" aria-label="View">/);
  });

  it('the pills, the call panel and the centre dialogs are in their zones, in static markup (ids unchanged)', () => {
    const zoneOf = (name: string) => {
      const start = at(`data-hud-zone="${name}"`);
      expect(start, name).toBeGreaterThan(-1);
      const next = html.indexOf('data-hud-zone=', start + 10);
      return html.slice(start, next < 0 ? html.length : next);
    };
    const pills = zoneOf('pills');
    expect(pills).toContain('id="arenaBanner"');
    expect(pills).not.toContain('deskCue'); // the desk cue is on the hint line
    expect(html).not.toMatch(/id="(zone|areaBanner)"/); // the place chip took their place
    expect(zoneOf('call')).toContain('id="callPanel"');
    expect(zoneOf('call')).toContain('id="shareStage"');
    const centre = html.slice(at('data-hud-zone="centre"'), at('id="join"'));
    for (const id of ['deskCard', 'arenaShop', 'arenaBoard']) expect(centre, id).toContain(`id="${id}"`);
    expect(centre).not.toContain('lockHint'); // the look hint is on the hint line
  });

  it('the zones read the --hud-* values and the dialogs shrink to the centre zone', () => {
    const r = rules(css);
    const body = (sel: string) => r.filter((x) => x.selector === sel).map((x) => x.body).join(';');
    expect(body('[data-hud-zone="pills"]')).toMatch(/left\s*:\s*var\(--hud-pills-left/);
    expect(body('[data-hud-zone="pills"]')).toMatch(/width\s*:\s*var\(--hud-pills-w/);
    expect(body('[data-hud-zone="call"]')).toMatch(/top\s*:\s*var\(--hud-row2-top/);
    expect(body('[data-hud-zone="call"]')).toMatch(/left\s*:\s*var\(--hud-call-left/);
    expect(body('[data-hud-zone="call"]')).toMatch(/max-width\s*:\s*var\(--hud-call-max-w/);
    expect(body('#callPanel')).toMatch(/max-height\s*:\s*var\(--hud-call-max-h/);
    const centre = body('[data-hud-zone="centre"]');
    expect(centre).toMatch(/top\s*:\s*var\(--hud-centre-top/);
    expect(centre).toMatch(/bottom\s*:\s*var\(--hud-bottom-reserve/);
    expect(body('#arenaShop')).toMatch(/width\s*:\s*min\(460px,\s*100%\)/);
    expect(body('#arenaBoard')).toMatch(/min-width\s*:\s*min\(420px,\s*100%\)/);
    expect(body('#shareStage')).toMatch(/var\(--hud-call-max-w/);
    expect(body('#shareStage .stageFrame')).toMatch(/var\(--hud-call-max-h/);
  });

  it('the hint line is one line in the middle cell, under the health box, collapsed while no hint shows', () => {
    const r = rules(css);
    const line = r.filter((x) => x.selector === '#hintLine').map((x) => x.body).join(';');
    expect(line).toMatch(/order\s*:\s*2/);
    expect(line).toMatch(/min-width\s*:\s*0/);
    expect(line).toMatch(/max-width\s*:\s*100%/);
    expect(r.some((x) => /#hintLine:not\(:has\(/.test(x.selector) && /display\s*:\s*none/.test(x.body))).toBe(true);
    expect(r.find((x) => x.selector === '[data-hud-zone="bottom-centre"]')?.body).toMatch(/min-width\s*:\s*0/);
  });

  it('each of the three hints is exactly HINT_LINE_H high, in the flow (never fixed), and ends its text in an ellipsis', () => {
    const r = rules(css);
    const all = r.filter((x) => x.selector === '#hintLine > *').map((x) => x.body).join(';');
    expect(all).toMatch(new RegExp(`(^|[;\\s])height\\s*:\\s*${HINT_LINE_H}px`));
    expect(all).toMatch(/box-sizing\s*:\s*border-box/);
    expect(all).toMatch(/position\s*:\s*static/);
    expect(all).toMatch(/white-space\s*:\s*nowrap/);
    expect(all).toMatch(/min-width\s*:\s*0/);
    expect(all).toMatch(/max-width\s*:\s*100%/);
    expect(r.find((x) => x.selector === '#lockHint > div')?.body).toMatch(/text-overflow\s*:\s*ellipsis/);
    expect(r.find((x) => x.selector === '#lockHint .invertLook')?.body).toMatch(/flex\s*:\s*none/);
  });

  it('the centre form of the look hint and its measured places are gone', () => {
    expect(css).not.toMatch(/data-hint-in|--hud-hint-top|--hud-hint-left/);
    const base = rules(css).find((x) => x.selector === '#lockHint')?.body ?? '';
    expect(base).not.toMatch(/position\s*:\s*fixed/);
  });

  it('the music card picks its column by a class only', () => {
    const r = rules(css);
    expect(r.some((x) => x.selector === '#jamCard.right' && /grid-area:\s*jamR/.test(x.body))).toBe(true);
    expect(r.some((x) => x.selector === '#jamCard' && /grid-area:\s*jamL/.test(x.body))).toBe(true);
  });
});


describe('the overlay takes clicks only on its pieces', () => {
  it('a zone lets clicks through; its children take them (the bar and the view switch included)', () => {
    const r = rules(css);
    expect(r.some((x) => x.selector === '[data-hud-zone]' && /pointer-events\s*:\s*none/.test(x.body))).toBe(true);
    expect(r.some((x) => /:where\(#hud > \*, \[data-hud-zone\] > \*\)/.test(x.selector) && /pointer-events\s*:\s*auto/.test(x.body))).toBe(true);
  });
});

describe('build mode: a drag that starts on the call panel reaches the furniture under it', () => {
  const r = rules(css);
  const panel = r.filter((x) => /^body\.building #callPanel\b/.test(x.selector));
  const lets = panel.find((x) => /pointer-events\s*:\s*none/.test(x.body));
  const gives = panel.find((x) => /pointer-events\s*:\s*auto/.test(x.body));

  it('the panel and everything in it lets the mouse through while building', () => {
    expect(lets, 'a body.building #callPanel rule with pointer-events: none').toBeDefined();
    expect(lets!.selector).toMatch(/body\.building #callPanel\s*,\s*body\.building #callPanel \*/);
  });

  it('the buttons and every other control that takes a click keep pointer-events: auto', () => {
    expect(gives, 'a body.building #callPanel rule with pointer-events: auto').toBeDefined();
    for (const control of ['button', 'a', 'input', 'select', 'textarea', '[role="button"]']) {
      expect(gives!.selector, control).toContain(control);
    }
  });

  it('the controls are given back after the panel is let through (same weight, later in the sheet)', () => {
    expect(css.indexOf(gives!.selector)).toBeGreaterThan(css.indexOf(lets!.selector));
    expect(lets!.selector).not.toMatch(/:where/);
  });
});

describe('the --hud-* values src/hudZones.ts writes', () => {
  const zonesSrc = fs.readFileSync(path.join(root, 'src/hudZones.ts'), 'utf8');
  const written = [...new Set([...zonesSrc.matchAll(/'(--hud-[a-z0-9-]+)'\s*:/g)].map((m) => m[1]))];

  it('finds the values it writes', () => {
    expect(written.length).toBeGreaterThan(5);
  });
  // Every value that is written is read by a rule: nothing waits for a later step.
  const NOT_READ_YET = new Set<string>();
  it('are each read by a rule in src/style.css', () => {
    const unread = written.filter((name) => !NOT_READ_YET.has(name) && !new RegExp(`var\\(\\s*${name}\\b`).test(css));
    expect(unread).toEqual([]);
  });
  it('the music card is capped by --hud-jam-max-h', () => {
    const body = rules(css).find((r) => r.selector === '#jamCard')?.body ?? '';
    expect(body).toMatch(/max-height\s*:[^;]*var\(--hud-jam-max-h/);
  });
});

describe('the arena banner and the score line give way without losing a part (review F2, F3)', () => {
  const r = rules(css);
  const decl = (sel: string) => r.filter((x) => x.selector === sel).map((x) => x.body).join(';');

  it('no ellipsis rule reaches #arenaBanner itself: the generic pill rule leaves it out and it has none of its own', () => {
    for (const rule of r.filter((x) => /text-overflow\s*:\s*ellipsis/.test(x.body))) {
      const parts = rule.selector.split(',').map((p) => p.trim());
      for (const part of parts) {
        if (/^\[data-hud-zone="pills"\]\s*>\s*(\*|:not\()/.test(part)) expect(part, rule.selector).toContain(':not(#arenaBanner)');
        expect(part, rule.selector).not.toMatch(/^#arenaBanner$/);
      }
    }
    expect(decl('#arenaBanner')).not.toMatch(/text-overflow/);
  });
  it('its text part shrinks with an ellipsis and its dot and Join button never shrink', () => {
    expect(decl('#arenaBanner .abText')).toMatch(/min-width\s*:\s*0/);
    expect(decl('#arenaBanner .abText')).toMatch(/text-overflow\s*:\s*ellipsis/);
    expect(decl('#arenaBanner .abDot, #arenaBanner button')).toMatch(/flex\s*:\s*none/);
  });
  it('the score line: team scores and the countdown never shrink; the phase text has no minimum width and is the only part that gives way', () => {
    expect(decl('#ahBlue, #ahOrange, #ahClock')).toMatch(/flex\s*:\s*none/);
    const phase = decl('#ahPhase');
    expect(phase).toMatch(/min-width\s*:\s*0/);
    expect(phase).not.toMatch(/min-width\s*:\s*[1-9]/);
    expect(phase).toMatch(/text-overflow\s*:\s*ellipsis/);
    expect(decl('.ahTop')).toMatch(/gap\s*:\s*(\d|1[0-2])px/);
  });
});

describe('the centre dialogs are placed on the page middle by values the zones script writes (review F1)', () => {
  const r = rules(css);
  it('a dialog is shifted by its own --hud-dx', () => {
    const dialogs = r.find((x) => x.selector === '[data-hud-zone="centre"] > .panel')?.body ?? '';
    expect(dialogs).toMatch(/left\s*:\s*var\(--hud-dx/);
  });
});

describe('the people list: a name stays readable next to Wave and Ring (FC2.10)', () => {
  const r = rules(css);
  const decl = (sel: string) => r.filter((x) => x.selector === sel).map((x) => x.body).join(';');
  it('is up to 320 px wide, never wider than the page less both insets, and still as wide as its content (a short list stays narrow)', () => {
    const body = decl('#people');
    expect(body).toMatch(/max-width\s*:\s*min\(320px,\s*calc\(100vw - 32px\)\)/);
    expect(body).toMatch(/width\s*:\s*max-content/);
  });
  it('the status text gives way first (it shrinks to nothing before the name does), and the tag and the buttons never shrink', () => {
    const what = decl('.person .what');
    expect(what).toMatch(/min-width\s*:\s*0/);
    const shrink = Number(/flex-shrink\s*:\s*(\d+)/.exec(what)?.[1] ?? /flex\s*:\s*0\s+(\d+)/.exec(what)?.[1] ?? 1);
    // Shrink is shared by shrink factor times width, so the status text (about 19 px) at 100 still let the name (about 83 px at 1) give 0.7 px and lose
    // its last letter; at 10000 the name's share of any overflow is under 1/64 px (a layout unit), so it gives way only after the text has given all.
    expect(shrink).toBeGreaterThanOrEqual(10000);
    expect(decl('.person .tag')).toMatch(/flex\s*:\s*none/);
    // Wave, Ring and Go to are one unbreakable piece: they stay on one line, and wrap as a whole under the person's own line when both do not fit.
    const acts = decl('.person .acts');
    expect(acts).toMatch(/flex\s*:\s*none/);
    expect(acts).toMatch(/flex-wrap\s*:\s*nowrap/);
    expect(decl('.person')).toMatch(/flex-wrap\s*:\s*wrap/);
    const info = decl('.person .info');
    expect(info).toMatch(/min-width\s*:\s*0/);
    expect(info).toMatch(/max-width\s*:\s*100%/);
  });
  it('a very long name still ends in an ellipsis, and it is the last part to shrink', () => {
    const name = decl('.person .pname');
    expect(name).toMatch(/min-width\s*:\s*0/);
    expect(name).toMatch(/text-overflow\s*:\s*ellipsis/);
    expect(name).toMatch(/overflow\s*:\s*hidden/);
    expect(name).not.toMatch(/flex-shrink\s*:\s*(?!1\b)\d+/);
    expect(name).not.toMatch(/(?:^|[;\s])flex\s*:/); // the name keeps the default shrink of 1
  });
});

describe('the desk cue', () => {
  it('is one of the hint line\'s pieces: the same HINT_LINE_H height, no pill of its own at the top', () => {
    const own = rules(css).filter((r) => r.selector === '#deskCue').map((r) => r.body).join(';');
    expect(own).not.toMatch(/(?:^|[;\s])height\s*:/); // the hint line's rule gives the height
    expect(own).not.toMatch(/order\s*:/);
  });
  it('spaces the label and the button with a gap (on the hint line\'s rule), not a margin', () => {
    const cue = rules(css).filter((r) => r.selector === '#hintLine > *').map((r) => r.body).join(';');
    expect(cue).toMatch(/(?:^|[;\s])gap\s*:\s*10px/);
    const btn = rules(css).filter((r) => r.selector === '#deskCue .cueBtn').map((r) => r.body).join(';');
    expect(btn).not.toMatch(/margin/);
  });
});

describe('the calm look: colours come from tokens (FR14)', () => {
  // #ahFlash is the arena's muzzle flash, a game effect over the world and not interface chrome.
  const outsideRoot = rules(css).filter((r) => r.selector !== ':root' && r.selector !== '#ahFlash');

  it('draws no hex colour outside :root except white, black and the status colours of shared/status.ts', () => {
    const allowed = new Set(['#fff', '#ffffff', '#000', '#000000', ...Object.values(STATUS_PRESETS).map((p) => p.color.toLowerCase())]);
    const bad: string[] = [];
    for (const r of outsideRoot) {
      for (const h of r.body.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []) if (!allowed.has(h.toLowerCase())) bad.push(`${r.selector} ${h}`);
    }
    expect(bad).toEqual([]);
  });

  it('uses only neutral shades or a token colour in rgba()', () => {
    const allowed = new Set(['0, 0, 0', '255, 255, 255', '143, 154, 255', '229, 83, 75', '64, 186, 68']);
    const bad: string[] = [];
    for (const r of outsideRoot) {
      for (const m of r.body.matchAll(/rgba\(\s*(\d+,\s*\d+,\s*\d+)\s*,/g)) if (!allowed.has(m[1])) bad.push(`${r.selector} rgba(${m[1]})`);
    }
    expect(bad).toEqual([]);
  });

  it('keeps the navy and yellow of the old look out of :root', () => {
    const rootBody = rules(css).find((r) => r.selector === ':root')?.body ?? '';
    expect(rootBody).not.toMatch(/#f1c453|#14152a|#1a1c2c|#3d4268/i);
  });

  it('uses the plain accent only as a fill behind a white label', () => {
    for (const r of outsideRoot) {
      for (const decl of r.body.split(';')) {
        if (!/var\(--accent\)/.test(decl)) continue;
        expect(decl.trim(), r.selector).toMatch(/^background(-color)?\s*:\s*var\(--accent\)\s*$/);
        expect(r.body, `${r.selector} needs a white label`).toMatch(/(^|[;\s])color\s*:\s*#fff\s*(;|$)/);
      }
    }
  });

  it('draws no focus ring or on-state outline in the plain accent', () => {
    for (const r of outsideRoot) {
      if (!/:focus|\.on\b|\[aria-pressed/.test(r.selector)) continue;
      expect(r.body, r.selector).not.toMatch(/var\(--accent\)(?!-)/);
    }
  });

  it('makes a filled red button with --red-fill, never --red', () => {
    for (const r of outsideRoot) expect(r.body, r.selector).not.toMatch(/background(-color)?\s*:\s*var\(--red\)/);
  });
});

describe('the top-right column: the view switch, the small map under it, the side slot under both (Q4, FR5)', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const main = fs.readFileSync(path.join(root, 'src/main.ts'), 'utf8');
  const zone = html.slice(html.indexOf('data-hud-zone="top-right"'), html.indexOf('data-hud-zone="pills"'));
  const body = (sel: string) => rules(css).filter((r) => r.selector === sel).map((r) => r.body).join(';');

  it('holds the switch, the small map and the side slot, in that order, and nothing else', () => {
    const order = ['id="viewToggle"', 'id="minimap"', 'data-hud-zone="side"'].map((n) => zone.indexOf(n));
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(zone).not.toMatch(/minimapRoom|topright/);
  });

  it('names the switch "Map" and "First person" (a picture and a word each) and says which is on', () => {
    const buttons = [...zone.matchAll(/<button data-mode="(\w+)"([^>]*)>([\s\S]*?)<\/button>/g)];
    expect(buttons.map((b) => b[1])).toEqual(['2d', '3d']);
    for (const [, , attrs] of buttons) expect(attrs).toContain('aria-pressed="false"');
    expect(buttons.map((b) => b[3].replace(/<[^>]*>/g, '').trim())).toEqual(['Map', 'First person']);
    for (const b of buttons) expect(b[3]).toContain('class="vsIcon"');
  });

  it('makes the small map its own canvas: a button you can reach by keyboard, named, shown in first person only', () => {
    const tag = /<canvas id="minimap"[^>]*>/.exec(html)?.[0] ?? '';
    expect(tag).toContain('role="button"');
    expect(tag).toContain('tabindex="0"');
    expect(tag).toContain('aria-label="Open the map"');
    expect(tag).toMatch(/\bhidden\b/);
    expect(main).toMatch(/minimapEl\.hidden = mode !== '3d'/);
  });

  it('stacks the pieces with the zone\'s gap (HUD_GAP) and gives the switch exactly VIEW_SWITCH_H', () => {
    expect(body('[data-hud-zone="top-right"]')).toMatch(new RegExp(`gap\\s*:\\s*${HUD_GAP}px`));
    expect(body('#viewToggle')).toMatch(new RegExp(`height\\s*:\\s*${VIEW_SWITCH_H}px`));
    expect(body('#viewToggle')).not.toMatch(/(^|[;\s])border\s*:/);
    expect(body('[data-hud-zone="side"]')).not.toMatch(/margin/);
  });

  it('places nothing in the column by an offset or a --hud-* value: only the zone\'s bottom follows the notices (the slot scrolls inside it)', () => {
    for (const sel of ['#viewToggle', '#minimap']) expect(body(sel), sel).not.toMatch(/(^|[;\s{])(top|right|bottom|left|inset|margin[a-z-]*|transform)\s*:|var\(--hud-/);
    expect(body('[data-hud-zone="side"] > .panel')).toMatch(/overflow-y\s*:\s*auto/);
  });

  it('the small map is drawn into its own canvas from the layout\'s scale and frame; the game canvas draws no minimap and ?uicheck publishes none', () => {
    const fn = main.slice(main.indexOf('function drawMinimap()'), main.indexOf('/** What Office Arena draws this frame'));
    expect(fn).toContain('minimapCtx');
    expect(fn).toMatch(/MINIMAP_SCALE/);
    expect(fn).toMatch(/MINIMAP_FRAME/);
    expect(fn).not.toMatch(/\bctx\./);
    expect(main).not.toMatch(/minimapBox|MINIMAP_ESTIMATE/);
    expect(main).toMatch(/canvasBoxes: \(\) => canvasBoxes\(mode, renderer2d\.mapLabelBox\)/);
  });

  it('a click, Enter or Space on the small map opens the map view; the switch, the map and the bar are watched for size', () => {
    expect(main).toMatch(/minimapEl\.addEventListener\('click', \(\) => setMode\('2d'\)\)/);
    expect(main).toMatch(/minimapEl\.addEventListener\('keydown'[\s\S]{0,260}setMode\('2d'\)/);
    expect(main).toMatch(/for \(const id of \[[^\]]*'bar'[^\]]*'viewToggle'[^\]]*'minimap'[^\]]*\]\) observer\.observe/);
  });

  it('no share, notice, banner or panel rule reaches the switch or the map: nothing but the mode, the window and the world feeds the column', () => {
    const src = fs.readFileSync(path.join(root, 'src/hudLayout.ts'), 'utf8');
    const fn = src.slice(src.indexOf('export interface TopRightInput'), src.indexOf('export interface HudReservesInput'));
    const inputs = [...fn.slice(0, fn.indexOf('export interface TopRightColumn')).matchAll(/^\s+(\w+)\??:/gm)].map((m) => m[1]);
    expect(inputs.sort()).toEqual(['barH', 'mapH', 'mapW', 'mode', 'switchW', 'viewH', 'viewW']);
  });
});
