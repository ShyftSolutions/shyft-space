import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrast } from '../../shared/themes';
import { STATUS_IDS, STATUS_PRESETS } from '../../shared/status';
import { NAME_TAG, UI_FONT, clearNameTagWidths, nameTagBox } from '../../src/render2d';

/** A canvas context that measures 8 px a letter at the font's size (and counts the measurements). */
function fakeCtx(perChar = 0.5) {
  const calls = { measure: 0 };
  const ctx = {
    font: '',
    measureText(text: string) {
      calls.measure++;
      const px = Number(/(\d+)px/.exec(this.font)?.[1] ?? 10);
      return { width: text.length * px * perChar };
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, raw: ctx };
}

describe('the name tag look (FR15)', () => {
  it('is dark #27252a with white text in Inter', () => {
    expect(NAME_TAG.fill).toBe('#27252a');
    expect(NAME_TAG.text).toBe('#ffffff');
    expect(UI_FONT).toMatch(/^"Inter"/);
  });

  it('keeps the white text at 4.5:1 and every status dot at 3:1 on the tag', () => {
    expect(contrast(NAME_TAG.text, NAME_TAG.fill)).toBeGreaterThanOrEqual(4.5);
    for (const id of STATUS_IDS) expect(contrast(STATUS_PRESETS[id].color, NAME_TAG.fill), id).toBeGreaterThanOrEqual(3);
  });

  it('has a small tail', () => {
    expect(NAME_TAG.tail).toBeGreaterThan(0);
    expect(NAME_TAG.tail).toBeLessThanOrEqual(6);
  });
});

describe('nameTagBox', () => {
  it('keeps the text size of today: about 0.78 of the call size, never under 14 px', () => {
    clearNameTagWidths();
    const { ctx } = fakeCtx();
    expect(nameTagBox(ctx, 'Ana', 18, false).px).toBe(14);
    expect(nameTagBox(ctx, 'Ana', 13, false).px).toBe(14);
    expect(nameTagBox(ctx, 'Ana', 22, false).px).toBe(17);
  });

  it('grows with the text and with the status dot', () => {
    clearNameTagWidths();
    const { ctx } = fakeCtx();
    const short = nameTagBox(ctx, 'Ana', 18, false);
    const long = nameTagBox(ctx, 'Anastasia Longname', 18, false);
    const withDot = nameTagBox(ctx, 'Ana', 18, true);
    expect(long.w).toBeGreaterThan(short.w);
    expect(withDot.w).toBeGreaterThan(short.w);
    expect(withDot.h).toBe(short.h);
  });
});

describe('the width cache and the font load (N8)', () => {
  it('measures a name once, and again after the cache is cleared', () => {
    clearNameTagWidths();
    const { ctx, calls } = fakeCtx();
    nameTagBox(ctx, 'Ana', 18, false);
    nameTagBox(ctx, 'Ana', 18, false);
    expect(calls.measure).toBe(1);
    clearNameTagWidths();
    nameTagBox(ctx, 'Ana', 18, false);
    expect(calls.measure).toBe(2);
  });

  it('gives the new width once the font has loaded and the cache is cleared', () => {
    clearNameTagWidths();
    const before = fakeCtx(0.5);
    const wBefore = nameTagBox(before.ctx, 'Ana Maria', 18, false).w;
    const after = fakeCtx(0.7); // the real font is wider than the fallback
    expect(nameTagBox(after.ctx, 'Ana Maria', 18, false).w).toBe(wBefore); // still the cached width
    clearNameTagWidths();
    expect(nameTagBox(after.ctx, 'Ana Maria', 18, false).w).toBeGreaterThan(wBefore);
  });

  it('is cleared by src/main.ts once the font wait is over, and when a font file finishes loading later', () => {
    const main = fs.readFileSync(path.resolve(__dirname, '../../src/main.ts'), 'utf8');
    const start = main.indexOf('async function loadUiFont()');
    const body = main.slice(start, main.indexOf('\n}\n', start));
    expect(body).toMatch(/document\.fonts\.ready/);
    expect(body.indexOf('clearNameTagWidths()')).toBeGreaterThan(body.indexOf('await Promise.race'));
    expect(body).toMatch(/document\.fonts\.addEventListener\('loadingdone', clearNameTagWidths\)/);
  });
});
