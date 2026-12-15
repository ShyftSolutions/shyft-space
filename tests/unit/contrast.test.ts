import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { THEMES, contrast } from '../../shared/themes';
import { mix } from '../../src/palette';
import { STATUS_IDS, STATUS_PRESETS } from '../../shared/status';

// Labels are drawn as ink with a 2 px halo around it, so whatever the floor is, the text always sits on its halo.
describe('label contrast (FR-006, SC-007)', () => {
  it('keeps ink against its halo at 4.5:1 or better in every theme', () => {
    for (const t of THEMES) expect(contrast(t.labelInk, t.labelHalo), t.id).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps the halo itself distinct from the floor colors a theme uses, so the outline shows', () => {
    for (const t of THEMES) {
      const floors = [t.colors.wood, t.colors.tile, t.colors.stone, t.colors.soft].filter((c): c is string => !!c);
      for (const c of floors) expect(contrast(t.labelHalo, c), `${t.id} halo on ${c}`).toBeGreaterThanOrEqual(1.2);
    }
  });

  it('keeps the name tag and marker pills readable whatever the theme', () => {
    const pill = '#141628'; // drawNameTag's rgba(20, 22, 40) at 0.82 over the lightest floor still reads as at least this dark
    const overLight = mix(pill, '#ffffff', 0.18);
    expect(contrast('#ffffff', overLight)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('status colors on the name tag (FR-012, SC-005)', () => {
  const tag = '#141628';
  it('keeps every status dot and icon ring at 3:1 on the tag, and white label text at 4.5:1', () => {
    for (const id of STATUS_IDS) expect(contrast(STATUS_PRESETS[id].color, tag), id).toBeGreaterThanOrEqual(3);
    expect(contrast('#ffffff', tag)).toBeGreaterThanOrEqual(4.5);
  });
});

// The calm look's colour pairs (plan "Colour pairs (F3)"). The values are read from :root, so a token that drifts fails here.
describe('interface colour pairs (FR14, F3)', () => {
  const css = fs.readFileSync(path.resolve(__dirname, '../../src/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rootBody = /:root\s*{([^{}]*)}/.exec(css)?.[1] ?? '';
  const token = (name: string): string => {
    const m = new RegExp(`${name}\\s*:\\s*(#[0-9a-fA-F]{6})\\s*;`).exec(rootBody);
    expect(m, `${name} in :root`).not.toBeNull();
    return m![1].toLowerCase();
  };

  it('defines the tokens of the table', () => {
    expect(token('--panel')).toBe('#141414');
    expect(token('--raise')).toBe('#202020');
    expect(token('--raise2')).toBe('#2b2b2c');
    expect(token('--text')).toBe('#f4f4f5');
    expect(token('--muted')).toBe('#a1a1a6');
    expect(token('--accent')).toBe('#3140e0');
    expect(token('--accent-soft')).toBe('#8f9aff');
    expect(token('--green')).toBe('#40ba44');
    expect(token('--red')).toBe('#e5534b');
    expect(token('--red-fill')).toBe('#c13c35');
  });

  it('keeps text at 4.5:1 on the three surfaces, and muted text too', () => {
    for (const bg of ['--panel', '--raise', '--raise2']) {
      expect(contrast(token('--text'), token(bg)), `text on ${bg}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(token('--muted'), token(bg)), `muted on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps a primary button label (white on the accent fill) at 4.5:1', () => {
    expect(contrast('#ffffff', token('--accent'))).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps the focus ring, on-marks, links and the active tab (accent-soft) at 3:1 on the surfaces', () => {
    for (const bg of ['--panel', '--raise', '--raise2']) expect(contrast(token('--accent-soft'), token(bg)), bg).toBeGreaterThanOrEqual(3);
  });

  it('keeps the green "here" dot and the toggles that are on at 3:1', () => {
    for (const bg of ['--panel', '--raise']) expect(contrast(token('--green'), token(bg)), bg).toBeGreaterThanOrEqual(3);
  });

  it('keeps the muted mic/camera slash (red graphic) at 3:1, and red text at 4.5:1 on the chrome only', () => {
    for (const bg of ['--panel', '--raise']) expect(contrast(token('--red'), token(bg)), bg).toBeGreaterThanOrEqual(3);
    expect(contrast(token('--red'), token('--panel'))).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps white on a filled red button at 4.5:1 (the plain red would not)', () => {
    expect(contrast('#ffffff', token('--red-fill'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#ffffff', token('--red'))).toBeLessThan(4.5);
  });

  it('keeps the name tag (white on #27252a) at 4.5:1', () => {
    expect(contrast('#ffffff', '#27252a')).toBeGreaterThanOrEqual(4.5);
  });

  it('never uses the accent fill as a mark on its own: it is under 3:1 on the surfaces', () => {
    for (const bg of ['--panel', '--raise']) expect(contrast(token('--accent'), token(bg)), bg).toBeLessThan(3);
  });
});
