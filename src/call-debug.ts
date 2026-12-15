import { formatAll, formatLink } from './call-timings';
import type { MediaTransport } from './media';

/** `?calldebug` in the address turns the call timings readout on. */
export function callDebugOn(search: string): boolean {
  return new URLSearchParams(search).has('calldebug');
}

const FLASH_MS = 2000;

/**
 * A small panel in the corner listing each call's connect times (see `formatAll`), with a Copy button and a Hide/Show
 * toggle. Debug only: it is built only when the address has `?calldebug`. Everything is set with `textContent`
 * because names are user input. Nothing is sent anywhere.
 */
export function startCallDebug(media: MediaTransport, nameOf: (id: string) => string): void {
  media.debugTimings = true;

  const box = document.createElement('aside');
  box.id = 'callDebug';
  box.setAttribute('aria-label', 'Call timings');
  box.style.cssText =
    'position:fixed;right:16px;bottom:16px;z-index:40;max-width:min(520px,calc(100vw - 32px));max-height:40vh;overflow:auto;' +
    'padding:8px;border-radius:8px;background:rgba(10,10,24,.88);color:#e8e8f0;font:11px/1.4 ui-monospace,Menlo,Consolas,monospace;';

  const bar = document.createElement('div');
  bar.style.cssText = 'display:flex;gap:6px;justify-content:flex-end;margin-bottom:6px;';
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.textContent = 'Copy';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.textContent = 'Hide';
  toggle.setAttribute('aria-expanded', 'true');
  const pre = document.createElement('pre');
  pre.style.cssText = 'margin:0;white-space:pre-wrap;word-break:break-word;user-select:text;';
  bar.append(copy, toggle);
  box.append(bar, pre);
  document.body.append(box);

  const render = () => {
    const { links, micMs } = media.callTimings();
    pre.textContent = formatAll(links, micMs, nameOf, new Date());
  };

  let copyTimer: number | undefined;
  const say = (text: string) => {
    copy.textContent = text;
    window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => (copy.textContent = 'Copy'), FLASH_MS);
  };
  copy.onclick = () => {
    const text = pre.textContent ?? '';
    const fallback = () => {
      const range = document.createRange();
      range.selectNodeContents(pre);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      let done = false;
      try {
        done = document.execCommand('copy');
      } catch {
        done = false;
      }
      say(done ? 'Copied' : 'Select and press Ctrl+C');
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => say('Copied'), fallback);
    else fallback();
  };
  toggle.onclick = () => {
    const hide = !pre.hidden;
    pre.hidden = hide;
    toggle.textContent = hide ? 'Show' : 'Hide';
    toggle.setAttribute('aria-expanded', String(!hide));
  };

  media.onTimings = (due) => {
    render();
    if (due) console.info('[calldebug] ' + formatLink(due, nameOf(due.id)));
  };
  render();
}
