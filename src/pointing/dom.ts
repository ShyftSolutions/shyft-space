// Small DOM helpers the board's parts share: element making, keyed child order, and the two-click confirm.
// Nothing here touches `document` at load time, so a unit test may import the modules that use it.

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** A button of the board (never submits a form). */
export function button(label: string, onClick: () => void, className = '', ariaLabel?: string): HTMLButtonElement {
  const b = el('button', className, label);
  b.type = 'button';
  if (ariaLabel) b.setAttribute('aria-label', ariaLabel);
  b.onclick = onClick;
  return b;
}

/** Sets text only when it differs (keeps screen readers and the caret quiet). */
export function setText(e: HTMLElement, text: string) {
  if (e.textContent !== text) e.textContent = text;
}

/** Puts `wanted` in `parent` in that order, touching only what is out of place (a 500-card board stays cheap). */
export function syncChildren(parent: HTMLElement, wanted: readonly Node[]) {
  for (let i = 0; i < wanted.length; i++) {
    const node = wanted[i];
    const current = parent.childNodes[i];
    if (current !== node) parent.insertBefore(node, current ?? null);
  }
  while (parent.childNodes.length > wanted.length) parent.lastChild?.remove();
}

/**
 * Where Tab must jump so focus stays inside a dialog: `count` focusable controls, `current` the index of the one that has focus
 * (-1: the dialog itself). Returns the index to focus, or null when the browser's own Tab step stays inside.
 */
export function wrapFocusIndex(count: number, current: number, backwards: boolean): number | null {
  if (count <= 0) return null;
  if (backwards) return current <= 0 ? count - 1 : null;
  return current >= count - 1 ? 0 : null;
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

/** Keeps Tab and Shift+Tab inside `box` (a dialog): at its last control Tab goes to the first, and back. */
export function trapTab(box: HTMLElement, e: KeyboardEvent) {
  if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
  const items = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((x) => !x.closest('[hidden]'));
  if (items.length === 0) {
    e.preventDefault(); // nothing to move to: stay on the dialog
    return;
  }
  const to = wrapFocusIndex(items.length, items.indexOf(document.activeElement as HTMLElement), e.shiftKey); // indexOf takes any element; -1 when it is the box itself
  if (to === null) return;
  e.preventDefault();
  items[to].focus();
}

// ---------------------------------------------------------------------------------------------------------------------
// Two-click confirm

let armed: Confirm | null = null;

/** Esc: cancels the confirm that is open, if any. Returns whether one was. */
export function cancelConfirm(): boolean {
  if (!armed) return false;
  armed.cancel();
  return true;
}

/**
 * A button that asks before it acts: the first click swaps it for the question with "confirm" and "Cancel", the second
 * click runs. Only one is open at a time; Esc, Cancel, or the button going away puts it back.
 */
export class Confirm {
  readonly root = el('span', 'pbConfirm');
  private trigger: HTMLButtonElement;
  private ask = el('span', 'pbAsk');
  private yes: HTMLButtonElement;
  private no: HTMLButtonElement;
  private open = false;

  constructor(label: string, private question: string, confirmLabel: string, private run: () => void, opts: { className?: string; ariaLabel?: string } = {}) {
    this.trigger = button(label, () => this.arm(), opts.className ?? '', opts.ariaLabel);
    this.yes = button(confirmLabel, () => {
      this.cancel();
      this.run();
    }, 'pbDanger');
    this.no = button('Cancel', () => {
      this.cancel();
      this.trigger.focus();
    });
    this.root.append(this.trigger);
  }

  get isOpen(): boolean {
    return this.open;
  }

  /** The question can change with the person or tag it names. */
  set text(question: string) {
    this.question = question;
    if (this.open) this.ask.textContent = question;
  }

  private arm() {
    if (armed && armed !== this) armed.cancel();
    armed = this;
    this.open = true;
    this.ask.textContent = this.question;
    this.ask.setAttribute('role', 'alert');
    this.root.replaceChildren(this.ask, this.yes, this.no);
    this.yes.focus();
  }

  cancel() {
    if (!this.open) return;
    this.open = false;
    if (armed === this) armed = null;
    this.root.replaceChildren(this.trigger);
  }

  set hidden(h: boolean) {
    if (h) this.cancel();
    this.root.hidden = h;
  }
}
