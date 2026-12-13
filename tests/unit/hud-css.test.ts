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
