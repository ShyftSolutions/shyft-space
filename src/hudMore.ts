// The "More" menu of the narrow top bar (ui-quality step 2a). Below BAR_MORE_BELOW the buttons Admin, Arena and Pets leave the
// pill: the buttons themselves stay where they are (same DOM nodes, same handlers, shortcuts and aria-pressed), they only get the
// class `moved` (display: none), and the menu holds one proxy item per moved button that calls `.click()` on the original.
// Which buttons move is decided by barOverflow in src/hudLayout.ts; src/hudZones.ts calls `measure` and `apply` from its one pass.
import type { BarButtonId, BarMovable, BarOverflowInput } from './hudLayout';

/** The bar's movable buttons: page order (the order they appear in the menu) and the id of each button. */
const MENU_ORDER: readonly BarMovable[] = ['pets', 'arena', 'admin'];
const BUTTON_ID: Record<BarButtonId, string> = {
  mic: 'micBtn', cam: 'camBtn', desk: 'deskBtn', character: 'characterBtn', status: 'statusBtn', pets: 'petsBtn', arena: 'arenaBtn', admin: 'adminBtn',
};

/** Where focus goes in the open menu for a key: the next, previous, first or last of `count` items (wrapping); null for any other key. */
export function menuStep(index: number, count: number, key: string): number | null {
  if (count <= 0) return null;
  if (key === 'ArrowDown') return (index + 1) % count;
  if (key === 'ArrowUp') return (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

/**
 * Whether the menu closes when focus leaves one of its two parts (the button, the menu): only when focus goes to something outside
 * both. `nextInside` is whether the element that takes focus is inside the button or the menu, or null when focus goes nowhere (a click
 * on the page, the window losing focus): the pointer handler deals with clicks, so the menu stays open then.
 */
export function closesOnFocusOut(nextInside: boolean | null): boolean {
  return nextInside === false;
}

/** The state a menu item shows (aria-checked): the moved button's panel is open when it is pressed or lit (`on`). */
export function itemChecked(ariaPressed: string | null, lit: boolean): boolean {
  return ariaPressed === 'true' || lit;
}

export type BarMeasure = Omit<BarOverflowInput, 'viewW' | 'barMaxW'>;

export class MoreMenu {
  private btn!: HTMLButtonElement;
  private menu!: HTMLElement;
  private modes!: HTMLElement;
  private items = new Map<BarMovable, HTMLButtonElement>();
  private ready = false;
  /** Measured widths, by button, with the markup they were measured for (the Status label changes its width). */
  private widths = new Map<BarButtonId, { key: string; w: number }>();
  private fixed: { separatorW: number; moreW: number; gap: number; padding: number } | null = null;

  /** Finds the markup and wires the menu. False when the page has no menu (nothing to do then). */
  init(doc: Document = document): boolean {
    const btn = doc.getElementById('moreBtn') as HTMLButtonElement | null;
    const menu = doc.getElementById('moreMenu');
    const modes = doc.getElementById('modes');
    if (!btn || !menu || !modes) return false;
    this.btn = btn;
    this.menu = menu;
    this.modes = modes;
    for (const id of MENU_ORDER) {
      const orig = doc.getElementById(BUTTON_ID[id]);
      if (!orig) continue;
      const item = doc.createElement('button');
      item.type = 'button';
      item.setAttribute('role', 'menuitemcheckbox');
      item.setAttribute('aria-checked', 'false');
      item.hidden = true;
      item.addEventListener('click', () => {
        this.close();
        orig.click();
      });
      this.items.set(id, item);
      menu.append(item);
    }
    btn.addEventListener('click', () => (this.isOpen() ? this.close() : this.open()));
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' && !this.isOpen()) {
        e.preventDefault();
        this.open();
      }
    });
    menu.addEventListener('keydown', (e) => {
      const list = this.visibleItems();
      const at = list.indexOf(doc.activeElement as HTMLButtonElement);
      const next = menuStep(at, list.length, e.key);
      if (next === null) return;
      e.preventDefault();
      list[next].focus();
    });
    // Tab (or any other way) taking focus out of the button and the menu closes it.
    const onFocusOut = (e: FocusEvent) => {
      if (!this.isOpen()) return;
      const next = e.relatedTarget;
      const nextInside = next instanceof Node ? menu.contains(next) || btn.contains(next) : null;
      if (closesOnFocusOut(nextInside)) this.close();
    };
    btn.addEventListener('focusout', onFocusOut);
    menu.addEventListener('focusout', onFocusOut);
    // Esc closes the menu first (and is not passed on to the page's own Esc steps); a press outside closes it too.
    doc.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.isOpen()) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      this.close();
      btn.focus({ preventScroll: true });
    }, true);
    doc.addEventListener('pointerdown', (e) => {
      if (this.isOpen() && e.target instanceof Node && !menu.contains(e.target) && !btn.contains(e.target)) this.close();
    }, true);
    this.ready = true;
    return true;
  }

  isOpen(): boolean {
    return this.ready && !this.menu.hidden;
  }

  private visibleItems(): HTMLButtonElement[] {
    return [...this.items.values()].filter((i) => !i.hidden);
  }

  /** Shows the menu and puts focus on its first item, so the keyboard path works the same as the mouse one. */
  open() {
    if (!this.ready || this.btn.hidden) return;
    this.syncLit();
    this.menu.hidden = false;
    this.btn.setAttribute('aria-expanded', 'true');
    this.visibleItems()[0]?.focus({ preventScroll: true });
  }

  close() {
    if (!this.ready) return;
    this.menu.hidden = true;
    this.btn.setAttribute('aria-expanded', 'false');
  }

  /**
   * Which buttons are in the menu now. Writes only what differs, so a pass that finds nothing new changes nothing. The originals get
   * the class `moved`; they are never hidden or moved in the page.
   */
  apply(moved: readonly BarMovable[]) {
    if (!this.ready) return;
    for (const id of MENU_ORDER) {
      const orig = this.original(id);
      const item = this.items.get(id);
      if (!orig || !item) continue;
      const inMenu = moved.includes(id) && !orig.hidden;
      if (orig.classList.contains('moved') !== inMenu) orig.classList.toggle('moved', inMenu);
      if (item.hidden === inMenu) item.hidden = !inMenu;
      const label = (orig.textContent ?? '').trim();
      if (item.textContent !== label) item.textContent = label;
      if (item.title !== orig.title) item.title = orig.title;
    }
    const any = this.visibleItems().length > 0;
    if (this.btn.hidden === any) this.btn.hidden = !any;
    if (!any && this.isOpen()) this.close();
    this.syncLit();
  }

  /** The More button and the menu items light up when the panel of a moved button is open (the originals carry `on`). */
  syncLit() {
    if (!this.ready) return;
    let lit = false;
    for (const [id, item] of this.items) {
      const orig = this.original(id);
      const on = !item.hidden && !!orig?.classList.contains('on');
      if (item.classList.contains('on') !== on) item.classList.toggle('on', on);
      const checked = String(!item.hidden && itemChecked(orig?.getAttribute('aria-pressed') ?? null, !!orig?.classList.contains('on')));
      if (item.getAttribute('aria-checked') !== checked) item.setAttribute('aria-checked', checked);
      lit ||= on;
    }
    if (this.btn.classList.contains('on') !== lit) this.btn.classList.toggle('on', lit);
  }

  private original(id: BarMovable): HTMLElement | null {
    return this.modes.ownerDocument.getElementById(BUTTON_ID[id]);
  }

  /** Forget measured widths (the font arrived): the next `measure` reads them again. */
  invalidate() {
    this.widths.clear();
    this.fixed = null;
  }

  /**
   * The widths barOverflow needs, null while the bar is not on the page. A width is read once per button label (the markup is the
   * key); a button that sits in the menu is shown for the read and put back in the same frame, so nothing is painted in between.
   */
  measure(): BarMeasure | null {
    if (!this.ready || this.modes.getClientRects().length === 0) return null;
    const widths = {} as Record<BarButtonId, number>;
    for (const id of Object.keys(BUTTON_ID) as BarButtonId[]) {
      const el = this.modes.ownerDocument.getElementById(BUTTON_ID[id]);
      if (!el || el.hidden) {
        widths[id] = 0;
        continue;
      }
      const key = el.innerHTML;
      const known = this.widths.get(id);
      if (known && known.key === key) {
        widths[id] = known.w;
        continue;
      }
      const wasMoved = el.classList.contains('moved');
      if (wasMoved) el.classList.remove('moved');
      const w = el.getBoundingClientRect().width;
      if (wasMoved) el.classList.add('moved');
      this.widths.set(id, { key, w });
      widths[id] = w;
    }
    if (!this.fixed) {
      const css = this.modes.ownerDocument.defaultView?.getComputedStyle(this.modes);
      const num = (v: string | undefined) => Number.parseFloat(v ?? '') || 0;
      const sep = this.modes.querySelector('.sep');
      const sepCss = sep ? this.modes.ownerDocument.defaultView?.getComputedStyle(sep) : undefined;
      const wasHidden = this.btn.hidden;
      if (wasHidden) this.btn.hidden = false;
      const moreW = this.btn.getBoundingClientRect().width;
      if (wasHidden) this.btn.hidden = true;
      this.fixed = {
        separatorW: sep ? sep.getBoundingClientRect().width + num(sepCss?.marginLeft) + num(sepCss?.marginRight) : 0,
        moreW,
        gap: num(css?.columnGap),
        padding: num(css?.paddingLeft) + num(css?.paddingRight) + num(css?.borderLeftWidth) + num(css?.borderRightWidth),
      };
    }
    return { admin: !(this.modes.ownerDocument.getElementById('adminBtn')?.hidden ?? true), widths, ...this.fixed };
  }
}
