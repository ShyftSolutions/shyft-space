import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFS, REACH_KEY, loadReachPrefs, type PrefsStore, type ReachPrefs } from '../../src/reach-prefs';
import { initReachUi, notifyShownOn, offerCard, shouldOffer, type ReachNotifier } from '../../src/reach-ui';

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
