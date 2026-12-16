// Reads src/style.css for the Pointing board tests (node, no DOM): a rule's declarations by its exact selector, the :root colours,
// and the contrast ratio of two #rrggbb colours (WCAG 2).
import { readFileSync } from 'node:fs';

const css = (): string => readFileSync('src/style.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations of every rule whose selector list is exactly `selector` (joined), or '' when there is none. */
export function cssRule(selector: string): string {
  const out: string[] = [];
  for (const m of css().matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (m[1].trim().replace(/\s+/g, ' ') === selector) out.push(m[2]);
  return out.join(';');
}

/** The custom properties declared in :root. */
export function cssVars(): Record<string, string> {
  const vars: Record<string, string> = {};
  const root = /:root\s*\{([^}]*)\}/.exec(css());
  for (const m of (root?.[1] ?? '').matchAll(/(--[\w-]+):\s*([^;]+);/g)) vars[m[1]] = m[2].trim();
  return vars;
}

const lum = (hex: string): number => {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export function contrast(a: string, b: string): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
