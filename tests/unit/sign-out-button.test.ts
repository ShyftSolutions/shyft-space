// The Sign out button on the Character screen: only there, only when the page can sign out, one press at a time, and
// pressable again when the sign-out did not work.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addSignOut } from '../../src/join';

class FakeEl {
  attrs: Record<string, string> = {};
  children: FakeEl[] = [];
  onclick: (() => void) | null = null;
  disabled = false;
  id = '';
  type = '';
  textContent = '';
  removed = false;
  constructor(public tagName: string) {}
  append(...c: FakeEl[]) {
    this.children.push(...c);
  }
  remove() {
    this.removed = true;
  }
}

let form: FakeEl;
beforeEach(() => {
  form = new FakeEl('FORM');
  form.children = [new FakeEl('LABEL'), new FakeEl('BUTTON')]; // the card's own controls
  vi.stubGlobal('document', { createElement: (tag: string) => new FakeEl(tag.toUpperCase()) });
});
afterEach(() => vi.unstubAllGlobals());

const flush = () => new Promise((r) => setTimeout(r, 0));
const asEl = (f: FakeEl) => f as unknown as HTMLElement;
const buttonOf = () => form.children.find((c) => c.id === 'signOut');

describe('the Sign out button', () => {
  it('is the last element of the form, a plain button that says Sign out', () => {
    addSignOut(asEl(form), false, async () => true);
    expect(form.children[form.children.length - 1]).toBe(buttonOf());
    expect(buttonOf()).toMatchObject({ tagName: 'BUTTON', type: 'button', textContent: 'Sign out' });
  });

  it('is not there without a callback, and never on the join card', () => {
    addSignOut(asEl(form), false, undefined);
    addSignOut(asEl(form), true, async () => true);
    expect(buttonOf()).toBeUndefined();
    expect(form.children).toHaveLength(2);
  });

  it('is taken away when the screen closes', () => {
    const remove = addSignOut(asEl(form), false, async () => true);
    const b = buttonOf()!;
    remove();
    expect(b.removed).toBe(true);
  });

  it('calls the callback once per press, and is off while the request runs', async () => {
    let done!: (ok: boolean) => void;
    const onSignOut = vi.fn(() => new Promise<boolean>((resolve) => (done = resolve)));
    addSignOut(asEl(form), false, onSignOut);
    const b = buttonOf()!;
    b.onclick!();
    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(b.disabled).toBe(true);
    b.onclick!(); // a second press while it runs does nothing
    expect(onSignOut).toHaveBeenCalledTimes(1);
    done(true);
    await flush();
    expect(b.disabled).toBe(true); // it worked: the card takes over, nothing to press again
  });

  it('is pressable again after a sign-out that did not work', async () => {
    const onSignOut = vi.fn(async () => false);
    addSignOut(asEl(form), false, onSignOut);
    const b = buttonOf()!;
    b.onclick!();
    expect(b.disabled).toBe(true);
    await flush();
    expect(b.disabled).toBe(false);
    b.onclick!();
    expect(onSignOut).toHaveBeenCalledTimes(2);
  });

  it('is pressable again when the request throws', async () => {
    addSignOut(asEl(form), false, async () => {
      throw new Error('boom');
    });
    const b = buttonOf()!;
    b.onclick!();
    await flush();
    expect(b.disabled).toBe(false);
  });
});
