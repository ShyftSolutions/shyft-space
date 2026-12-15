// Applies the rules of src/hudSlots.ts to the page: one side panel at a time (Status, Admin, Arena, Pets, Keys, Customize desk,
// build mode) and one centre dialog showing (desk card, arena shop, scoreboard). Each module opens and closes its panel
// through here; the manager owns the open flag, lights the opener button and hides the older centre dialog.
import {
  DEFAULT_POLICY,
  EMPTY_SLOTS,
  closeCentre,
  closeSide,
  escCentre,
  escTarget,
  focusTarget,
  matchEntry,
  openCentre,
  openSide,
  visibleCentre,
  type CentreId,
  type SideId,
  type SlotPolicy,
  type SlotState,
} from './hudSlots';

interface SideHooks {
  /** Show the panel (the manager has already made it the owner). */
  open(): void;
  /** Hide the panel (the manager has already taken the spot back). */
  close(): void;
}

interface CentreEntry {
  el: string;
  /** Close the dialog for good (Esc). */
  close(): void;
}

/** Opener buttons that light up while their panel owns the spot. */
const LIT: SideId[] = ['status', 'admin', 'arena', 'pets', 'keys'];
/** Every side panel with an opener button (focusTarget): the button says whether its panel is open (aria-expanded). Customize desk has none. */
const OPENERS: SideId[] = ['status', 'admin', 'arena', 'pets', 'keys', 'builder'];

export class HudPanels {
  state: SlotState = EMPTY_SLOTS;
  policy: SlotPolicy = DEFAULT_POLICY;
  /** Shows the short "close the other one first" note. */
  notify: (text: string) => void = () => {};
  /** Called when the visible centre dialog changes (the look hint hides under one). */
  onCentreChange: () => void = () => {};
  private side = new Map<SideId, SideHooks>();
  private centre = new Map<CentreId, CentreEntry>();
  private lastTop: CentreId | null = null;

  private sideListeners: ((owner: SideId | null) => void)[] = [];
  private lastOwner: SideId | null = null;

  /**
   * `body` carries `data-side` (the open side panel's id, or empty): the one place the layout reads "a side panel is open" from.
   * It is null where there is no page (the unit tests pass their own object).
   */
  constructor(
    private byId: (id: string) => HTMLElement | null = (id) => document.getElementById(id),
    private body: { dataset: Record<string, string | undefined> } | null = typeof document !== 'undefined' ? document.body : null,
  ) {
    if (this.body) this.body.dataset.side = '';
  }

  /** Which side panel owns the spot, or null when none is open. The layout (music card side, right column) asks here, never a panel's `hidden`. */
  sideOwner(): SideId | null {
    return this.state.side;
  }

  /** Called after the owner of the side spot changes (open, replace, close, Esc). Returns a function that stops it. */
  onSideChange(cb: (owner: SideId | null) => void): () => void {
    this.sideListeners.push(cb);
    return () => {
      this.sideListeners = this.sideListeners.filter((f) => f !== cb);
    };
  }

  registerSide(id: SideId, hooks: SideHooks) {
    this.side.set(id, hooks);
  }

  registerCentre(id: CentreId, el: string, close: () => void) {
    this.centre.set(id, { el, close });
  }

  isOpen(id: SideId) {
    return this.state.side === id;
  }

  /** Would opening `id` be allowed now? Says why not when it is refused. */
  canOpen(id: SideId) {
    const r = openSide(this.state, id, this.policy);
    if (!r.ok) this.notify(r.reason);
    return r.ok;
  }

  /** Make `id` the owner of the side spot, closing the one it replaces. False (with a note) when a held panel refuses. */
  open(id: SideId) {
    const r = openSide(this.state, id, this.policy);
    if (!r.ok) {
      this.notify(r.reason);
      return false;
    }
    if (r.state === this.state) return true; // already the owner
    this.state = r.state;
    for (const c of r.close) this.side.get(c)?.close();
    this.side.get(id)?.open();
    this.paintButtons();
    this.sideChanged();
    return true;
  }

  close(id: SideId) {
    if (this.state.side !== id) return;
    this.state = closeSide(this.state, id);
    this.side.get(id)?.close();
    this.paintButtons();
    this.sideChanged();
  }

  toggle(id: SideId) {
    if (this.isOpen(id)) this.close(id);
    else this.open(id);
  }

  /** Start match / Join: refused while Customize desk holds the spot (its unsaved changes would be lost). */
  canEnterMatch() {
    const r = matchEntry(this.state, this.policy);
    if (!r.ok) this.notify(r.reason);
    return r.ok;
  }

  /** A centre dialog wants to show (true) or is gone (false). Newest on top; the older one waits hidden. */
  setCentre(id: CentreId, open: boolean) {
    const has = this.state.centre.includes(id);
    if (open !== has) this.state = open ? openCentre(this.state, id) : closeCentre(this.state, id);
    this.paintCentre();
  }

  /** True when `id` is the centre dialog that shows. */
  centreShows(id: CentreId) {
    return visibleCentre(this.state) === id;
  }

  anyCentre() {
    return visibleCentre(this.state) !== null;
  }

  /** Esc closes the top centre dialog (never the held scoreboard) and says so; it comes before the large shared screen. */
  escapeCentre() {
    const id = escCentre(this.state);
    if (!id) return false;
    this.centre.get(id)?.close();
    return true;
  }

  /**
   * Esc after the page's own steps (typing, pen, large share, pet menu): closes the top centre dialog, else the side panel
   * (never build mode or Customize desk), and puts focus back on the side panel's button. True when it closed something.
   */
  escape() {
    const t = escTarget(this.state, { typing: false, penDown: false, largeShare: false, petMenu: false });
    if (!t) return false;
    if (t.kind === 'centre') {
      this.centre.get(t.id)?.close();
      return true;
    }
    if (t.kind !== 'side') return false;
    this.close(t.id);
    const btnId = focusTarget(t.id);
    const btn = btnId ? this.byId(btnId) : null;
    // Focus goes back to the button that opened the panel; it stays there for keyboard use (Space and Enter press it, rule F1 in src/hudKeys.ts).
    if (btn && !btn.hidden) btn.focus({ preventScroll: true });
    return true;
  }

  /**
   * Esc while the Pointing board is open: closes whichever side panel is open (never build mode or Customize desk) and says so, so the first Esc
   * closes the panel and only the next one the board. Focus is not moved (the board's own focus rules apply). False when none was closed.
   */
  closeOwner() {
    const owner = this.state.side;
    if (!owner || owner === 'builder' || owner === 'deskLook') return false;
    this.close(owner);
    return true;
  }

  private sideChanged() {
    const owner = this.state.side;
    if (owner === this.lastOwner) return;
    this.lastOwner = owner;
    if (this.body) this.body.dataset.side = owner ?? '';
    for (const f of [...this.sideListeners]) f(owner);
  }

  private paintButtons() {
    for (const id of LIT) {
      const btnId = focusTarget(id);
      const btn = btnId ? this.byId(btnId) : null;
      if (!btn) continue;
      const on = this.state.side === id;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
    }
    for (const id of OPENERS) {
      const btnId = focusTarget(id);
      const btn = btnId ? this.byId(btnId) : null;
      btn?.setAttribute('aria-expanded', String(this.state.side === id));
    }
  }

  private paintCentre() {
    const top = visibleCentre(this.state);
    for (const [id, c] of this.centre) {
      const el = this.byId(c.el);
      if (el && el.hidden !== (top !== id)) el.hidden = top !== id;
    }
    if (top === this.lastTop) return;
    this.lastTop = top;
    this.onCentreChange();
  }
}

export const hudPanels = new HudPanels();
