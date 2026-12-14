import { beforeAll, describe, expect, it, vi } from 'vitest';

// A tiny stand-in for the page that counts every write to `hidden` and `onclick`, the two things the per-frame calls used to rewrite.
class FakeEl {
  writes = { hidden: 0, onclick: 0 };
  private _hidden = false;
  private _onclick: (() => void) | null = null;
  get hidden() { return this._hidden; }
  set hidden(v: boolean) { this.writes.hidden++; this._hidden = v; }
  get onclick() { return this._onclick; }
  set onclick(v: (() => void) | null) { this.writes.onclick++; this._onclick = v; }
  className = '';
  textContent = '';
  title = '';
  type = '';
  innerHTML = '';
  disabled = false;
  children: FakeEl[] = [];
  classList = { toggle() {}, add() {}, remove() {} };
  append(...c: FakeEl[]) { this.children.push(...c); }
  replaceChildren(...c: FakeEl[]) { this.children = c; }
  querySelector(sel: string) { return this.children.find((c) => '.' + c.className === sel) ?? null; }
  setAttribute() {}
  addEventListener() {}
  blur() {}
}
const elements = new Map<string, FakeEl>();
let made: FakeEl[] = [];

let ui: typeof import('../../src/office-ui');
let panels: typeof import('../../src/callPanel');

beforeAll(async () => {
  vi.stubGlobal('document', {
    getElementById: (id: string) => {
      let e = elements.get(id);
      if (!e) elements.set(id, (e = new FakeEl()));
      return e;
    },
    createElement: () => {
      const e = new FakeEl();
      made.push(e);
      return e;
    },
    createTextNode: (t: string) => Object.assign(new FakeEl(), { textContent: t }),
  });
  vi.stubGlobal('window', { setInterval: () => 0, addEventListener() {} });
  ui = await import('../../src/office-ui');
  panels = await import('../../src/callPanel');
});

describe('showDeskCue', () => {
  it('shows the text and the button, and clicking runs the handler', () => {
    const cue = document.getElementById('deskCue') as unknown as FakeEl;
    const open = vi.fn();
    ui.showDeskCue('Your desk', open);
    expect(cue.hidden).toBe(false);
    const label = cue.querySelector('.cueText')!;
    const button = cue.querySelector('.cueBtn')!;
    expect(label.textContent).toBe('Your desk');
    expect(button.hidden).toBe(false);
    button.onclick!();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('writes nothing when called again with the same text and the same handler', () => {
    const cue = document.getElementById('deskCue') as unknown as FakeEl;
    const open = vi.fn();
    ui.showDeskCue('Your desk', open);
    const button = cue.querySelector('.cueBtn')!;
    const before = { cue: { ...cue.writes }, button: { ...button.writes } };
    for (let i = 0; i < 100; i++) ui.showDeskCue('Your desk', open);
    expect(cue.writes).toEqual(before.cue);
    expect(button.writes).toEqual(before.button);
  });

  it('hides when the text goes away, shows again, and drops the button without a handler', () => {
    const cue = document.getElementById('deskCue') as unknown as FakeEl;
    ui.showDeskCue(null, null);
    expect(cue.hidden).toBe(true);
    const hiddenWrites = cue.writes.hidden;
    ui.showDeskCue(null, null); // still hidden: no write
    expect(cue.writes.hidden).toBe(hiddenWrites);
    ui.showDeskCue('Your desk', null);
    expect(cue.hidden).toBe(false);
    const button = cue.querySelector('.cueBtn')!;
    expect(button.hidden).toBe(true);
    expect(button.onclick).toBeNull();
    const open = vi.fn();
    ui.showDeskCue('Your desk', open);
    expect(button.hidden).toBe(false);
    button.onclick!();
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe('CallPanel.setCustomize', () => {
  /** The Customize desk button the panel made for itself. */
  const make = () => {
    made = [];
    const panel = new panels.CallPanel(new FakeEl() as unknown as HTMLElement);
    return { panel, button: made.find((e) => e.textContent === 'Customize desk')! };
  };

  it('shows the button, opens the desk panel on click, and hides it again', () => {
    const { panel, button } = make();
    const open = vi.fn();
    panel.setCustomize(open);
    expect(button.hidden).toBe(false);
    button.onclick!();
    expect(open).toHaveBeenCalledTimes(1);
    panel.setCustomize(null);
    expect(button.hidden).toBe(true);
    expect(button.onclick).toBeNull();
  });

  it('writes nothing when called again with the same handler', () => {
    const { panel, button } = make();
    const open = vi.fn();
    panel.setCustomize(open);
    const before = { ...button.writes };
    const handler = button.onclick;
    for (let i = 0; i < 100; i++) panel.setCustomize(open);
    expect(button.writes).toEqual(before);
    expect(button.onclick).toBe(handler);
  });

  it('writes nothing while it stays hidden', () => {
    const { panel, button } = make();
    const before = { ...button.writes };
    for (let i = 0; i < 100; i++) panel.setCustomize(null);
    expect(button.writes).toEqual(before);
  });
});
