// The two pieces of screen for background notices: the one-time permission card and the settings section in the Status panel.
// Nothing here touches the document until a function is called, so the decisions stay testable in node. The browser is only ever
// asked for notification permission from a click: the card's "Turn on" button and the settings switch.
import { loadReachPrefs, saveReachPrefs, type PrefsStore, type ReachPrefs } from './reach-prefs';
import type { ReachPermission } from './reach-rules';

export interface ReachNotifier {
  notice(text: string, opts: { key?: string; ttlMs?: number; buttons?: { label: string; onClick: () => void }[] }): void;
  noticeShown(key: string): boolean;
}

export interface ReachUiDeps extends ReachNotifier {
  reach: { unlockAudio(): void; playTest(): Promise<void> };
  /** The browser's Notification, when it has one. */
  Notification?: typeof globalThis.Notification | undefined;
  /** Whether the page is a secure context (https or localhost); the browser's own answer by default. Notices cannot work without it. */
  isSecureContext?: boolean | undefined;
  /** Where this device's settings live (the browser's local storage by default). */
  store?: PrefsStore;
}

const OFFER_KEY = 'reach-offer';
const OFFER_TTL_MS = 30_000;

let ui: ReachUiDeps | null = null;
let offered = false;

/** Called once from main with the controller and the notice function. */
export function initReachUi(deps: ReachUiDeps): void {
  ui = deps;
  offered = false;
}

/** The injected Notification when the deps name the key (even as undefined); otherwise the browser's own, if it has one. */
function notificationOf(deps: ReachUiDeps | null): typeof globalThis.Notification | undefined {
  if (deps && 'Notification' in deps) return deps.Notification;
  return typeof Notification === 'undefined' ? undefined : Notification;
}

/** Only an explicit "not secure" counts: a page that cannot say (no such global) is not turned away. */
function insecure(deps: ReachUiDeps | null): boolean {
  const secure = deps && 'isSecureContext' in deps ? deps.isSecureContext : typeof isSecureContext === 'boolean' ? isSecureContext : undefined;
  return secure === false;
}

function permissionOf(deps: ReachUiDeps | null): ReachPermission {
  // On plain http beyond localhost, Chrome reports "denied"; the site settings cannot fix that, so it counts as unsupported.
  if (insecure(deps)) return 'unsupported';
  const ctor = notificationOf(deps);
  if (!ctor) return 'unsupported';
  const p = ctor.permission;
  return p === 'granted' || p === 'denied' || p === 'default' ? p : 'unsupported';
}

/** Show the permission card only when the browser has not been asked and the person has not answered the card before. */
export function shouldOffer(permission: ReachPermission, prefs: ReachPrefs): boolean {
  return permission === 'default' && !prefs.offerDone;
}

/** The Desktop notices switch looks on only when it is on and the browser has said yes (otherwise it would claim a notice that cannot come). */
export function notifyShownOn(prefs: ReachPrefs, permission: ReachPermission): boolean {
  return prefs.notify && permission === 'granted';
}

const save = (deps: ReachUiDeps, p: ReachPrefs) => saveReachPrefs(p, deps.store);
const load = (deps: ReachUiDeps) => loadReachPrefs(deps.store);

/** After joining: ask once whether to turn on desktop notices. Unanswered, it comes back the next time the page loads. */
export function offerCard(): void {
  const deps = ui;
  if (!deps || offered) return;
  if (!shouldOffer(permissionOf(deps), load(deps)) || deps.noticeShown(OFFER_KEY)) return;
  offered = true;
  deps.notice('Get a desktop notice when someone rings or knocks while this tab is in the background?', {
    key: OFFER_KEY,
    ttlMs: OFFER_TTL_MS,
    buttons: [
      {
        label: 'Turn on',
        onClick: () => {
          deps.reach.unlockAudio();
          const done = (granted: boolean) => {
            const p = load(deps);
            save(deps, { ...p, offerDone: true, notify: granted ? true : p.notify });
          };
          try {
            const asked = notificationOf(deps)?.requestPermission();
            void Promise.resolve(asked).then(
              (answer) => done(answer === 'granted'),
              () => done(false),
            );
          } catch {
            done(false);
          }
        },
      },
      { label: 'Not now', onClick: () => save(deps, { ...load(deps), offerDone: true }) },
    ],
  });
}

function check(label: string): { row: HTMLLabelElement; box: HTMLInputElement; text: HTMLSpanElement } {
  const row = document.createElement('label');
  const box = Object.assign(document.createElement('input'), { type: 'checkbox' });
  const text = Object.assign(document.createElement('span'), { textContent: label });
  row.append(box, text);
  return { row, box, text };
}

/** The Status panel section: desktop notices, sound and volume, hide names, and a Test button. */
export function reachSettings(): HTMLElement {
  const deps = ui;
  const section = document.createElement('section');
  section.className = 'reach-settings';
  section.setAttribute('aria-label', 'Notices while this tab is in the background');
  const head = Object.assign(document.createElement('div'), { className: 'head', textContent: 'When this tab is in the background' });

  const notify = check('Desktop notices');
  const hint = Object.assign(document.createElement('small'), { className: 'reach-hint' });
  hint.id = 'reachHint';
  const sound = check('Sound for rings and knocks');
  const volumeRow = document.createElement('label');
  volumeRow.className = 'reach-volume';
  const volume = Object.assign(document.createElement('input'), { type: 'range', min: '0', max: '100', step: '5' });
  volume.setAttribute('aria-label', 'Volume for rings and knocks');
  volumeRow.append(document.createTextNode('Volume'), volume);
  const names = check('Hide names in desktop notices');
  const test = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Test the sound' });
  test.setAttribute('aria-label', 'Play the ring and knock sound once');

  const refresh = () => {
    const p = deps ? load(deps) : loadReachPrefs();
    const perm = permissionOf(deps);
    notify.box.checked = notifyShownOn(p, perm);
    notify.box.disabled = perm === 'unsupported' || perm === 'denied';
    hint.textContent =
      perm === 'unsupported'
        ? 'Needs an https or localhost address'
        : perm === 'denied'
          ? 'Blocked in this browser: allow notifications in the site settings next to the address'
          : '';
    hint.hidden = !hint.textContent;
    notify.box.setAttribute('aria-describedby', hint.hidden ? '' : hint.id);
    if (hint.hidden) notify.box.removeAttribute('aria-describedby');
    sound.box.checked = p.sound;
    volume.value = String(Math.round(p.volume * 100));
    volume.disabled = !p.sound;
    names.box.checked = p.hideNames;
  };
  const update = (patch: Partial<ReachPrefs>) => {
    if (!deps) return;
    save(deps, { ...load(deps), ...patch });
    refresh();
  };

  notify.box.onchange = () => {
    if (!deps) return;
    if (!notify.box.checked) return update({ notify: false });
    if (permissionOf(deps) === 'granted') return update({ notify: true });
    // Not asked yet: the browser's question comes from this click.
    deps.reach.unlockAudio();
    const settle = (granted: boolean) => update(granted ? { notify: true } : {});
    try {
      void Promise.resolve(notificationOf(deps)?.requestPermission()).then((a) => settle(a === 'granted'), () => settle(false));
    } catch {
      settle(false);
    }
  };
  sound.box.onchange = () => update({ sound: sound.box.checked });
  volume.onchange = () => update({ volume: Number(volume.value) / 100 });
  volume.oninput = () => update({ volume: Number(volume.value) / 100 });
  names.box.onchange = () => update({ hideNames: names.box.checked });
  test.onclick = () => {
    deps?.reach.unlockAudio();
    void deps?.reach.playTest().catch(() => {});
  };

  refresh();
  section.append(head, notify.row, hint, sound.row, volumeRow, names.row, test);
  return section;
}
