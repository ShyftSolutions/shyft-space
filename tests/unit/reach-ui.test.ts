import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFS, REACH_KEY, loadReachPrefs, type PrefsStore, type ReachPrefs } from '../../src/reach-prefs';
import { initReachUi, notifyShownOn, offerCard, reachSettings, shouldOffer, type ReachNotifier } from '../../src/reach-ui';

const prefs = (over: Partial<ReachPrefs> = {}): ReachPrefs => ({ ...DEFAULT_PREFS, ...over });

describe('shouldOffer', () => {
  it('is true only for permission default with the card not yet answered', () => {
    expect(shouldOffer('default', prefs())).toBe(true);
    expect(shouldOffer('default', prefs({ offerDone: true }))).toBe(false);
    expect(shouldOffer('granted', prefs())).toBe(false);
    expect(shouldOffer('denied', prefs())).toBe(false);
    expect(shouldOffer('unsupported', prefs())).toBe(false);
  });
});

describe('notifyShownOn', () => {
  it('shows the switch on only when it is on and the browser has said yes', () => {
    expect(notifyShownOn(prefs({ notify: true }), 'granted')).toBe(true);
    expect(notifyShownOn(prefs({ notify: true }), 'default')).toBe(false);
    expect(notifyShownOn(prefs({ notify: true }), 'denied')).toBe(false);
    expect(notifyShownOn(prefs({ notify: true }), 'unsupported')).toBe(false);
    expect(notifyShownOn(prefs({ notify: false }), 'granted')).toBe(false);
  });
});

function setup(permission: string, answer: string, start: Partial<ReachPrefs> = {}) {
  const data = new Map<string, string>();
  data.set(REACH_KEY, JSON.stringify(prefs(start)));
  const store: PrefsStore = { get: (k) => data.get(k) ?? null, set: (k, v) => void (v === null ? data.delete(k) : data.set(k, v)) };
  const ctor = { permission, requestPermission: vi.fn(async () => { ctor.permission = answer; return answer; }) };
  const notices: { text: string; opts: Parameters<ReachNotifier['notice']>[1] }[] = [];
  const unlockAudio = vi.fn();
  initReachUi({
    notice: (text, opts) => void notices.push({ text, opts }),
    noticeShown: () => false,
    reach: { unlockAudio, playTest: async () => {} },
    Notification: ctor as unknown as typeof Notification, // a stand-in with only the two members the card uses
    store,
  });
  return { ctor, notices, unlockAudio, store };
}

describe('offerCard', () => {
  it('shows the card once, with the plan\'s text and two buttons', () => {
    const { notices } = setup('default', 'granted');
    offerCard();
    offerCard();
    expect(notices).toHaveLength(1);
    expect(notices[0]!.opts.key).toBe('reach-offer');
    expect(notices[0]!.opts.ttlMs).toBe(30_000);
    expect(notices[0]!.opts.buttons?.map((b) => b.label)).toEqual(['Turn on', 'Not now']);
  });

  it('does not show when already answered, denied, granted or unsupported', () => {
    for (const [perm, start] of [['default', { offerDone: true }], ['denied', {}], ['granted', {}]] as const) {
      const { notices } = setup(perm, perm, start);
      offerCard();
      expect(notices).toHaveLength(0);
    }
  });

  it('Turn on asks the browser from the click, unlocks sound, and remembers the answer', async () => {
    const { notices, ctor, unlockAudio, store } = setup('default', 'granted', { notify: false });
    offerCard();
    expect(ctor.requestPermission).not.toHaveBeenCalled();
    notices[0]!.opts.buttons![0]!.onClick();
    expect(ctor.requestPermission).toHaveBeenCalledTimes(1);
    expect(unlockAudio).toHaveBeenCalled();
    await vi.waitFor(() => expect(loadReachPrefs(store)).toMatchObject({ offerDone: true, notify: true }));
  });

  it('Turn on with a refusal still counts as answered and leaves the switch alone', async () => {
    const { notices, store } = setup('default', 'denied');
    offerCard();
    notices[0]!.opts.buttons![0]!.onClick();
    await vi.waitFor(() => expect(loadReachPrefs(store).offerDone).toBe(true));
  });

  it('Not now remembers it without asking the browser', () => {
    const { notices, ctor, store } = setup('default', 'granted');
    offerCard();
    notices[0]!.opts.buttons![1]!.onClick();
    expect(ctor.requestPermission).not.toHaveBeenCalled();
    expect(loadReachPrefs(store).offerDone).toBe(true);
  });
});

/** main.ts passes no Notification: the module has to use the browser's global one. */
describe('wiring through the global Notification (the shape main.ts uses)', () => {
  afterEach(() => vi.unstubAllGlobals());

  function wire(permission: string, start: Partial<ReachPrefs> = {}) {
    const data = new Map<string, string>();
    data.set(REACH_KEY, JSON.stringify(prefs(start)));
    const store: PrefsStore = { get: (k) => data.get(k) ?? null, set: (k, v) => void (v === null ? data.delete(k) : data.set(k, v)) };
    const requestPermission = vi.fn(async () => 'granted');
    vi.stubGlobal('Notification', { permission, requestPermission });
    const notices: { text: string; opts: Parameters<ReachNotifier['notice']>[1] }[] = [];
    // The same keys as main.ts's call, plus the test-only store.
    initReachUi({ notice: (text, opts) => void notices.push({ text, opts }), noticeShown: () => false, reach: { unlockAudio: () => {}, playTest: async () => {} }, store });
    return { notices, requestPermission, store };
  }

  it('shows the card, asks once on Turn on, and remembers it', async () => {
    const { notices, requestPermission, store } = wire('default');
    offerCard();
    expect(notices).toHaveLength(1);
    expect(notices[0]!.opts.key).toBe('reach-offer');
    notices[0]!.opts.buttons![0]!.onClick();
    expect(requestPermission).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(loadReachPrefs(store)).toMatchObject({ notify: true, offerDone: true }));
  });

  it('an explicitly injected undefined still means unsupported', () => {
    vi.stubGlobal('Notification', { permission: 'default', requestPermission: vi.fn() });
    const notices: unknown[] = [];
    initReachUi({ notice: (t) => void notices.push(t), noticeShown: () => false, reach: { unlockAudio: () => {}, playTest: async () => {} }, Notification: undefined });
    offerCard();
    expect(notices).toHaveLength(0);
  });

  it('the settings switch is ticked and enabled when the browser has said yes', () => {
    // A tiny stand-in for the document: just enough element for reachSettings to build its rows.
    const el = (): Record<string, unknown> => {
      const e: Record<string, unknown> = { children: [] as unknown[], style: {}, hidden: false };
      e.append = (...c: unknown[]) => void (e.children as unknown[]).push(...c);
      e.setAttribute = () => {};
      e.removeAttribute = () => {};
      return e;
    };
    vi.stubGlobal('document', { createElement: el, createTextNode: (t: string) => ({ text: t }) });
    wire('granted', { notify: true });
    const section = reachSettings() as unknown as { children: { children?: { type?: string; checked?: boolean; disabled?: boolean }[] }[] };
    const notifyBox = section.children[1]!.children!.find((c) => c.type === 'checkbox')!;
    expect(notifyBox.checked).toBe(true);
    expect(notifyBox.disabled).toBe(false);
  });

  describe('a page that is not a secure context (plain http on a LAN address)', () => {
    function stubDocument() {
      const el = (): Record<string, unknown> => {
        const e: Record<string, unknown> = { children: [] as unknown[], style: {}, hidden: false };
        e.append = (...c: unknown[]) => void (e.children as unknown[]).push(...c);
        e.setAttribute = () => {};
        e.removeAttribute = () => {};
        return e;
      };
      vi.stubGlobal('document', { createElement: el, createTextNode: (t: string) => ({ text: t }) });
    }
    const initWith = (permission: string, isSecureContext: boolean, start: Partial<ReachPrefs> = {}) => {
      const data = new Map<string, string>([[REACH_KEY, JSON.stringify(prefs(start))]]);
      const store: PrefsStore = { get: (k) => data.get(k) ?? null, set: (k, v) => void (v === null ? data.delete(k) : data.set(k, v)) };
      const notices: unknown[] = [];
      initReachUi({
        notice: (t) => void notices.push(t),
        noticeShown: () => false,
        reach: { unlockAudio: () => {}, playTest: async () => {} },
        Notification: { permission, requestPermission: vi.fn() } as unknown as typeof Notification, // only the two members the panel reads
        isSecureContext,
        store,
      });
      return notices;
    };
    const parts = () => {
      const section = reachSettings() as unknown as { children: { hidden?: boolean; textContent?: string; className?: string; children?: { type?: string; checked?: boolean; disabled?: boolean }[] }[] };
      return {
        hint: section.children.find((c) => c.className === 'reach-hint')!,
        box: section.children[1]!.children!.find((c) => c.type === 'checkbox')!,
      };
    };

    it('says it needs https or localhost, even when the browser reports "denied", and keeps the switch off', () => {
      stubDocument();
      initWith('denied', false, { notify: true });
      const { hint, box } = parts();
      expect(hint.hidden).toBe(false);
      expect(hint.textContent).toBe('Needs an https or localhost address');
      expect(box.disabled).toBe(true);
      expect(box.checked).toBe(false);
    });

    it('does not show the permission card', () => {
      const notices = initWith('default', false);
      offerCard();
      expect(notices).toHaveLength(0);
    });

    it('a secure page with "denied" still gets the blocked hint', () => {
      stubDocument();
      initWith('denied', true);
      expect(parts().hint.textContent).toMatch(/^Blocked in this browser/);
    });

    it('reads the global isSecureContext when none is injected', () => {
      stubDocument();
      vi.stubGlobal('isSecureContext', false);
      initReachUi({
        notice: () => {},
        noticeShown: () => false,
        reach: { unlockAudio: () => {}, playTest: async () => {} },
        Notification: { permission: 'granted', requestPermission: vi.fn() } as unknown as typeof Notification, // only the two members the panel reads
      });
      expect(parts().hint.textContent).toBe('Needs an https or localhost address');
    });
  });
});
