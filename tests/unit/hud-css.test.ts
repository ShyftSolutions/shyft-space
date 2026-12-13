import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Z_SCALE } from '../../src/hudSlots';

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
  const placed = ['#topright', '#statusPanel', '#adminPanel', '#arenaPanel', '#petsPanel', '#deskLookPanel', '#builderPanel', '#people', '#chat', '#jamCard', '#notices', '#buildBtn', '#help'];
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
    const slot = html.slice(at('data-hud-zone="side"'), at('<div id="zone"'));
    for (const id of ['statusPanel', 'adminPanel', 'arenaPanel', 'petsPanel', 'deskLookPanel', 'builderPanel']) expect(slot, id).toContain(`id="${id}"`);
  });

  it('the music card, chat and the two small columns are in the bottom grid; the music card is a direct child of it', () => {
    const grid = html.slice(at('data-hud-zone="bottom"'), at('id="lockHint"'));
    for (const id of ['jamCard', 'chat', 'deskHint', 'buildBtn', 'help']) expect(grid, id).toContain(`id="${id}"`);
    expect(grid).toMatch(/data-hud-zone="bottom-centre"[\s\S]*id="deskHint"/);
    expect(grid).toMatch(/data-hud-zone="bottom-right"[\s\S]*id="buildBtn"[\s\S]*id="help"/);
  });

  it('the More button ends the actions pill, hidden until something moves', () => {
    expect(html).toMatch(/<button id="adminBtn"[^>]*>Admin<\/button>\s*<button id="moreBtn"[^>]*aria-haspopup="menu"[^>]*aria-expanded="false"[^>]*hidden/);
  });

  it('the music card picks its column by a class only', () => {
    const r = rules(css);
    expect(r.some((x) => x.selector === '#jamCard.right' && /grid-area:\s*jamR/.test(x.body))).toBe(true);
    expect(r.some((x) => x.selector === '#jamCard' && /grid-area:\s*jamL/.test(x.body))).toBe(true);
  });
});


describe('the top bar takes clicks only on its pills (N4)', () => {
  it('#topright lets clicks through; its two pills (and the More menu inside #modes) take them', () => {
    const r = rules(css);
    expect(r.some((x) => x.selector === '#topright' && /pointer-events\s*:\s*none/.test(x.body))).toBe(true);
    expect(r.some((x) => x.selector === '#topright > *' && /pointer-events\s*:\s*auto/.test(x.body))).toBe(true);
  });
  it('the More menu sits inside #modes, so it inherits the pill\'s clicks', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    expect(html).toMatch(/<div id="topright">\s*<div id="modes"[\s\S]*id="moreMenu"[\s\S]*<\/div>\s*<div id="viewToggle"/);
  });
});

describe('the --hud-* values src/hudZones.ts writes', () => {
  const zonesSrc = fs.readFileSync(path.join(root, 'src/hudZones.ts'), 'utf8');
  const written = [...new Set([...zonesSrc.matchAll(/'(--hud-[a-z0-9-]+)'\s*:/g)].map((m) => m[1]))];

  it('finds the values it writes', () => {
    expect(written.length).toBeGreaterThan(5);
  });
  // Written and not read yet: the bottom band's whole reserve, kept for the centre zone (step 2b). Remove it here when a rule reads it.
  const NOT_READ_YET = new Set(['--hud-bottom-reserve']);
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
