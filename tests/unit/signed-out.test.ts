// The card for an ended sign-in, with a small stand-in for the page: it is labelled, takes focus, keeps keys from the office behind
// it, frees the mouse, and its one button loads the page again at its own address.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyOfficeTag } from '../../src/base';
import { showSignedOut, signedOutShown } from '../../src/signed-out';

class FakeEl {
  attrs: Record<string, string> = {};
  children: FakeEl[] = [];
  listeners: Record<string, ((e: unknown) => void)[]> = {};
  inert = false;
  id = '';
  className = '';
  textContent = '';
  type = '';
  focused = false;
  constructor(public tagName: string) {}
  setAttribute(k: string, v: string) {
    this.attrs[k] = v;
  }
  append(...c: FakeEl[]) {
    this.children.push(...c);
  }
  addEventListener(t: string, fn: (e: unknown) => void) {
    (this.listeners[t] ??= []).push(fn);
  }
  focus() {
    this.focused = true;
  }
  find(pred: (e: FakeEl) => boolean): FakeEl | undefined {
    return pred(this) ? this : this.children.map((c) => c.find(pred)).find(Boolean);
  }
}

let body: FakeEl;
let docListeners: Record<string, ((e: unknown) => void)[]>;
let winListeners: Record<string, { fn: (e: unknown) => void; capture: unknown }[]>;
let assigned: string[];
let exitLock: ReturnType<typeof vi.fn>;
const doc: { pointerLockElement: object | null } & Record<string, unknown> = { pointerLockElement: null };
const order: string[] = [];

// The module keeps "shown" for good, like the page, so the page stand-in and the one card are set up once for the tests below.
beforeAll(() => {
  body = new FakeEl('BODY');
  body.children = [new FakeEl('CANVAS'), new FakeEl('DIV'), new FakeEl('SCRIPT')];
  docListeners = {};
  winListeners = {};
  assigned = [];
  exitLock = vi.fn();
  vi.stubGlobal('HTMLElement', FakeEl);
  exitLock.mockImplementation(() => order.push('unlock'));
  Object.assign(doc, {
    body,
    exitPointerLock: exitLock,
    createElement: (tag: string) => new FakeEl(tag.toUpperCase()),
    addEventListener: (t: string, fn: (e: unknown) => void) => (docListeners[t] ??= []).push(fn),
  });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', { addEventListener: (t: string, fn: (e: unknown) => void, capture: unknown) => (winListeners[t] ??= []).push({ fn, capture }) });
  vi.stubGlobal('location', { assign: (u: string) => assigned.push(u) });
  applyOfficeTag({ base: '/apps/office', portal: true });
  showSignedOut('signed-out', () => order.push('devices off'));
});
afterAll(() => {
  applyOfficeTag({ base: '', portal: false });
  vi.unstubAllGlobals();
});

describe('the card', () => {
  it('runs the page\'s switch-off first, then stands over the office, labelled, with focus on its one button', () => {
    expect(order).toEqual(['devices off', 'unlock']);
    expect(signedOutShown()).toBe(true);

    const card = body.children[body.children.length - 1]!;
    expect(card.attrs).toMatchObject({ role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'signedOutTitle', 'aria-describedby': 'signedOutText' });
    expect(card.find((e) => e.id === 'signedOutTitle')?.textContent).toBe('Signed out');
    expect(card.find((e) => e.id === 'signedOutText')?.textContent).toBe("You're signed out of the office. Sign in again to come back.");
    const button = card.find((e) => e.tagName === 'BUTTON')!;
    expect(button.textContent).toBe('Sign in again');
    expect(button.focused).toBe(true);
    // everything behind it is out of reach
    expect(body.children.slice(0, 2).every((e) => e.inert)).toBe(true);
    expect(card.inert).toBe(false);

    button.listeners.click![0]!({});
    expect(assigned).toEqual(['/apps/office/']);
  });

  it('keeps keys from the office behind it, lets Enter reach the button, and holds Tab on it', () => {
    const types = Object.keys(winListeners).sort();
    expect(types).toEqual(['keydown', 'keypress', 'keyup']);
    for (const t of types) expect(winListeners[t]![0]!.capture).toBe(true); // before the office's own listeners
    const stop = vi.fn();
    const prevent = vi.fn();
    winListeners.keydown![0]!.fn({ key: 'w', stopPropagation: stop, preventDefault: prevent });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(prevent).not.toHaveBeenCalled();
    winListeners.keydown![0]!.fn({ key: 'Enter', stopPropagation: stop, preventDefault: prevent });
    expect(prevent).not.toHaveBeenCalled(); // pressing the button is the browser's own default
    winListeners.keydown![0]!.fn({ key: 'Tab', stopPropagation: stop, preventDefault: prevent });
    expect(prevent).toHaveBeenCalledTimes(1);
  });

  it('lets go of the mouse again if First person takes it back', () => {
    exitLock.mockClear();
    docListeners.pointerlockchange![0]!({}); // nothing locked: nothing to do
    expect(exitLock).not.toHaveBeenCalled();
    doc.pointerLockElement = {};
    docListeners.pointerlockchange![0]!({});
    expect(exitLock).toHaveBeenCalledTimes(1);
  });

  it('shows one card only: a second reason changes nothing', () => {
    const before = body.children.length;
    const off = vi.fn();
    showSignedOut('no-access', off);
    expect(body.children.length).toBe(before);
    expect(off).not.toHaveBeenCalled();
  });
});

// The board page asks for its own address: the module shows one card per page, so each case loads it again.
describe('the portal card\'s button goes to the page that asked', () => {
  async function press(kind: 'signed-out' | 'no-access' | { title: string; text: string; button: string; href: string; role: 'dialog' }, home?: string) {
    vi.resetModules();
    const { applyOfficeTag: tag } = await import('../../src/base');
    tag({ base: '/apps/office', portal: true });
    const { showSignedOut: show } = await import('../../src/signed-out');
    assigned.length = 0;
    const before = body.children.length;
    if (home === undefined) show(kind);
    else show(kind, undefined, home);
    const card = body.children[body.children.length - 1]!;
    expect(body.children.length).toBe(before + 1);
    card.find((e) => e.tagName === 'BUTTON')!.listeners.click![0]!({});
    return [...assigned];
  }

  it('is the office by default, as before', async () => {
    expect(await press('signed-out')).toEqual(['/apps/office/']);
  });

  it('is /reservations when the page passes it, for both portal cards, with the prefix put on', async () => {
    expect(await press('signed-out', '/reservations')).toEqual(['/apps/office/reservations']);
    expect(await press('no-access', '/reservations')).toEqual(['/apps/office/reservations']);
  });

  it('leaves a card that brings its own address alone (a provider card)', async () => {
    const own = { title: 'Welcome', text: 't', button: 'Sign in', href: '/auth/start', role: 'dialog' as const };
    expect(await press(own, '/reservations')).toEqual(['/apps/office/auth/start']);
  });
});
