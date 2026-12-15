import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DESK_CUE_LINE_H, LOCK_HINT_LINE_H } from '../../src/hudLayout';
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
  const placed = ['#zone', '#areaBanner', '#arenaBanner', '#deskCue', '.ahTop', '#callPanel', '#deskCard', '#arenaShop', '#arenaBoard', '#lockHint', '#topright', '#statusPanel', '#adminPanel', '#arenaPanel', '#petsPanel', '#deskLookPanel', '#builderPanel', '#people', '#chat', '#jamCard', '#notices', '#buildBtn', '#help'];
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

  it('the six side panels sit in the side slot, in the top-right zone', () => {
    const slot = html.slice(at('data-hud-zone="side"'), at('data-hud-zone="pills"'));
    for (const id of ['statusPanel', 'adminPanel', 'arenaPanel', 'petsPanel', 'deskLookPanel', 'builderPanel']) expect(slot, id).toContain(`id="${id}"`);
  });

  it('the music card, chat and the two small columns are in the bottom grid; the music card is a direct child of it', () => {
    const grid = html.slice(at('data-hud-zone="bottom"'), at('data-hud-zone="centre"'));
    for (const id of ['jamCard', 'chat', 'deskHint', 'buildBtn', 'help']) expect(grid, id).toContain(`id="${id}"`);
    expect(grid).toMatch(/data-hud-zone="bottom-centre"[\s\S]*id="deskHint"/);
    expect(grid).toMatch(/data-hud-zone="bottom-right"[\s\S]*id="buildBtn"[\s\S]*id="help"/);
  });

  it('the bar is static markup: #modes holds two groups (mic, camera; then Desk to Admin) around the separator, #viewToggle follows it', () => {
    expect(html).not.toMatch(/id="more/);
    const bar = html.slice(at('<div id="topright">'), at('data-hud-zone="side"'));
    expect(bar).toMatch(/<div id="modes"[^>]*>\s*<div id="meGroup"[\s\S]*id="micBtn"[\s\S]*id="camBtn"[\s\S]*<\/div>\s*<span class="sep"><\/span>\s*<div id="placesGroup"/);
    const places = bar.slice(bar.indexOf('id="placesGroup"'), bar.indexOf('id="viewToggle"'));
    const order = ['deskBtn', 'characterBtn', 'statusBtn', 'petsBtn', 'arenaBtn', 'adminBtn'].map((id) => places.indexOf(`id="${id}"`));
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(bar).toMatch(/<div id="viewToggle" class="pill" role="group" aria-label="View">/);
  });

  it('the pills, the call panel and the centre dialogs are in their zones, in static markup (ids unchanged)', () => {
    const zoneOf = (name: string) => {
      const start = at(`data-hud-zone="${name}"`);
      expect(start, name).toBeGreaterThan(-1);
      const next = html.indexOf('data-hud-zone=', start + 10);
      return html.slice(start, next < 0 ? html.length : next);
    };
    const pills = zoneOf('pills');
    for (const id of ['zone', 'areaBanner', 'arenaBanner', 'deskCue']) expect(pills, id).toContain(`id="${id}"`);
    expect(at('id="zone"')).toBeLessThan(at('id="areaBanner"'));
    expect(zoneOf('call')).toContain('id="callPanel"');
    expect(zoneOf('call')).toContain('id="shareStage"');
    const centre = html.slice(at('data-hud-zone="centre"'), at('id="join"'));
    for (const id of ['deskCard', 'arenaShop', 'arenaBoard', 'lockHint']) expect(centre, id).toContain(`id="${id}"`);
    expect(centre).toMatch(/id="lockHint"[\s\S]*id="invertLook"/);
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

  it('the lock hint\'s one-line form is exactly LOCK_HINT_LINE_H high and holds the checkbox on the same row', () => {
    const one = rules(css).find((x) => x.selector === 'body[data-hint-in="bottom"] #lockHint')?.body ?? '';
    expect(one).toMatch(new RegExp(`(^|[;\\s])height\\s*:\\s*${LOCK_HINT_LINE_H}px`));
    expect(one).toMatch(/display\s*:\s*flex/);
    expect(one).toMatch(/white-space\s*:\s*nowrap/);
  });

  it('the lock hint is placed by --hud-hint-top in both forms (the base rule), never by the dialog zone\'s top', () => {
    const base = rules(css).find((x) => x.selector === '#lockHint')?.body ?? '';
    expect(base).toMatch(/position\s*:\s*fixed/);
    expect(base).toMatch(/top\s*:\s*var\(--hud-hint-top/);
    expect(base).toMatch(/--hud-centre-left/);
    expect(base).toMatch(/--hud-centre-right/);
  });

  it('the one-line form stays between the centre zone\'s edges (clear of an open side panel); its text ends in an ellipsis and the checkbox stays whole', () => {
    const r = rules(css);
    const base = r.find((x) => x.selector === '#lockHint')?.body ?? '';
    const one = r.find((x) => x.selector === 'body[data-hint-in="bottom"] #lockHint')?.body ?? '';
    expect(base).toMatch(/max-width\s*:\s*calc\(100vw - var\(--hud-centre-left[^)]*\) - var\(--hud-centre-right/);
    expect(one).not.toMatch(/left\s*:\s*50%/); // not centred on the page: the zone's edges decide
    expect(one).not.toMatch(/max-width/); // the base rule's bound stays
    expect(one).toMatch(/height\s*:\s*40px/);
    const text = r.find((x) => x.selector === 'body[data-hint-in="bottom"] #lockHint > div')?.body ?? '';
    expect(text).toMatch(/min-width\s*:\s*0/);
    expect(text).toMatch(/overflow\s*:\s*hidden/);
    expect(text).toMatch(/text-overflow\s*:\s*ellipsis/);
    expect(r.find((x) => x.selector === 'body[data-hint-in="bottom"] #lockHint .invertLook')?.body).toMatch(/flex\s*:\s*none/);
  });

  it('the music card picks its column by a class only', () => {
    const r = rules(css);
    expect(r.some((x) => x.selector === '#jamCard.right' && /grid-area:\s*jamR/.test(x.body))).toBe(true);
    expect(r.some((x) => x.selector === '#jamCard' && /grid-area:\s*jamL/.test(x.body))).toBe(true);
  });
});


describe('the top bar takes clicks only on its pills (N4)', () => {
  it('#topright lets clicks through; its two pills take them, and so do the two groups of #modes (they are the pills below 1150 px)', () => {
    const r = rules(css);
    expect(r.some((x) => x.selector === '#topright' && /pointer-events\s*:\s*none/.test(x.body))).toBe(true);
    expect(r.some((x) => x.selector === '#topright > *' && /pointer-events\s*:\s*auto/.test(x.body))).toBe(true);
    expect(r.some((x) => x.selector === '#modes > .pill' && /pointer-events\s*:\s*auto/.test(x.body))).toBe(true);
  });
});

describe('the top bar below 1150 px (two rows by meaning, no menu)', () => {
  const narrow = () => mediaBlocks(css.slice(Math.max(0, css.indexOf('@media (max-width: 1149px)'))))[0] ?? '';
  it('has a media block that only changes display, order, flex and margins, never an offset', () => {
    const block = narrow();
    expect(block).not.toBe('');
    for (const r of rules(block)) {
      expect(r.body, r.selector).not.toMatch(/(^|[;\s{])(top|right|bottom|left|inset|max-height|position)\s*:/);
    }
  });
  it('turns the two groups into pills and #modes into no box of its own; from 1150 px the groups are not boxes', () => {
    const wide = rules(css).filter((r) => r.selector === '#meGroup, #placesGroup');
    expect(wide.some((r) => /display\s*:\s*contents/.test(r.body))).toBe(true);
    const r = rules(narrow());
    expect(r.some((x) => x.selector === '#modes' && /display\s*:\s*contents/.test(x.body))).toBe(true);
    expect(r.some((x) => x.selector === '#meGroup, #placesGroup' && /display\s*:\s*flex/.test(x.body))).toBe(true);
  });
  it('puts the places on the first row (they are the wide row) and mic, camera and the 2D/3D switch on the second', () => {
    const r = rules(narrow());
    const order = (sel: string) => Number(/order\s*:\s*(\d+)/.exec(r.find((x) => x.selector === sel)?.body ?? '')?.[1]);
    expect(order('#placesGroup')).toBeLessThan(order('#topright::after'));
    expect(order('#topright::after')).toBeLessThan(order('#meGroup'));
    expect(order('#meGroup')).toBeLessThan(order('#viewToggle'));
    expect(r.find((x) => x.selector === '#topright::after')?.body).toMatch(/flex\s*:\s*0 0 100%/);
  });
  it('pins the row order (2b-6, one flip): places first, then the break, then mic and camera, then the 2D/3D switch', () => {
    // The other choice is mic, camera and the 2D/3D switch on top: #meGroup 1, #viewToggle 2, #topright::after 3, #placesGroup 4.
    const r = rules(narrow());
    const order = (sel: string) => Number(/order\s*:\s*(\d+)/.exec(r.find((x) => x.selector === sel)?.body ?? '')?.[1]);
    expect([order('#placesGroup'), order('#topright::after'), order('#meGroup'), order('#viewToggle')]).toEqual([1, 2, 3, 4]);
  });
  it('the Status button ends in an ellipsis, and its width is capped only where the bar is tight (a window under 1440 px)', () => {
    const cap = mediaBlocks(css).filter((b) => rules(b).some((x) => x.selector === '#statusBtn' && /max-width\s*:\s*120px/.test(x.body)));
    expect(cap).toHaveLength(1);
    expect(rules(css).filter((x) => x.selector === '#statusBtn' && /max-width/.test(x.body))).toHaveLength(1); // the one inside that block
  });
  it('the Status button ends in an ellipsis', () => {
    const body = rules(css).find((x) => x.selector === '#statusBtn')?.body ?? '';
    expect(body).toMatch(/text-overflow\s*:\s*ellipsis/);
    expect(body).toMatch(/overflow\s*:\s*hidden/);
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
  it('the minimap room takes its height and gap from them', () => {
    const body = rules(css).find((r) => r.selector === '#minimapRoom')?.body ?? '';
    expect(body).toMatch(/height\s*:\s*var\(--hud-minimap-h/);
    expect(body).toMatch(/margin-bottom\s*:\s*var\(--hud-minimap-gap/);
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

describe('the centre dialogs and the lock hint are placed on the page middle by values the zones script writes (review F1)', () => {
  const r = rules(css);
  it('a dialog is shifted by its own --hud-dx and the hint takes its left edge from --hud-hint-left', () => {
    const dialogs = r.find((x) => x.selector === '[data-hud-zone="centre"] > .panel')?.body ?? '';
    expect(dialogs).toMatch(/left\s*:\s*var\(--hud-dx/);
    const hint = r.find((x) => x.selector === '#lockHint')?.body ?? '';
    expect(hint).toMatch(/left\s*:\s*var\(--hud-hint-left/);
    expect(hint).not.toMatch(/margin\s*:[^;]*auto/);
  });
});

describe('the desk cue', () => {
  it('has the fixed height the layout counts (DESK_CUE_LINE_H), border box', () => {
    const bodies = rules(css).filter((r) => r.selector === '#deskCue').map((r) => r.body).join(';');
    expect(/(?:^|[;\s])height\s*:\s*(\d+)px/.exec(bodies)?.[1]).toBe(String(DESK_CUE_LINE_H));
    expect(bodies).toMatch(/box-sizing\s*:\s*border-box/);
  });
  it('spaces the label and the button with a gap, not a margin (the pills sum counts the gap)', () => {
    const cue = rules(css).filter((r) => r.selector === '#deskCue').map((r) => r.body).join(';');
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
