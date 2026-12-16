// The card of the provider sign-in and the page start around it: each card's role, words, focus and button address, in a small
// stand-in for the page (the card shows once per page, so the modules are loaded again for each case). With an empty tag
// nothing is made, asked or shown.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CardWords } from '../../src/oidc-way';
import type { Probe } from '../../src/portal-session';

class FakeEl {
  attrs: Record<string, string> = {};
  children: FakeEl[] = [];
  listeners: Record<string, ((e: unknown) => void)[]> = {};
  inert = false;
  hidden = false;
  id = '';
  className = '';
  textContent = '';
  type = '';
  focused = false;
  removed = false;
  constructor(public tagName: string) {}
  setAttribute(k: string, v: string) {
    this.attrs[k] = v;
  }
  append(...c: FakeEl[]) {
    this.children.push(...c);
  }
  remove() {
    this.removed = true;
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
let join: FakeEl;
let docListeners: Record<string, ((e: unknown) => void)[]>;
let winListeners: Record<string, { fn: (e: unknown) => void; capture: unknown }[]>;
let assigned: string[];
let created: string[];

beforeEach(() => {
  vi.resetModules();
  body = new FakeEl('BODY');
  join = new FakeEl('DIV');
  body.children = [new FakeEl('CANVAS'), join, new FakeEl('SCRIPT')];
  docListeners = {};
  winListeners = {};
  assigned = [];
  created = [];
  vi.stubGlobal('HTMLElement', FakeEl);
  vi.stubGlobal('document', {
    body,
    exitPointerLock: () => {},
    pointerLockElement: null,
    getElementById: (id: string) => (id === 'join' ? join : null),
    createElement: (tag: string) => {
      created.push(tag);
      return new FakeEl(tag.toUpperCase());
    },
    addEventListener: (t: string, fn: (e: unknown) => void) => (docListeners[t] ??= []).push(fn),
  });
  vi.stubGlobal('window', { addEventListener: (t: string, fn: (e: unknown) => void, capture: unknown) => (winListeners[t] ??= []).push({ fn, capture }) });
  vi.stubGlobal('location', { assign: (u: string) => assigned.push(u) });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const cardOf = () => body.children[body.children.length - 1]!;
const buttonOf = (card: FakeEl) => card.find((e) => e.tagName === 'BUTTON')!;
const boxOf = (card: FakeEl) => card.find((e) => e.className === 'card')!;

describe('each card of the provider sign-in', () => {
  const CASES = [
    ['welcome', 'dialog', 'Shyft Office', 'Sign in with Shyft', '/auth/start'],
    ['signed-out', 'alertdialog', 'Signed out', 'Sign in with Shyft', '/auth/start'],
    ['failed', 'alertdialog', "Sign-in didn't work", 'Try again', '/auth/start'],
    ['unreachable', 'alertdialog', 'Sign-in is unavailable', 'Try again', '/auth/start'],
  ] as const;

  for (const [name, role, title, button, href] of CASES) {
    it(`${name}: ${role}, "${title}", one button that goes to ${href}, focus on the button`, async () => {
      const { showSignedOut } = await import('../../src/signed-out');
      const { OIDC_CARDS } = await import('../../src/oidc-way');
      showSignedOut(OIDC_CARDS[name]);
      const card = cardOf();
      expect(card.attrs).toMatchObject({ role, 'aria-modal': 'true', 'aria-labelledby': 'signedOutTitle', 'aria-describedby': 'signedOutText' });
      expect(card.find((e) => e.id === 'signedOutTitle')?.textContent).toBe(title);
      expect(card.find((e) => e.id === 'signedOutText')?.textContent).toBe(OIDC_CARDS[name].text);
      const b = buttonOf(card);
      expect(b.textContent).toBe(button);
      expect(b.focused).toBe(true);
      expect(boxOf(card).focused).toBe(false);
      expect(boxOf(card).attrs.tabindex).toBeUndefined();
      b.listeners.click![0]!({});
      expect(assigned).toEqual([href]);
      // Tab is held on the one button, as for every other card
      const prevent = vi.fn();
      winListeners.keydown![0]!.fn({ key: 'Tab', stopPropagation: () => {}, preventDefault: prevent });
      expect(prevent).toHaveBeenCalledTimes(1);
    });
  }

  it('back-to-call: the box has the first focus, so Enter does nothing; Tab reaches the button; the button leads to the office page', async () => {
    const { showSignedOut } = await import('../../src/signed-out');
    const { OIDC_CARDS } = await import('../../src/oidc-way');
    showSignedOut(OIDC_CARDS['back-to-call']);
    const card = cardOf();
    expect(card.attrs.role).toBe('alertdialog');
    expect(card.find((e) => e.id === 'signedOutTitle')?.textContent).toBe("You're signed in again");
    expect(card.find((e) => e.id === 'signedOutText')?.textContent).toBe('Go back to the tab with your call. You can close this one.');
    const box = boxOf(card);
    const b = buttonOf(card);
    expect(b.textContent).toBe('Use this tab instead');
    expect(box.attrs.tabindex).toBe('-1');
    expect(box.focused).toBe(true);
    expect(b.focused).toBe(false);
    // Tab is let through (the browser moves to the button); keys still stay away from the office
    const stop = vi.fn();
    const prevent = vi.fn();
    winListeners.keydown![0]!.fn({ key: 'Tab', stopPropagation: stop, preventDefault: prevent });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(prevent).not.toHaveBeenCalled();
    // focus may rest on the box or the button, nowhere else
    b.focused = false;
    docListeners.focusin![0]!({ target: box });
    docListeners.focusin![0]!({ target: b });
    expect(b.focused).toBe(false);
    docListeners.focusin![0]!({ target: body });
    expect(b.focused).toBe(true);
    b.listeners.click![0]!({});
    expect(assigned).toEqual(['/']);
  });

  it('a button address gets the office prefix', async () => {
    const { applyOfficeTag } = await import('../../src/base');
    applyOfficeTag({ base: '/apps/office', portal: false, oidc: true });
    const { showSignedOut } = await import('../../src/signed-out');
    const { OIDC_CARDS } = await import('../../src/oidc-way');
    showSignedOut(OIDC_CARDS.welcome);
    buttonOf(cardOf()).listeners.click![0]!({});
    expect(assigned).toEqual(['/apps/office/auth/start']);
  });

  it('shows one card only, and runs the switch-off before it', async () => {
    const { showSignedOut, signedOutShown } = await import('../../src/signed-out');
    const { OIDC_CARDS } = await import('../../src/oidc-way');
    const order: string[] = [];
    showSignedOut(OIDC_CARDS.failed, () => order.push('off'));
    expect(order).toEqual(['off']);
    expect(signedOutShown()).toBe(true);
    const n = body.children.length;
    showSignedOut(OIDC_CARDS.welcome);
    expect(body.children.length).toBe(n);
  });
});

describe('the session', () => {
  const OUT: Probe = { kind: 'out' };
  const deps = (cards: { card: CardWords; before: (() => void) | undefined }[] = []) => ({
    notice: () => {},
    card: (card: CardWords, before?: () => void) => void cards.push({ card, before }),
  });

  it('opens nothing and asks nothing without the tag', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    const { openOidcSession } = await import('../../src/oidc-client');
    expect(openOidcSession(deps())).toBeNull(); // the tag is empty in a unit test
    expect(openOidcSession(deps(), false)).toBeNull();
    expect(f).not.toHaveBeenCalled();
    expect(created).toEqual([]);
  });

  it('is there when the tag says oidc', async () => {
    const { applyOfficeTag } = await import('../../src/base');
    applyOfficeTag({ base: '', portal: false, oidc: true });
    const { openOidcSession, OidcSession } = await import('../../src/oidc-client');
    expect(openOidcSession(deps())).toBeInstanceOf(OidcSession);
  });

  it('shows the welcome card, with the join card hidden first, when nobody is signed in', async () => {
    const cards: { card: CardWords; before: (() => void) | undefined }[] = [];
    const seen: boolean[] = [];
    const { openOidcSession } = await import('../../src/oidc-client');
    const { OIDC_CARDS } = await import('../../src/oidc-way');
    const s = openOidcSession({ ...deps(cards), card: (card, before) => void (seen.push(join.hidden), cards.push({ card, before })), ask: async () => OUT }, true)!;
    let resolved = false;
    void s.start().then(() => (resolved = true));
    await new Promise((r) => setTimeout(r, 0));
    expect(cards.map((c) => c.card)).toEqual([OIDC_CARDS.welcome]);
    expect(seen).toEqual([true]); // #join was hidden before the card came
    expect(resolved).toBe(false);
  });

  it('shows the note\'s card, and the signed-out card after a sign-out', async () => {
    const cards: { card: CardWords; before: (() => void) | undefined }[] = [];
    const { openOidcSession } = await import('../../src/oidc-client');
    const { OIDC_CARDS } = await import('../../src/oidc-way');
    const s = openOidcSession({ ...deps(cards), ask: async () => ({ kind: 'out', note: 'failed' }) }, true)!;
    void s.start();
    await new Promise((r) => setTimeout(r, 0));
    expect(cards.map((c) => c.card)).toEqual([OIDC_CARDS.failed]);
  });

  it('says "Connecting…" in a small box while the office cannot be reached, and takes it away when it answers', async () => {
    vi.useFakeTimers();
    try {
      let n = 0;
      const { openOidcSession } = await import('../../src/oidc-client');
      const s = openOidcSession({ ...deps(), ask: async () => (n++ === 0 ? { kind: 'unknown' } : { kind: 'in', me: { memberId: 'm-1', name: 'Alex' } }) }, true)!;
      const started = s.start(() => 1);
      await vi.advanceTimersByTimeAsync(0);
      const wait = body.find((e) => e.id === 'signInWait')!;
      expect(wait).toBeDefined();
      expect(wait.className).toBe('card');
      expect(wait.attrs.role).toBe('status');
      expect(wait.textContent).toBe('Connecting…');
      await vi.advanceTimersByTimeAsync(600);
      expect(await started).toEqual({ memberId: 'm-1', name: 'Alex' });
      expect(wait.removed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('loads the page again when another account turns up', async () => {
    const { openOidcSession } = await import('../../src/oidc-client');
    const asks: Probe[] = [{ kind: 'in', me: { memberId: 'alex', name: 'Alex' } }, { kind: 'in', me: { memberId: 'sam', name: 'Sam' } }];
    const s2 = openOidcSession({ ...deps(), ask: async () => asks.shift()! }, true)!;
    await s2.start();
    const net = { stop: vi.fn(), drop: vi.fn(), onClose: undefined as unknown, onStatus: () => {} } as unknown as import('../../src/net').Net;
    vi.stubGlobal('setInterval', () => 0);
    vi.stubGlobal('clearInterval', () => {});
    s2.attach(net, () => {});
    const hook = (net as unknown as { onClose: (f: { code: number; opened: boolean }) => unknown }).onClose;
    expect(await hook({ code: 4401, opened: true })).toBe('stop');
    expect(assigned).toEqual(['/']);
  });
});
