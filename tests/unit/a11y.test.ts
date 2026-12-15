import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { markDevice, markOn } from '../../src/a11y';
import { ICON_NAMES, icon, type IconName } from '../../src/icons';

function fake() {
  const classes = new Set<string>();
  const attrs = new Map<string, string>();
  return {
    classes,
    attrs,
    classList: {
      toggle(name: string, force?: boolean): boolean {
        const want = force ?? !classes.has(name);
        if (want) classes.add(name);
        else classes.delete(name);
        return want;
      },
    },
    setAttribute(name: string, value: string): void {
      attrs.set(name, value);
    },
  };
}

describe('marks', () => {
  it('markOn sets the on class and aria-pressed together', () => {
    const el = fake();
    markOn(el, true);
    expect(el.classes.has('on')).toBe(true);
    expect(el.attrs.get('aria-pressed')).toBe('true');
    markOn(el, false);
    expect(el.classes.has('on')).toBe(false);
    expect(el.attrs.get('aria-pressed')).toBe('false');
  });

  it('markDevice sets the off class (when off) and aria-pressed together', () => {
    const el = fake();
    markDevice(el, true);
    expect(el.classes.has('off')).toBe(false);
    expect(el.attrs.get('aria-pressed')).toBe('true');
    markDevice(el, false);
    expect(el.classes.has('off')).toBe(true);
    expect(el.attrs.get('aria-pressed')).toBe('false');
  });
});

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');

/** The opening tag of the element with this id. */
function tag(id: string): string {
  const m = new RegExp(`<[a-z]+[^>]*\\bid="${id}"[^>]*>`).exec(html);
  if (!m) throw new Error(`no element with id ${id}`);
  return m[0];
}

describe('page', () => {
  it('announces changes', () => {
    expect(tag('notices')).toContain('role="status"');
    expect(tag('notices')).toContain('aria-live="polite"');
    expect(tag('chatLog')).toContain('role="log"');
    expect(tag('chatLog')).toContain('aria-label="Chat messages"');
    expect(tag('zone')).toContain('aria-live="polite"');
    expect(tag('areaBanner')).toContain('aria-live="polite"');
  });

  it('says which switches are on', () => {
    expect(tag('micBtn')).toContain('aria-pressed="false"');
    expect(tag('camBtn')).toContain('aria-pressed="false"');
    // The Build button is hidden while build mode is on, so it never shows a state.
    expect(tag('buildBtn')).not.toContain('aria-pressed');
    const modes = html.match(/<button data-mode="[^"]*"[^>]*>/g) ?? [];
    expect(modes).toHaveLength(2);
    for (const m of modes) expect(m).toContain('aria-pressed="false"');
    expect(tag('tabBuiltIn')).toContain('aria-pressed="true"');
    expect(tag('tabCustom')).toContain('aria-pressed="false"');
    const tabs = /<div class="tabs"[^>]*>/.exec(html)?.[0] ?? '';
    expect(tabs).toContain('role="group"');
    expect(tabs).toContain('aria-label="Character type"');
  });

  it('the character part buttons are a group, not tabs', () => {
    const cats = tag('cats');
    expect(cats).not.toContain('tablist');
    expect(cats).toContain('role="group"');
    expect(cats).toContain('aria-label="Character part"');
  });

  it('every button has a name', () => {
    const buttons = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)];
    expect(buttons.length).toBeGreaterThan(10);
    for (const [whole, attrs, text] of buttons) {
      const named = /aria-label="[^"]+"/.test(attrs) || text.replace(/<[^>]*>/g, '').trim() !== '';
      expect(named, whole).toBe(true);
    }
  });

  it('names the chat box and the pictures', () => {
    expect(tag('chatInput')).toContain('aria-label="Chat"');
    expect(tag('buildBtn')).toContain('aria-label="Build"');
    const names: Record<string, string> = { preview: 'Your character', pvFront: 'Front view', pvSide: 'Side view', pvBack: 'Back view' };
    for (const [id, label] of Object.entries(names)) {
      expect(tag(id), id).toContain('role="img"');
      expect(tag(id), id).toContain(`aria-label="${label}"`);
    }
  });
});

describe('icons', () => {
  // The new bar's pictures (ui-redesign Task 3.2), on top of the ones the share and call panels already use.
  const BAR_ICONS: IconName[] = ['mic', 'cam', 'screen', 'chat', 'desk', 'face', 'paw', 'flag', 'keys', 'map', 'eye', 'place', 'people', 'admin', 'leave', 'lock', 'build'];

  it('has every picture the bar and the top row need', () => {
    for (const name of BAR_ICONS) expect(ICON_NAMES, name).toContain(name);
  });
  it('lists each name once and has a picture behind each', () => {
    expect(new Set(ICON_NAMES).size).toBe(ICON_NAMES.length);
    for (const name of ICON_NAMES) expect(icon(name), name).not.toBe('');
  });
  for (const name of ICON_NAMES) {
    it(`${name}: hidden from screen readers, drawn in the button's colour, no style of its own`, () => {
      const svg = icon(name);
      expect(svg.startsWith('<svg ')).toBe(true);
      expect(svg.endsWith('</svg>')).toBe(true);
      expect(svg).toContain('aria-hidden="true"');
      expect(svg).toContain('focusable="false"');
      expect(svg).toContain('viewBox="0 0 24 24"');
      // never a colour of its own: the button's CSS sets `stroke: currentColor` and the state colours reach every icon
      expect(svg).not.toMatch(/\b(fill|stroke|stop-color|color)\s*=\s*"(?!none"|currentColor")/i);
      expect(svg).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      expect(svg).not.toMatch(/\b(style|title|aria-label)\s*=/);
      expect(svg).not.toMatch(/<(script|image|text)\b/i);
    });
  }
});
