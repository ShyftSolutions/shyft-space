import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Source-level guard: the overlay measure gate (createMeasureGate in src/hudLayout.ts) must stay on the frame path, and
// nothing new may read layout (getBoundingClientRect forces one) outside it.
const main = fs.readFileSync(path.resolve(__dirname, '../../src/main.ts'), 'utf8');
const lines = main.split('\n');

describe('the overlay measure gate in src/main.ts', () => {
  it('is created once', () => {
    expect(main.match(/createMeasureGate\(\)/g)).toHaveLength(1);
    expect(main).toMatch(/const measureGate = createMeasureGate\(\);/);
  });

  it('is invalidated by a ResizeObserver and by the window resize', () => {
    expect(main).toMatch(/new ResizeObserver\(\(\) => measureGate\.invalidate\(\)\)/);
    expect(main).toMatch(/window\.addEventListener\('resize', \(\) => measureGate\.invalidate\(\)\)/);
  });

  it('is asked before the frame path measures anything', () => {
    expect(main).toMatch(/measureGate\.shouldMeasure\(layoutKey\(\)\)/);
  });

  // Every getBoundingClientRect call in src/main.ts, with why it is safe. A new call fails this test until it is listed here
  // with a reason (and the reason is not "it runs every frame").
  const ALLOWED: { code: string; why: string }[] = [
    {
      code: "el && !el.hidden ? el.getBoundingClientRect() : null",
      why: 'renderZone: inside `if (measure)`, which is measureGate.shouldMeasure(layoutKey())',
    },
    {
      code: 'const box = card.getBoundingClientRect();',
      why: 'placeJamCard: called from renderZone only after the `if (!measure) return;` gate',
    },
  ];

  it('has only the listed getBoundingClientRect calls', () => {
    const found = lines.filter((l) => l.includes('getBoundingClientRect')).map((l) => l.trim());
    expect(found).toHaveLength(ALLOWED.length);
    for (const a of ALLOWED) {
      expect(found.filter((l) => l.includes(a.code)), a.why).toHaveLength(1);
    }
  });

  it('measures in renderZone only inside the gate, and places the jam card only after it', () => {
    const start = main.indexOf('function renderZone()');
    const end = main.indexOf('/** How many desks a box of the page', start);
    const body = main.slice(start, end);
    const gate = body.indexOf('const measure = measureGate.shouldMeasure(layoutKey());');
    expect(gate).toBeGreaterThan(-1);
    expect(body.indexOf('getBoundingClientRect')).toBeGreaterThan(gate);
    expect(body.indexOf('if (!measure) return;')).toBeGreaterThan(gate);
    expect(body.indexOf('placeJamCard();')).toBeGreaterThan(body.indexOf('if (!measure) return;'));
  });
});
