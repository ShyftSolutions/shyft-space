import { describe, expect, it } from 'vitest';
import { ADD_KEY, afterRemoveKey, focusedKey, itemKey, keyboardFocusIn, restoreFocus } from '../../src/desk-look/focus';

// A tiny stand-in for the panel: controls with a key, one of them focused, and a redraw that replaces them all.
class FakeControl {
  /** Whether the browser would show focus on it: true after keyboard focus, false after a mouse click. */
  focusVisible = false;
  constructor(public dataset: Record<string, string | undefined>, private page: FakePage) {}
  focus() {
    this.page.active = this;
  }
  matches(sel: string) {
    return sel === ':focus-visible' && this.focusVisible;
  }
  /** Keyboard focus. */
  tab() {
    this.focusVisible = true;
    this.focus();
  }
}
class FakePage {
  active: FakeControl | null = null;
  controls: FakeControl[] = [];
  root = {
    contains: (n: unknown) => this.controls.includes(n as FakeControl),
    querySelector: (sel: string) => {
      const key = /^\[data-key="(.*)"\]$/.exec(sel)?.[1];
      return this.controls.find((c) => c.dataset.key === key) ?? null;
    },
  };
  draw(keys: (string | undefined)[]) {
    this.controls = keys.map((k) => new FakeControl(k ? { key: k } : {}, this));
    this.active = null; // the old controls are gone, so focus fell to the body
  }
}

/** The panel's redraw, as render() does it. */
const redraw = (page: FakePage, keys: string[], wanted?: string | null) => {
  const key = wanted ?? focusedKey(page.root, page.active);
  page.draw(keys);
  restoreFocus(page.root, key);
};

describe('desk look panel focus', () => {
  const keys = [itemKey(0), itemKey(1), itemKey(2), ADD_KEY];

  it('puts focus back on the same item name after choosing it', () => {
    const page = new FakePage();
    page.draw(keys);
    page.controls[1]!.tab();
    redraw(page, keys);
    expect(page.active?.dataset.key).toBe(itemKey(1));
  });

  it('does not take focus when it was outside the panel (a drag or a server update)', () => {
    const page = new FakePage();
    page.draw(keys);
    page.active = null;
    redraw(page, keys);
    expect(page.active).toBeNull();
  });

  it('ignores focus on a control that has no key', () => {
    const page = new FakePage();
    page.draw([undefined, ...keys]);
    page.controls[0]!.tab();
    redraw(page, keys);
    expect(page.active).toBeNull();
  });

  it('does not keep focus that came from a mouse click', () => {
    const page = new FakePage();
    page.draw(keys);
    page.controls[1]!.focus(); // clicked: focused but not focus-visible
    redraw(page, keys);
    expect(page.active).toBeNull();
  });

  it('wants no focus move after Remove clicked with the mouse, but does after the keyboard', () => {
    const page = new FakePage();
    page.draw(keys);
    page.controls[1]!.focus();
    expect(keyboardFocusIn(page.root, page.active)).toBe(false);
    page.controls[1]!.tab();
    expect(keyboardFocusIn(page.root, page.active)).toBe(true);
  });

  it('survives a redraw where the control is gone', () => {
    const page = new FakePage();
    page.draw(keys);
    page.controls[2]!.tab();
    redraw(page, [itemKey(0), ADD_KEY]);
    expect(page.active).toBeNull();
  });

  it('after removing an item, goes to the next item, else the Add menu', () => {
    expect(afterRemoveKey(1, 2)).toBe(itemKey(1)); // three items, the middle one removed: the old third is now at 1
    expect(afterRemoveKey(2, 2)).toBe(ADD_KEY); // the last one removed
    expect(afterRemoveKey(0, 0)).toBe(ADD_KEY); // the only one removed

    const page = new FakePage();
    page.draw(keys);
    page.controls[2]!.tab();
    redraw(page, [itemKey(0), itemKey(1), ADD_KEY], afterRemoveKey(2, 2));
    expect(page.active?.dataset.key).toBe(ADD_KEY);
  });
});
