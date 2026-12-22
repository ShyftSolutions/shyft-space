// Reservation board: the office panel. A centre dialog (src/hudSlots.ts `reservations`) that opens with R or the calendar button in the bar,
// in the map and in first person, also during a call. The list and every change come from the server through ./client.ts (the server decides
// who has what); the rules are shared/reservations.ts, the viewer's days and words are ./time.ts.
// There is deliberately no field for a note or a description: a booking is an app, a time and a first name.
import { at } from '../base';
import { hudPanels } from '../hudPanels';
import { icon } from '../icons';
import {
  DAYS_AHEAD, HOUR, MAX_BLOCK_HOURS, blockFromSlots, bookingAt, bookingEnd, checkBook, dragEnd, findConflict, glance, hourStart, upcomingMine,
  type Booking,
} from '../../shared/reservations';
import type { BookingView } from '../../shared/protocol';
import { QUICK_HOURS, choicesFor, type Stop, type Wanted } from './choices';
import type { ReservationClient } from './client';
import {
  addDays, clockSpan, dayWord, daySlots, fullLabel, glanceWords, horizonEnd, hourLabel, hoursText, rangeLabel, refusalText, shortRange, spanLabel,
  startOfDay, type RefusalCode,
} from './time';

export interface ReservationHooks {
  /** What this browser knows of the board, and the way to book and cancel (the server decides). */
  client: ReservationClient;
  /** My member id: a booking is mine when its owner is this. */
  memberId(): string;
  /** The panel just opened: the page lets go of the mouse in first person and of the keys that were held. Not on the board page. */
  onOpen?(): void;
  /** The bar's button; it shows the panel is open and gets the focus back when the panel closes. Not on the board page. */
  opener?: HTMLElement;
  /**
   * The board page (reservations.html) is not the office: the board is always the page, with no ×, no bar button and no hud, and a
   * link back to the office. It is open while the client says the board is on, and says why it is not otherwise (`PageState`).
   */
  page?: true;
  /** Page only: whether the first `boardWelcome` has come ("Connecting…" until then). Absent = it has. */
  welcomed?(): boolean;
}

/** What the board page shows: waiting for the first welcome, a server with the board turned off, or the board. */
export type PageState = 'connecting' | 'off' | 'on';

/** The words of the two states in which there is no board. */
export const PAGE_STATE_TEXT: Record<Exclude<PageState, 'on'>, string> = {
  connecting: 'Connecting…',
  off: 'The reservation board is turned off.',
};

/** The page's state from the client: the board is on, or (once a welcome has come) off, or nothing has come yet. A later welcome may flip it either way. */
export function pageState(enabled: boolean, welcomed: boolean): PageState {
  return enabled ? 'on' : welcomed ? 'off' : 'connecting';
}

type BookPop = { kind: 'book' } & Wanted;
type Pop = BookPop | { kind: 'cancel'; id: string };
interface Drag { row: number; anchor: number; end: number; pointer: number; x: number; free: boolean[] }

/** Keys the panel uses itself: the page's own handler (walking, chat, jump) never sees them while they are pressed inside the panel. */
const MIN_ROW_H = 36;
const OWN_KEYS = new Set(['Enter', 'NumpadEnter', 'Space', 'Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}
function btn(cls: string, text: string, label?: string): HTMLButtonElement {
  const b = el('button', cls, text);
  b.type = 'button';
  if (label) b.setAttribute('aria-label', label);
  return b;
}
const longDay = (ms: number) => new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'short', day: 'numeric' }).format(ms);
const shortDay = (ms: number) => new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(ms);

function zoneText(now: number): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone.replace(/_/g, ' ');
  const short = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(now).find((p) => p.type === 'timeZoneName')?.value ?? '';
  return short ? `${zone} (${short})` : zone;
}

/** The first of the words that fits (`fits` says so for one), else the last: the shortest. */
export function firstFitting(options: readonly string[], fits: (text: string) => boolean): string {
  return options.find(fits) ?? options[options.length - 1] ?? '';
}

/** After a cancel from the Mine list: the key of the Cancel button that takes the focus (the next row, else the one above), or null when the list is empty. */
export function focusAfterCancel(keys: readonly string[], cancelled: string): string | null {
  const i = keys.indexOf(cancelled);
  const rest = keys.filter((k) => k !== cancelled);
  if (rest.length === 0) return null;
  return rest[Math.min(Math.max(i, 0), rest.length - 1)];
}

/** One rung of a busy or free chip's first line: the name (or "Busy") and what follows it. */
export interface ChipRung {
  name: string;
  rest: string;
}

/**
 * Splits the wordings of glanceWords into rungs. A wording that starts with the person's name keeps it; the "Busy until ..." wordings
 * (the name dropped) say "Busy". The last name-keeping rung is where a name is cut, only when no rung fits.
 */
export function chipRungs(main: readonly string[], name: string): ChipRung[] {
  return main.map((m) => {
    const lead = `${name} until`;
    if (m.startsWith(lead)) return { name, rest: m.slice(name.length) };
    if (m.startsWith('Busy until')) return { name: 'Busy', rest: m.slice('Busy'.length) };
    return { name: m, rest: '' };
  });
}

/** The line in the header: who I book as, or why I can only look, then the zone the times are in. */
export function whoLineText(me: string | null, readOnly: boolean, zone: string): string {
  const sentence = me === null ? refusalText('guest', null, '', 0) : readOnly ? refusalText('read-only', null, '', 0) : '';
  const lead = sentence ? sentence.replace(/\.$/, '') : `Booking as ${me}`;
  return `${lead} · times in your time zone: ${zone}`;
}

/** Bookings of one person that touch on one app, as the board shows them: one, with the saved bookings as its parts. */
export interface JoinedBooking extends Booking {
  /** In time order; only one when nothing touches it. */
  parts: Booking[];
}

/**
 * Joins touching bookings for display only: the same app, the same owner (two people who share a first name stay apart) and the same
 * name, any number in a row. What is saved, booked and cancelled stays each booking on its own.
 */
export function joinBookings(bookings: readonly Booking[]): JoinedBooking[] {
  const runs: JoinedBooking[] = [];
  for (const b of [...bookings].sort((x, y) => x.app.localeCompare(y.app) || x.start - y.start)) {
    const last = runs[runs.length - 1];
    if (last && last.app === b.app && last.owner === b.owner && last.name === b.name && bookingEnd(last) === b.start) {
      last.hours += b.hours;
      last.parts.push(b);
    } else runs.push({ ...b, parts: [b] });
  }
  return runs;
}

/** What the cancel dialog adds when the booking is part of a longer box: the hours that stay. '' when there are none. */
export function restStaysLine(bookings: readonly Booking[], id: string, now: number): string {
  const run = joinBookings(bookings).find((j) => j.parts.some((p) => p.id === id));
  const gone = run?.parts.find((p) => p.id === id);
  if (!run || !gone) return '';
  const day = startOfDay(gone.start);
  const rest = joinBookings(run.parts.filter((p) => p !== gone)).map((r) => {
    const end = bookingEnd(r);
    return startOfDay(r.start) === day && startOfDay(end) === day ? `${hourLabel(r.start)} – ${hourLabel(end)}` : rangeLabel(r.start, end, now);
  });
  return rest.length ? `The rest stays booked: ${rest.join(' and ')}.` : '';
}

/** The cancel dialog's "whole booking" sentence: not for a single hour, and not beside the line that says what stays booked. */
export function wholeLine(hours: number, rest: string): string {
  return hours > 1 && !rest ? 'Cancelling any hour cancels the whole booking.' : '';
}

/** One saved booking inside a block: the columns it takes, counted from the block's first, and how many of those are day columns. */
export interface BlockPart {
  id: string;
  at: number;
  n: number;
  wideAt: number;
  wide: number;
}

/** One box as the grid draws it: a booking, or touching ones of one person, as a single block across the columns it covers. */
export interface BoardBlock {
  id: string;
  /** The first column, and the column after the last (a booking that began earlier starts at 0, one that runs on stops at the end). */
  from: number;
  to: number;
  mine: boolean;
  /** "You" for mine. */
  name: string;
  /**
   * The booking's own hours, "9 AM – 4 PM" (not cut at the last column); only "until 4 PM" when it began before the first column, where
   * "6 PM – 12 PM" would look backwards. A block one column wide has the compact "10–11 AM" for a 1-hour booking, and '' when it is
   * the sliver of a longer one.
   */
  hours: string;
  /** How many of its columns are the wider ones that name a day. */
  wide: number;
  parts: BlockPart[];
  /** It has ended. A running booking is not done, though some of its hours are past. */
  done: boolean;
}

/** A column that names its day under the hour, and is wider for it: the first one and each midnight. */
function namesDay(slots: readonly number[], i: number): boolean {
  return i === 0 || new Date(slots[i]).getHours() === 0;
}

/**
 * Where each hour of the box over columns `from` to `to` starts, and where the last one ends: so many columns from the box's first, so
 * many of them the wider day columns.
 */
export function hourOffsets(slots: readonly number[], from: number, to: number): { at: number; wide: number }[] {
  let wide = 0;
  return Array.from({ length: to - from + 1 }, (_, at) => {
    if (at > 0 && namesDay(slots, from + at - 1)) wide++;
    return { at, wide };
  });
}

/** A line or the hour's outline inside the box under the pointer, placed by the columns before it. */
function guide(cls: string, start: { at: number; wide: number }, end = start): HTMLElement {
  const e = el('span', cls);
  e.style.setProperty('--at', String(start.at));
  e.style.setProperty('--wide-at', String(start.wide));
  e.style.setProperty('--wide-len', String(end.wide - start.wide));
  return e;
}

/** The blocks of one app's row, left to right. `slots` are the grid's columns: consecutive hours. */
export function rowBlocks(bookings: readonly Booking[], app: string, slots: readonly number[], memberId: string, now: number): BoardBlock[] {
  if (!slots.length) return [];
  const column = (ms: number) => Math.min(slots.length, Math.max(0, Math.round((ms - slots[0]) / HOUR)));
  const wideIn = (from: number, to: number) => slots.slice(from, to).filter((_, i) => namesDay(slots, from + i)).length;
  return joinBookings(bookings.filter((b) => b.app === app))
    .filter((b) => column(bookingEnd(b)) > column(b.start))
    .map((b) => {
      const from = column(b.start);
      const to = column(bookingEnd(b));
      const mine = b.owner === memberId;
      const parts = b.parts.map((p) => {
        const start = column(p.start);
        const end = column(bookingEnd(p));
        return { id: p.id, at: start - from, n: end - start, wideAt: wideIn(from, start), wide: wideIn(start, end) };
      });
      return {
        id: b.id, from, to, mine,
        name: mine ? 'You' : b.name,
        hours: to - from <= 1 ? (b.hours === 1 ? shortRange(b.start, bookingEnd(b)) : '') : b.start < slots[0] ? `until ${hourLabel(bookingEnd(b))}` : `${hourLabel(b.start)} – ${hourLabel(bookingEnd(b))}`,
        wide: wideIn(from, to),
        parts: parts.filter((p) => p.n > 0), // a part that ended before the first column has no hour to point at
        done: bookingEnd(b) <= now,
      };
    });
}

/**
 * The block's element. It is drawn only: the cells under it take the pointer and the keys and carry the spoken words. Mine also carries
 * one see-through layer per saved booking (`lits`, by id): the hours that a click there would cancel.
 */
function blockEl(b: BoardBlock): { block: HTMLElement; lits: Map<string, HTMLElement> } {
  const block = el('span', `rvBlock ${b.mine ? 'mine' : 'other'}${b.done ? ' done' : ''}${b.to - b.from === 1 ? ' short' : ''}`);
  block.setAttribute('aria-hidden', 'true');
  block.style.setProperty('--n', String(b.to - b.from));
  block.style.setProperty('--wide', String(b.wide));
  // Each line is sticky on its own: the name, usually the shorter one, stays beside the app names until the block is nearly gone.
  block.append(el('span', 'rvName', b.name));
  if (b.hours) block.append(el('span', 'rvWhen', b.hours));
  const lits = new Map<string, HTMLElement>();
  for (const p of b.mine ? b.parts : []) {
    const lit = el('span', 'rvLit');
    lit.style.setProperty('--at', String(p.at));
    lit.style.setProperty('--len', String(p.n));
    lit.style.setProperty('--wide-at', String(p.wideAt));
    lit.style.setProperty('--wide-len', String(p.wide));
    lits.set(p.id, lit);
    block.append(lit);
  }
  return { block, lits };
}

/** A rectangle on the screen. */
export interface Edges { left: number; top: number; right: number; bottom: number }

/**
 * Where the booking window goes: below the chosen hours, else above them, else to their right or left, always inside `bounds` and never
 * over the hours. When it fits nowhere it takes the roomier of below and above and is that high at most (it scrolls inside itself).
 */
export function windowPlace(hours: Edges, size: { width: number; height: number }, bounds: Edges, gap = 8): { left: number; top: number; maxHeight: number } {
  const within = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));
  const maxHeight = bounds.bottom - bounds.top;
  const height = Math.min(size.height, maxHeight);
  const left = within(hours.left, bounds.left, bounds.right - size.width);
  const below = bounds.bottom - hours.bottom - gap;
  const above = hours.top - gap - bounds.top;
  if (size.height <= below) return { left, top: hours.bottom + gap, maxHeight };
  if (size.height <= above) return { left, top: hours.top - gap - size.height, maxHeight };
  const top = within(hours.top, bounds.top, bounds.bottom - height);
  if (bounds.right - hours.right - gap >= size.width) return { left: hours.right + gap, top, maxHeight };
  if (hours.left - gap - bounds.left >= size.width) return { left: hours.left - gap - size.width, top, maxHeight };
  return below >= above ? { left, top: hours.bottom + gap, maxHeight: below } : { left, top: bounds.top, maxHeight: above };
}

/** The booking window's line for why the free hours end where they do. '' when there is nothing to name. */
export function stopLine(stop: Stop, start: number, memberId: string, now: number): string {
  if (stop === null) return '';
  if (stop === 'longest') return `${MAX_BLOCK_HOURS} hours is the longest booking`;
  if (stop === 'horizon') return `You can book up to ${DAYS_AHEAD} days ahead`;
  const when = startOfDay(stop.at) === startOfDay(start) ? hourLabel(stop.at) : fullLabel(stop.at, now);
  return `${stop.owner === memberId ? 'You have' : `${stop.name} has`} it from ${when}`;
}

/** A row of choices that is one stop for Tab (the arrows move inside it). */
function choiceGroup(cls: string, label: string): HTMLDivElement {
  const g = el('div', cls);
  g.setAttribute('role', 'group');
  g.setAttribute('aria-label', label);
  return g;
}

/** The one button of a group that Tab reaches: the focused one, else the chosen one, else the first shown. */
function rove(group: HTMLElement): void {
  const all = [...group.querySelectorAll('button')];
  const shown = all.filter((b) => !b.hidden);
  const stop = shown.find((b) => b === document.activeElement) ?? shown.find((b) => b.getAttribute('aria-pressed') === 'true') ?? shown[0];
  for (const b of all) b.tabIndex = b === stop ? 0 : -1;
}

/** A select's options, rebuilt only when they change (a redraw leaves an open list alone). */
function setOptions(sel: HTMLSelectElement, options: { value: number; text: string; off?: boolean }[], value: number): void {
  const sig = JSON.stringify(options);
  if (sel.dataset.sig !== sig) {
    sel.dataset.sig = sig;
    sel.replaceChildren(...options.map((o) => Object.assign(el('option', '', o.text), { value: String(o.value), disabled: !!o.off })));
  }
  sel.value = String(value);
}

/** The sideways scroll that leaves the column before `i` in view, whole, right of the app names (which are as wide as the first column's offset). */
export function scrollForColumn(columns: ArrayLike<{ offsetLeft: number; offsetWidth: number }>, i: number): number {
  return Math.max(0, columns[i].offsetLeft - columns[0].offsetLeft - (columns[i - 1]?.offsetWidth ?? 0));
}

/** One chip on the glance row: the pieces whose words are chosen to fit the chip's width. */
interface ChipFit {
  name: HTMLElement;
  time: HTMLElement;
  sub: HTMLElement;
  /** The wordings of the first line, longest first; the name part of the last rung that keeps the person's name is cut with "..." when none fits. */
  rungs: ChipRung[];
  subs: string[];
}

export class ReservationPanel {
  private open_ = false;
  private day = 0;
  private span: 7 | 14 = 7;
  private pop: Pop | null = null;
  private drag: Drag | null = null;
  private focusCell = { row: 0, i: 0 };
  private scrollTo: 'auto' | number | null = null;
  private timer = 0;
  private dragTimer = 0;
  private cells: HTMLTableCellElement[][] = [];
  /** The layer of my own booking under each of my booked cells (it sits in the block, in the block's first cell). */
  private litOf = new WeakMap<HTMLTableCellElement, HTMLElement>();
  /** The one that the pointer is over. */
  private hovered: HTMLElement | null = null;
  /** The cell the pointer is on. */
  private under: HTMLTableCellElement | null = null;
  /** The box each booked cell lies under, and its columns. */
  private boxOf = new WeakMap<HTMLTableCellElement, { block: HTMLElement; from: number; to: number }>();
  /** The hour lines and one hour's outline: a single element, moved into whichever box is pointed at. */
  private guides = el('span', 'rvGuides');
  private slots: number[] = [];
  private chips: ChipFit[] = [];
  /** The list as of the last time the board was drawn (every cell reads it, so it is taken once). */
  private bookings: BookingView[] = [];
  /** Something changed while a drag held the grid still: it is drawn again when the drag ends. */
  private dirty = false;
  /** The open pop's own check (the list may change under it: someone books the hour, or another of my bookings goes, while it is open). */
  private popCheck: (() => void) | null = null;

  private readonly client: ReservationClient;

  private head = el('div', 'rvHead');
  private whoLine = el('span', 'rvWho');
  private glanceEl = el('div', 'rvGlance');
  private nav = el('div', 'rvNav');
  private strip = el('div', 'rvStrip');
  private msg = el('p', 'rvMsg');
  private scroll = el('div', 'rvScroll');
  private mineEl = el('aside', 'rvMine');
  private bodyEl = el('div', 'rvBody');
  private scrim = el('div', 'rvScrim');
  private popEl = el('form', 'rvPop');
  /** The booking window: beside the chosen hours, with the board live behind it. */
  private bookEl = el('form', 'rvBook');
  /** The chosen hours on the board, as a dashed box with their time. */
  private pick = el('div', 'rvPick');
  private pickTime = el('span');
  private tip = el('div', 'rvTip');
  private table: HTMLTableElement | null = null;
  private nowLine = el('div', 'rvNowLine');
  /** The board page's "Connecting…" / "turned off" line, in place of the board. */
  private stateEl = el('p', 'rvPageState');
  private readonly page: boolean;

  constructor(private root: HTMLElement, private hooks: ReservationHooks) {
    this.client = hooks.client;
    this.page = hooks.page === true;
    this.build();
    if (this.page) {
      this.syncPage(); // "Connecting…" until the first welcome
      return;
    }
    hudPanels.registerCentre('reservations', root.id, () => this.close());
    // One panel at a time: a side panel (Status, Pets, Keys...) that opens takes the place of this one.
    hudPanels.onSideChange((owner) => {
      if (owner && this.open_) this.close();
    });
  }

  /** Office time (the page gave the client its clock). */
  private clock(): number {
    return this.client.now();
  }

  private get apps() {
    return this.client.apps;
  }


  private appName(id: string): string {
    return this.apps.find((a) => a.id === id)?.name ?? id;
  }

  /** Whether a booking is mine (the owner is my member id). */
  private isMine(b: Pick<Booking, 'owner'>): boolean {
    return b.owner === this.hooks.memberId();
  }

  /** The client heard something (a welcome, a booking, a cancel): the board shows it at once while it is open. */
  refresh(): void {
    if (this.page) return this.syncPage();
    if (!this.open_) return;
    if (!this.client.enabled) {
      this.close(); // the server this page reconnected to has no board
      return;
    }
    this.redraw();
  }

  private redraw(): void {
    if (this.drag) {
      this.dirty = true; // the grid under the pointer stays as it is until the drag ends
      return;
    }
    this.render();
  }

  /**
   * The board page's three states, taken from the client every time it hears something (a page has no "open" press): connecting and off show
   * their line in place of the board (and stop drawing it), on opens it (or draws it again). A later welcome can flip it either way.
   */
  private syncPage(): void {
    const state = pageState(this.client.enabled, this.hooks.welcomed?.() ?? true);
    this.stateEl.hidden = state === 'on';
    this.stateEl.textContent = state === 'on' ? '' : PAGE_STATE_TEXT[state];
    this.bodyEl.hidden = state !== 'on';
    if (state !== 'on') {
      this.whoLine.textContent = '';
      this.shut();
    } else if (this.open_) this.redraw();
    else this.open(false);
  }

  get isOpen(): boolean {
    return this.open_;
  }

  toggle(viaKeyboard: boolean): void {
    if (this.open_) this.close();
    else this.open(viaKeyboard);
  }

  /** Opens the board. Refused with the usual note while build mode or Customize desk holds the side spot; a plain side panel is closed first. */
  open(viaKeyboard: boolean): boolean {
    if (this.open_) return true;
    if (!this.client.enabled) return false; // the server has no board
    if (!this.page) {
      // `keys` only asks the held-panel rule (build mode, Customize desk): any plain side panel would be closed for this one.
      if (!hudPanels.canOpen('keys')) return false;
      const owner = hudPanels.sideOwner();
      if (owner) hudPanels.close(owner);
    }
    const now = this.clock();
    this.day = startOfDay(now);
    this.pop = null;
    this.msg.textContent = '';
    this.msg.className = 'rvMsg';
    this.open_ = true;
    this.scrollTo = 'auto';
    this.focusCell = { row: 0, i: 0 };
    if (!this.page) hudPanels.setCentre('reservations', true); // shown first: the grid is measured when it is drawn
    this.render();
    this.hooks.opener?.setAttribute('aria-expanded', 'true');
    this.hooks.opener?.classList.add('on');
    this.hooks.onOpen?.();
    this.timer = window.setInterval(() => this.tick(), 30_000);
    // From the keyboard the focus goes to the board itself (not an hour): Tab goes on to its controls, and Enter still opens the chat.
    if (viaKeyboard) this.root.focus({ preventScroll: true });
    return true;
  }

  /** The chat that lay over the board has closed: the focus comes back to the board (not when it is already inside it). */
  focusBack(): void {
    if (!this.open_ || this.root.hidden || this.root.contains(document.activeElement)) return;
    this.root.focus({ preventScroll: true });
  }

  /** Closes the board. The board page never closes it (it is the page): only the server having no board stops it, `shut`. */
  close(): void {
    if (this.page || !this.open_) return;
    this.shut();
    hudPanels.setCentre('reservations', false);
    this.hooks.opener?.setAttribute('aria-expanded', 'false');
    this.hooks.opener?.classList.remove('on');
    // Focus goes back to the bar's button, as it does for the side panels.
    if (this.root.contains(document.activeElement)) this.hooks.opener?.focus({ preventScroll: true });
  }

  /** Stops showing and drawing the board (any open pop and drag go with it). */
  private shut(): void {
    if (!this.open_) return;
    this.open_ = false;
    this.cancelDrag();
    this.pop = null;
    this.renderPop();
    window.clearInterval(this.timer);
    this.tip.hidden = true;
  }

  // ---- The page of the panel (built once) ---------------------------------------------------------------------------------------

  private build(): void {
    const root = this.root;
    root.classList.add('rvRoot');
    root.tabIndex = -1;
    const title = el('h2', 'rvTitle');
    title.append(Object.assign(el('span', 'rvTitleIcon'), { innerHTML: icon('calendar') }), 'Reservations');
    // One link in the header: from the board page back to the office, from the office board out to the board on its own page (a new tab,
    // so a meeting is never left). A plain link: Tab reaches it and Enter opens it (onKey leaves Enter alone away from the grid).
    const link = el('a', 'rvLink', this.page ? 'Open the office' : 'Open as its own page');
    link.href = at(this.page ? '/' : '/reservations');
    if (!this.page) {
      link.target = '_blank';
      link.rel = 'noopener';
    }
    this.head.append(title, this.msg, this.whoLine, link); // the message has the header's free room, so it takes no height of its own
    if (!this.page) {
      const close = btn('rvClose', '×', 'Close reservations');
      close.onclick = () => this.close();
      this.head.append(close);
    }
    this.stateEl.setAttribute('role', 'status');
    this.stateEl.setAttribute('aria-live', 'polite');
    this.stateEl.hidden = true;
    this.glanceEl.setAttribute('role', 'list');
    this.glanceEl.setAttribute('aria-label', 'Right now');
    this.nav.setAttribute('role', 'group');
    this.nav.setAttribute('aria-label', 'Day');
    this.strip.setAttribute('role', 'group');
    this.strip.setAttribute('aria-label', 'Jump to a day');
    this.msg.setAttribute('role', 'status');
    this.msg.setAttribute('aria-live', 'polite');
    this.scroll.tabIndex = -1;
    const main = el('div', 'rvMain');
    main.append(this.glanceEl, this.nav, this.scroll);
    this.mineEl.setAttribute('aria-label', 'Your bookings');
    this.bodyEl.append(main, this.mineEl);
    this.scrim.append(this.popEl);
    this.scrim.hidden = true;
    this.popEl.setAttribute('role', 'dialog');
    this.popEl.setAttribute('aria-modal', 'true');
    this.bookEl.setAttribute('role', 'dialog');
    this.bookEl.hidden = true;
    this.pick.hidden = true;
    this.pick.setAttribute('aria-hidden', 'true');
    this.pick.append(this.pickTime);
    this.tip.hidden = true;
    this.tip.setAttribute('role', 'tooltip');
    this.nowLine.setAttribute('aria-hidden', 'true');
    root.append(this.head, this.stateEl, this.bodyEl, this.scrim, this.bookEl, this.tip);

    root.addEventListener('keydown', (e) => this.onKey(e));
    // The ring on an hour is for the keyboard: after a press with the pointer the focus is kept (the arrows go on from there), but the
    // ring that a script's focus() would show is left off until a key is used again.
    root.addEventListener('pointerdown', () => {
      root.dataset.pointer = '';
    }, true);
    document.addEventListener('keydown', (e) => {
      if (OWN_KEYS.has(e.code) || e.key === 'Escape') delete root.dataset.pointer;
    }, true);
    this.scroll.addEventListener('pointerover', (e) => this.onHover(e));
    this.scroll.addEventListener('pointerleave', () => {
      this.hoverBlock(null);
      this.outline(null);
      this.under = null;
      if (!this.drag) this.tip.hidden = true;
    });
    this.scroll.addEventListener('focusin', (e) => this.onFocusIn(e));
    this.scroll.addEventListener('focusout', () => {
      this.outline(this.under);
      if (!this.drag) this.tip.hidden = true;
    });
    this.scroll.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.scroll.addEventListener('pointermove', (e) => this.onPointerMove(e));
    this.scroll.addEventListener('pointerup', (e) => this.onPointerUp(e));
    this.scroll.addEventListener('pointercancel', () => this.cancelDrag());
    this.scroll.addEventListener('click', (e) => this.onClick(e));
    this.scroll.addEventListener('scroll', () => this.placeBook());
    this.bookEl.addEventListener('keydown', (e) => this.onWindowKey(e));
    root.addEventListener('click', (e) => this.onOutside(e));
    this.strip.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      this.strip.scrollLeft += e.deltaY;
      e.preventDefault();
    }, { passive: false });
    // The six app rows share the grid's height equally (at least 36 px each; the grid scrolls when it is shorter).
    new ResizeObserver(() => this.fit()).observe(this.scroll);
    // The chips choose their words by the room they have, so a new width chooses again.
    new ResizeObserver(() => this.fitChips()).observe(this.glanceEl);
    // The wheel moves the grid sideways (it only has a sideways scroll).
    this.scroll.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || this.scroll.scrollHeight > this.scroll.clientHeight + 1) return;
      this.scroll.scrollLeft += e.deltaY;
      e.preventDefault();
    }, { passive: false });
  }

  private fit(): void {
    if (this.root.hidden || !this.cells.length) return;
    const header = this.table?.querySelector('thead')?.getBoundingClientRect().height ?? 36;
    const rh = Math.max(MIN_ROW_H, Math.floor((this.scroll.clientHeight - header - 1) / this.apps.length));
    if (this.scroll.style.getPropertyValue('--rh') !== `${rh}px`) {
      this.scroll.style.setProperty('--rh', `${rh}px`);
      const now = this.clock();
      this.placeNowLine(now, hourStart(now));
    }
    this.placeBook();
  }

  private tick(): void {
    // The cancel window holds the board still; hidden under another dialog there is nothing to measure.
    if (this.drag || this.pop?.kind === 'cancel' || this.root.hidden) return;
    this.render();
  }

  private render(): void {
    // The bar or list button that has the focus is drawn again below: the focus goes to its new self, so the keys stay with the panel.
    const active = document.activeElement;
    const fk = active instanceof HTMLElement && this.root.contains(active) ? active.dataset.fk : undefined;
    this.draw();
    if (fk) this.root.querySelector<HTMLElement>(`[data-fk="${fk}"]`)?.focus({ preventScroll: true });
  }

  private draw(): void {
    const now = this.clock();
    this.bookings = this.client.bookings;
    this.whoLine.textContent = whoLineText(this.client.me, this.client.readOnly, zoneText(now));
    this.renderGlance(now);
    this.renderNav(now);
    this.renderStrip(now);
    this.renderGrid(now);
    this.renderMine(now);
    this.syncPop();
  }

  /** The pop that is open meets the list as it is now: the booking window offers what is left, a cancel pop goes when its booking has gone. */
  private syncPop(): void {
    const pop = this.pop;
    if (!pop) {
      if (!this.scrim.hidden || !this.bookEl.hidden) this.renderPop();
      return;
    }
    if (pop.kind === 'book') {
      this.popCheck?.();
      this.placeBook(); // the grid was drawn anew, also while the answer to a booking is awaited
    } else if (!this.bookings.some((b) => b.id === pop.id)) {
      this.pop = null;
      this.renderPop();
    } else this.popCheck?.(); // what stays booked may have changed
  }

  private renderGlance(now: number): void {
    this.chips = [];
    const runs = joinBookings(this.bookings); // "until" is the end of the whole box
    const items = this.apps.map((a) => {
      const g = glance(runs, a.id, now);
      const words = glanceWords(g, now);
      const chip = el('div', `rvChip ${g.state}`);
      chip.setAttribute('role', 'listitem');
      const main = el('span', 'rvChipMain');
      const fit: ChipFit = {
        name: el('span', 'rvChipName'),
        time: el('span', 'rvChipTime'),
        sub: el('span', 'rvChipSub'),
        rungs: g.state === 'busy' ? chipRungs(words.main, g.name) : [{ name: words.main[0], rest: '' }],
        subs: words.sub,
      };
      main.append(fit.name, fit.time);
      chip.append(el('span', 'rvChipApp', a.name), main, fit.sub);
      const full = `${a.name}: ${words.main[0]}${words.sub[0] ? `. ${words.sub[0]}` : ''}`;
      chip.title = full;
      chip.setAttribute('aria-label', full);
      this.chips.push(fit);
      return chip;
    });
    this.glanceEl.replaceChildren(...items);
    this.fitChips();
  }

  /**
   * Each chip says the longest of its wordings that fits (the list is longest first, src/reservations/time.ts glanceWords): a time is never cut.
   * A busy chip drops the name ("Busy until Tue 12 PM") before the name is cut; only when even that is too wide is the name shortened with "...".
   */
  private fitChips(): void {
    const measure = !this.root.hidden; // nothing to measure while the board is not on screen: the longest wording, and the next size change chooses again
    for (const c of this.chips) {
      const show = (r: ChipRung): void => {
        c.name.textContent = r.name;
        c.time.textContent = r.rest;
      };
      if (!measure) {
        show(c.rungs[0]);
        c.sub.textContent = c.subs[0] ?? '';
        continue;
      }
      const keepsName = c.rungs.filter((r) => r.name === c.rungs[0].name);
      const fitting = c.rungs.find((r) => {
        show(r);
        return c.name.scrollWidth <= c.name.clientWidth;
      });
      show(fitting ?? keepsName[keepsName.length - 1]);
      c.sub.textContent = firstFitting(c.subs, (text) => {
        c.sub.textContent = text;
        return c.sub.scrollWidth <= c.sub.clientWidth;
      });
    }
  }

  private lastDay(now: number): number {
    return addDays(startOfDay(now), this.span - 1);
  }

  private renderNav(now: number): void {
    const today = startOfDay(now);
    const prev = btn('rvArrow', '‹', 'Previous day');
    const next = btn('rvArrow', '›', 'Next day');
    prev.dataset.fk = 'prev';
    next.dataset.fk = 'next';
    prev.setAttribute('aria-disabled', String(this.day <= today));
    next.setAttribute('aria-disabled', String(this.day >= this.lastDay(now)));
    prev.onclick = () => this.setDay(addDays(this.day, -1), 'auto');
    next.onclick = () => this.setDay(addDays(this.day, 1), 'auto');
    const todayBtn = btn('rvToday', 'Today');
    todayBtn.dataset.fk = 'today';
    todayBtn.setAttribute('aria-pressed', String(this.day === today));
    todayBtn.onclick = () => this.setDay(today, 'auto');
    const date = el('strong', 'rvDate', longDay(this.day));
    date.setAttribute('aria-live', 'polite');
    const spanGroup = el('div', 'rvSpan');
    spanGroup.setAttribute('role', 'group');
    spanGroup.setAttribute('aria-label', 'Days shown');
    for (const n of [7, 14] as const) {
      const b = btn('rvSpanBtn', `${n} days`);
      b.dataset.fk = `span${n}`;
      b.setAttribute('aria-pressed', String(this.span === n));
      b.onclick = () => {
        this.span = n;
        if (this.day > this.lastDay(this.clock())) this.day = startOfDay(this.clock());
        this.scrollTo = 'auto';
        this.render();
      };
      spanGroup.append(b);
    }
    this.nav.replaceChildren(prev, todayBtn, next, date, this.strip, spanGroup);
  }

  private setDay(day: number, scroll: 'auto' | number): void {
    const now = this.clock();
    if (day < startOfDay(now) || day > this.lastDay(now)) return;
    this.day = day;
    this.scrollTo = scroll;
    this.focusCell = { row: this.focusCell.row, i: 0 };
    this.render();
  }

  private renderStrip(now: number): void {
    const today = startOfDay(now);
    const pills: HTMLButtonElement[] = [];
    const mineDays = new Set(upcomingMine(this.bookings, this.hooks.memberId(), now).flatMap((b) => [startOfDay(b.start), startOfDay(bookingEnd(b) - 1)]));
    for (let n = 0; n < this.span; n++) {
      const d = addDays(today, n);
      const label = new Date(d).getDate();
      const b = btn('rvPill', '', `${longDay(d)}${n === 0 ? ', today' : ''}${mineDays.has(d) ? ', you have a booking' : ''}`);
      b.append(el('span', 'rvPillDay', n === 0 ? 'Today' : shortDay(d)), el('span', 'rvPillNum', String(label)));
      b.append(el('span', mineDays.has(d) ? 'rvPillDot on' : 'rvPillDot')); // every pill has the place, so the dot never sits on a word
      b.dataset.fk = `pill${n}`;
      b.setAttribute('aria-pressed', String(d === this.day));
      b.onclick = () => this.setDay(d, 'auto');
      pills.push(b);
    }
    const prevLeft = this.strip.scrollLeft;
    this.strip.replaceChildren(...pills);
    this.strip.scrollLeft = prevLeft;
    // The day that is shown stays in view when the strip scrolls (14 days do not all fit beside the date).
    const on = pills.find((p) => p.getAttribute('aria-pressed') === 'true');
    if (on) {
      if (on.offsetLeft < this.strip.scrollLeft) this.strip.scrollLeft = on.offsetLeft - 4;
      else if (on.offsetLeft + on.offsetWidth > this.strip.scrollLeft + this.strip.clientWidth) this.strip.scrollLeft = on.offsetLeft + on.offsetWidth - this.strip.clientWidth + 4;
    }
  }

  private renderGrid(now: number): void {
    const slots = daySlots(this.day, 2);
    this.slots = slots;
    const slotNow = hourStart(now);
    const second = addDays(this.day, 1);
    const firstCount = slots.filter((s) => s < second).length;
    const prevLeft = this.scroll.scrollLeft;

    const table = el('table', 'rvGrid');
    table.setAttribute('role', 'grid');
    table.style.setProperty('--cols', String(slots.length));
    table.style.setProperty('--days', String(slots.filter((_, i) => namesDay(slots, i)).length));
    table.setAttribute('aria-label', `Bookings for ${longDay(this.day)} and the next day, apps by hour`);
    const head = el('thead');
    const hours = el('tr', 'rvHours');
    const corner = el('th', 'rvCorner', 'App');
    corner.scope = 'col';
    hours.append(corner);
    slots.forEach((s, i) => {
      const day = namesDay(slots, i);
      const th = el('th', `rvH${s === slotNow ? ' nowCol' : ''}${i === firstCount ? ' dayStart' : ''}${day ? ' dayCol' : ''}${s < slotNow ? ' past' : ''}`, hourLabel(s));
      // The day is written where it starts: the first column and each midnight (the next day's columns follow the line).
      if (day) th.append(el('small', '', dayWord(s, now)));
      th.scope = 'col';
      hours.append(th);
    });
    head.append(hours);

    const body = el('tbody');
    this.cells = [];
    this.hoverBlock(null); // the blocks are drawn anew, none of them lit
    this.outline(null);
    this.under = null;
    const runs = joinBookings(this.bookings);
    this.apps.forEach((a, row) => {
      const tr = el('tr');
      const th = el('th', 'rvApp', a.name);
      th.scope = 'row';
      tr.append(th);
      const rowCells: HTMLTableCellElement[] = [];
      const blocks = new Map(rowBlocks(this.bookings, a.id, slots, this.hooks.memberId(), now).map((b) => [b.from, b]));
      let lits = new Map<string, HTMLElement>(); // of the block that the next booked cells lie under
      let box: { block: HTMLElement; from: number; to: number } | null = null;
      slots.forEach((s, i) => {
        const bk = bookingAt(this.bookings, a.id, s); // the saved booking: what a click or Enter acts on
        const run = bk && (bookingAt(runs, a.id, s) ?? bk); // the box it is drawn in
        const mine = !!bk && this.isMine(bk);
        const past = s < slotNow;
        const state = bk ? (mine ? 'mine' : 'other') : 'free';
        const td = el('td', `rvCell ${state}${past ? ' past' : ''}${i === firstCount ? ' dayStart' : ''}`);
        td.dataset.row = String(row);
        td.dataset.i = String(i);
        td.dataset.state = state;
        td.dataset.past = past ? '1' : '';
        td.tabIndex = -1;
        td.setAttribute('role', 'gridcell');
        const when = fullLabel(s, now);
        if (bk && run) {
          td.classList.add('booked');
          if (i > 0 && bookingAt(runs, a.id, slots[i - 1]) === run) td.classList.add('cont');
          if (i + 1 < slots.length && bookingAt(runs, a.id, slots[i + 1]) === run) td.classList.add('joined');
          const block = blocks.get(i);
          if (block) {
            const made = blockEl(block);
            lits = made.lits;
            box = { block: made.block, from: block.from, to: block.to };
            td.append(made.block);
          }
          if (box) this.boxOf.set(td, box);
          const lit = lits.get(bk.id);
          if (lit) this.litOf.set(td, lit);
          const told = mine ? bk : run; // mine: what a click would cancel; someone else's: the whole box
          const range = `${rangeLabel(told.start, bookingEnd(told), now)}, ${hoursText(told.hours)}`;
          td.dataset.tip = `${mine ? `${bk.name} (you)` : bk.name} · ${a.name} · ${range}`;
          td.setAttribute('aria-label', `${a.name}, ${when}: booked by ${mine ? 'you' : bk.name}, ${range}${mine ? '. Press Enter to cancel this booking' : ''}${past ? ' (past)' : ''}`);
        } else if (past) {
          td.setAttribute('aria-label', `${a.name}, ${when}: past`);
          td.setAttribute('aria-disabled', 'true');
        } else {
          td.dataset.hour = shortRange(s, s + HOUR); // what a click here would book, shown under the pointer
          td.setAttribute('aria-label', `${a.name}, ${when}: free. Press Enter to book`);
        }
        rowCells.push(td);
        tr.append(td);
      });
      this.cells.push(rowCells);
      body.append(tr);
    });
    table.append(head, body);
    this.table = table;

    // The roving focus: one cell takes Tab; the arrows move it. It starts on the running hour of the first app.
    if (this.focusCell.i === 0 && this.day === startOfDay(now)) {
      const at = slots.indexOf(slotNow);
      if (at >= 0) this.focusCell.i = at;
    }
    this.focusCell.i = Math.min(this.focusCell.i, slots.length - 1);
    this.focusCell.row = Math.min(this.focusCell.row, this.apps.length - 1);
    const hadFocus = this.scroll.contains(document.activeElement) && document.activeElement instanceof HTMLTableCellElement;
    this.cells[this.focusCell.row][this.focusCell.i].tabIndex = 0;

    const inner = el('div', 'rvInner');
    inner.append(table, this.nowLine, this.pick);
    this.scroll.replaceChildren(inner);
    this.scroll.scrollLeft = prevLeft;
    this.fit();
    this.placeNowLine(now, slotNow);
    if (this.scrollTo !== null) {
      this.scrollToHour(this.scrollTo === 'auto' ? (this.day === startOfDay(now) ? slotNow : this.day + 8 * HOUR) : this.scrollTo);
      this.scrollTo = null;
    }
    if (hadFocus) this.cells[this.focusCell.row][this.focusCell.i].focus({ preventScroll: true });
  }

  /** The line for "now": over the running hour, as far across it as the minutes say; only on a day that shows it. */
  private placeNowLine(now: number, slotNow: number): void {
    const i = this.slots.indexOf(slotNow);
    const table = this.table;
    if (i < 0 || !table) {
      this.nowLine.hidden = true;
      return;
    }
    const cell = this.cells[0][i];
    const left = cell.offsetLeft + (cell.offsetWidth * (now - slotNow)) / HOUR;
    this.nowLine.hidden = false;
    this.nowLine.style.left = `${left}px`;
    this.nowLine.style.height = `${table.offsetHeight}px`;
  }

  /** Scrolls the grid so the hour is the second visible column, after the app names. */
  private scrollToHour(ms: number): void {
    const i = this.slots.indexOf(hourStart(ms));
    if (i < 0) return;
    this.scroll.scrollLeft = scrollForColumn(this.cells[0], i);
  }

  private renderMine(now: number): void {
    const mine = upcomingMine(this.bookings, this.hooks.memberId(), now);
    const head = el('h3', 'rvMineHead', 'Mine');
    head.append(el('span', 'rvMineCount', String(mine.length)));
    const out: HTMLElement[] = [head];
    if (!mine.length) {
      out.push(el('p', 'rvEmpty', 'Nothing booked yet. Click a free hour to book it, or drag across several.'));
    } else {
      const list = el('ul', 'rvList');
      for (const b of mine) {
        const li = el('li', 'rvItem');
        const jump = btn('rvJump', '', `Show ${this.appName(b.app)} ${rangeLabel(b.start, bookingEnd(b), now)}`);
        jump.append(el('b', '', this.appName(b.app)), el('span', '', rangeLabel(b.start, bookingEnd(b), now)), el('small', '', hoursText(b.hours)));
        jump.dataset.fk = `jump-${b.id}`;
        jump.onclick = () => this.jumpTo(b);
        const cancel = btn('rvCancel', 'Cancel', `Cancel ${this.appName(b.app)} ${rangeLabel(b.start, bookingEnd(b), now)}${b.hours > 1 ? ' (the whole booking)' : ''}`);
        cancel.dataset.fk = `cancel-${b.id}`;
        cancel.onclick = () => void this.cancel(b.id, cancel);
        li.append(jump, cancel);
        list.append(li);
      }
      out.push(list);
    }
    out.push(el('p', 'rvNoNotes', 'A booking is an app, a time and your first name. There is no place for notes.'));
    this.mineEl.replaceChildren(...out);
  }

  private jumpTo(b: Booking): void {
    const now = this.clock();
    const day = startOfDay(Math.max(b.start, hourStart(now)));
    if (day > this.lastDay(now)) this.span = 14;
    this.setDay(day, Math.max(b.start, hourStart(now)));
  }

  private say(text: string, error = false): void {
    this.msg.textContent = text;
    this.msg.className = error ? 'rvMsg error' : 'rvMsg';
  }

  /** Cancels my whole block through the server; `pressed` is the button that was pressed (it waits for the answer). */
  private async cancel(id: string, pressed?: HTMLButtonElement): Promise<void> {
    const b = this.bookings.find((x) => x.id === id);
    if (!b) {
      this.say(refusalText('gone', null, '', this.clock()), true);
      return;
    }
    const fromPop = this.pop?.kind === 'cancel';
    // Taken now: the server's broadcast redraws the list before the answer comes, and the pressed button (the focus) is gone by then.
    const fromList = this.mineEl.contains(document.activeElement);
    const mineKeys = (): string[] => [...this.mineEl.querySelectorAll<HTMLElement>('.rvCancel')].map((e) => e.dataset.fk ?? '');
    const nextKey = fromList ? focusAfterCancel(mineKeys(), `cancel-${id}`) : null;
    const label = pressed?.textContent ?? '';
    if (pressed) {
      pressed.disabled = true;
      pressed.textContent = 'Cancelling...';
    }
    const out = await this.client.cancel(id);
    if (!this.open_) return;
    if (!out.ok) {
      const text = refusalText(out.code, out.conflict, this.appName(b.app), this.clock());
      if (pressed) {
        pressed.disabled = false;
        pressed.textContent = label;
      }
      this.say(text, true);
      if (this.pop?.kind === 'cancel') this.popEl.querySelector('.rvPopNote')?.replaceChildren(text);
      return;
    }
    if (this.pop?.kind === 'cancel') this.pop = null; // an open booking window stays
    const now = this.clock();
    this.say(`Cancelled ${this.appName(b.app)}, ${rangeLabel(b.start, bookingEnd(b), now)}.`);
    this.render();
    // The button that was pressed is gone: the focus goes to the next Cancel in the list, or back to the grid, so the keyboard keeps its place.
    if (fromPop || fromList) {
      const next = nextKey === null ? null : ([...this.mineEl.querySelectorAll<HTMLElement>('.rvCancel')].find((e) => e.dataset.fk === nextKey) ?? null);
      (next ?? this.cells[this.focusCell.row][this.focusCell.i]).focus({ preventScroll: true });
    }
  }

  // ---- Pointer: click a free hour, or drag across several ----------------------------------------------------------------------

  private cellOf(target: EventTarget | null): HTMLTableCellElement | null {
    return target instanceof Element ? target.closest<HTMLTableCellElement>('td.rvCell') : null;
  }

  private rowFree(row: number): boolean[] {
    return this.cells[row].map((c) => c.dataset.state === 'free' && !c.dataset.past);
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.button !== 0 || this.pop?.kind === 'cancel') return; // an open booking window moves to the new hours
    const c = this.cellOf(e.target);
    if (!c || c.dataset.state !== 'free' || c.dataset.past) return;
    if (this.cannotBook()) return;
    const row = Number(c.dataset.row);
    const i = Number(c.dataset.i);
    this.drag = { row, anchor: i, end: i, pointer: e.pointerId, x: e.clientX, free: this.rowFree(row) };
    this.scroll.setPointerCapture(e.pointerId);
    this.setFocus(row, i, false);
    this.paintDrag();
    // Held still near an edge, the grid keeps scrolling.
    this.dragTimer = window.setInterval(() => this.dragScroll(), 40);
    e.preventDefault();
  }

  private overIndex(x: number, row: number): number {
    const cells = this.cells[row];
    for (let i = 0; i < cells.length; i++) if (x < cells[i].getBoundingClientRect().right) return i;
    return cells.length - 1;
  }

  private onPointerMove(e: PointerEvent): void {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointer) return;
    d.x = e.clientX;
    this.dragTo(d);
  }

  private dragTo(d: Drag): void {
    const rect = this.scroll.getBoundingClientRect();
    const firstW = this.table?.querySelector('.rvApp')?.getBoundingClientRect().width ?? 0;
    // The cells under the sticky app names are not under the pointer.
    const x = Math.max(d.x, rect.left + firstW + 1);
    const end = dragEnd(d.free, d.anchor, this.overIndex(x, d.row));
    if (end !== d.end) {
      d.end = end;
      this.paintDrag();
    }
  }

  private dragScroll(): void {
    const d = this.drag;
    if (!d) return;
    const rect = this.scroll.getBoundingClientRect();
    const firstW = this.table?.querySelector('.rvApp')?.getBoundingClientRect().width ?? 0;
    if (d.x > rect.right - 36) this.scroll.scrollLeft += 18;
    else if (d.x < rect.left + firstW + 36) this.scroll.scrollLeft -= 18;
    else return;
    this.dragTo(d);
  }

  private paintDrag(): void {
    const d = this.drag;
    if (!d) return;
    const lo = Math.min(d.anchor, d.end);
    const hi = Math.max(d.anchor, d.end);
    this.cells[d.row].forEach((c, i) => c.classList.toggle('sel', i >= lo && i <= hi));
    const block = blockFromSlots(this.slots[lo], this.slots[hi]);
    const now = this.clock();
    this.showTip(this.cells[d.row][d.end], `${this.appName(this.apps[d.row].id)} · ${rangeLabel(block.start, block.start + block.hours * HOUR, now)} · ${hoursText(block.hours)}`);
  }

  private onPointerUp(e: PointerEvent): void {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointer) return;
    const lo = Math.min(d.anchor, d.end);
    const hi = Math.max(d.anchor, d.end);
    this.cancelDrag();
    const block = blockFromSlots(this.slots[lo], this.slots[hi]);
    this.openBook(this.apps[d.row].id, block.start, block.hours);
  }

  private cancelDrag(): void {
    const d = this.drag;
    this.drag = null;
    window.clearInterval(this.dragTimer);
    if (d) {
      if (this.scroll.hasPointerCapture(d.pointer)) this.scroll.releasePointerCapture(d.pointer);
      for (const c of this.cells[d.row] ?? []) c.classList.remove('sel');
    }
    this.tip.hidden = true;
    if (this.dirty && this.open_) {
      this.dirty = false;
      this.render();
    }
  }

  /** A guest, or a board that is read-only: says why nothing can be booked, and true. */
  private cannotBook(): boolean {
    if (this.client.canBook) return false;
    this.say(refusalText(this.client.me === null ? 'guest' : 'read-only', null, '', this.clock()), true);
    return true;
  }

  private onClick(e: MouseEvent): void {
    const c = this.cellOf(e.target);
    if (!c || c.dataset.state !== 'mine') return; // a free hour was handled by the pointer; someone else's block does nothing
    this.openCancel(Number(c.dataset.row), Number(c.dataset.i));
  }

  // ---- Keyboard ---------------------------------------------------------------------------------------------------------------

  private setFocus(row: number, i: number, focus: boolean): void {
    this.cells[this.focusCell.row]?.[this.focusCell.i]?.setAttribute('tabindex', '-1');
    this.focusCell = { row, i };
    const c = this.cells[row][i];
    c.tabIndex = 0;
    if (focus) c.focus();
  }

  private onFocusIn(e: FocusEvent): void {
    const c = this.cellOf(e.target);
    if (!c) return;
    const row = Number(c.dataset.row);
    const i = Number(c.dataset.i);
    if (row !== this.focusCell.row || i !== this.focusCell.i) this.setFocus(row, i, false);
    if (!('pointer' in this.root.dataset)) this.outline(c); // the keyboard's place; after a click the pointer alone says
    if (c.dataset.tip && !this.drag) this.showTip(c, c.dataset.tip);
    else if (!this.drag) this.tip.hidden = true;
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape' && this.pop) {
      // The small pop closes first; the next Esc closes the board (the page's own Esc order).
      e.preventDefault();
      e.stopPropagation();
      this.closePop();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target !== this.root && OWN_KEYS.has(e.code)) e.stopPropagation(); // the arrows, Enter, Space and Tab belong to the panel, not to walking, chat or jumping
    const c = this.cellOf(e.target);
    if (!c || this.pop?.kind === 'cancel') return;
    const row = Number(c.dataset.row);
    const i = Number(c.dataset.i);
    const last = this.slots.length - 1;
    const go = (r: number, n: number) => {
      e.preventDefault();
      this.setFocus(Math.max(0, Math.min(this.apps.length - 1, r)), Math.max(0, Math.min(last, n)), true);
    };
    switch (e.code) {
      case 'ArrowLeft': return go(row, i - 1);
      case 'ArrowRight': return go(row, i + 1);
      case 'ArrowUp': return go(row - 1, i);
      case 'ArrowDown': return go(row + 1, i);
      case 'Home': return go(row, 0);
      case 'End': return go(row, last);
      case 'Enter':
      case 'NumpadEnter':
      case 'Space':
        e.preventDefault();
        if (c.dataset.state === 'mine') this.openCancel(row, i);
        else if (c.dataset.state === 'free' && !c.dataset.past) {
          if (!this.cannotBook()) this.openBook(this.apps[row].id, this.slots[i], 1);
        } else if (c.dataset.past) this.say(refusalText('past', null, '', this.clock()), true);
        else if (c.dataset.tip) this.say(`${c.dataset.tip}. You can only cancel your own.`);
        return;
    }
  }

  // ---- Tips -----------------------------------------------------------------------------------------------------------------------

  private onHover(e: PointerEvent): void {
    if (this.drag) return;
    const c = this.cellOf(e.target);
    this.under = c;
    this.hoverBlock(c);
    this.outline(c);
    if (c?.dataset.tip) this.showTip(c, c.dataset.tip);
    else this.tip.hidden = true;
  }

  /** Lights what a click here would cancel: my saved booking under the pointer. Someone else's does nothing, and does not light. */
  private hoverBlock(c: HTMLTableCellElement | null): void {
    const lit = (c?.dataset.state === 'mine' && this.litOf.get(c)) || null;
    if (lit === this.hovered) return;
    this.hovered?.classList.remove('on');
    lit?.classList.add('on');
    this.hovered = lit;
  }

  /** Shows where the hours of the box under `c` begin, and which hour `c` is. Anywhere else: nothing, and the box is one piece again. */
  private outline(c: HTMLTableCellElement | null): void {
    const box = c && this.boxOf.get(c);
    if (!box) {
      this.guides.remove();
      return;
    }
    const at = hourOffsets(this.slots, box.from, box.to);
    const i = Number(c.dataset.i) - box.from;
    this.guides.replaceChildren(...at.slice(1, -1).map((o) => guide('rvHourLine', o)), guide('rvHourBox', at[i], at[i + 1]));
    box.block.append(this.guides);
  }

  private showTip(cell: HTMLElement, text: string): void {
    this.tip.textContent = text;
    this.tip.hidden = false;
    const r = cell.getBoundingClientRect();
    const rr = this.root.getBoundingClientRect();
    const w = this.tip.offsetWidth;
    const left = Math.max(8, Math.min(rr.width - w - 8, r.left - rr.left + r.width / 2 - w / 2));
    this.tip.style.left = `${left + this.root.scrollLeft}px`;
    this.tip.style.top = `${r.top - rr.top + this.root.scrollTop - this.tip.offsetHeight - 6}px`;
  }

  // ---- The booking window, and the small pop that confirms a cancel --------------------------------------------------------------

  private openBook(app: string, start: number, hours: number): void {
    this.tip.hidden = true;
    this.pop = { kind: 'book', app, start, hours };
    this.renderPop();
  }

  private openCancel(row: number, i: number): void {
    const b = bookingAt(this.bookings, this.apps[row].id, this.slots[i]);
    if (!b) return;
    this.tip.hidden = true;
    this.pop = { kind: 'cancel', id: b.id };
    this.renderPop();
  }

  /** Closes the booking window or the cancel pop; the focus goes back to the hour. */
  private closePop(): void {
    if (this.pop?.kind === 'book') {
      const at = this.cellAt(this.pop);
      if (at) this.setFocus(at.row, at.i, false);
    }
    this.pop = null;
    this.renderPop();
    this.cells[this.focusCell.row]?.[this.focusCell.i]?.focus({ preventScroll: true });
  }

  private renderPop(): void {
    const pop = this.pop;
    // Only a cancel takes the board out of use: the booking window leaves it in view and live.
    const modal = pop?.kind === 'cancel';
    this.scrim.hidden = !modal;
    this.bodyEl.inert = modal;
    this.head.inert = modal;
    this.bookEl.hidden = pop?.kind !== 'book';
    this.popEl.replaceChildren();
    this.bookEl.replaceChildren();
    this.bookEl.onsubmit = null;
    this.popCheck = null;
    if (pop?.kind === 'book') this.renderBookPop(pop);
    else {
      this.pick.hidden = true;
      if (pop) this.renderCancelPop(pop);
    }
  }

  private renderCancelPop(pop: { kind: 'cancel'; id: string }): void {
    const b = this.bookings.find((x) => x.id === pop.id);
    if (!b) {
      this.pop = null;
      this.renderPop();
      return;
    }
    const now = this.clock();
    this.popEl.setAttribute('aria-label', 'Cancel booking');
    const keep = btn('rvGhost', 'Keep it');
    keep.onclick = () => this.closePop();
    const go = btn('rvDanger', 'Cancel booking');
    go.onclick = () => void this.cancel(b.id, go);
    const rest = el('p', 'rvPopLine');
    const why = el('p', 'rvPopNote'); // also where a refused cancel says why (cancel())
    let said = '';
    const tell = () => {
      rest.textContent = restStaysLine(this.bookings, pop.id, this.clock());
      rest.hidden = !rest.textContent;
      if ((why.textContent ?? '') !== said) return; // it holds a refusal: that stays
      said = wholeLine(b.hours, rest.textContent);
      why.textContent = said;
    };
    tell();
    this.popCheck = tell;
    const row = el('div', 'rvPopActions');
    row.append(keep, go);
    this.popEl.append(
      el('h3', 'rvPopTitle', 'Cancel this booking?'),
      el('p', 'rvPopLine', `${this.appName(b.app)}, ${rangeLabel(b.start, bookingEnd(b), now)} (${hoursText(b.hours)}).`),
      rest,
      why,
      row,
    );
    keep.focus();
  }

  private renderBookPop(pop: BookPop): void {
    const title = el('h3', 'rvPopTitle');
    const day = el('span', 'rvBookDay');
    const close = btn('rvBookClose', '×', 'Close');
    close.onclick = () => this.closePop();
    const head = el('div', 'rvBookHead');
    head.append(title, day, close);
    const time = el('p', 'rvBookTime');
    time.setAttribute('aria-live', 'polite');
    const lengths = choiceGroup('rvLengths', 'How long');
    const quick = QUICK_HOURS.map((h) => {
      const b = btn('rvChoice', `${h} h`, hoursText(h));
      b.onclick = () => choose({ hours: h });
      return b;
    });
    let free = 0;
    const all = btn('rvChoice', '');
    all.onclick = () => choose({ hours: free });
    lengths.append(...quick, all);
    const stop = el('p', 'rvStop');
    stop.setAttribute('aria-live', 'polite');
    const startSel = el('select');
    startSel.onchange = () => choose({ start: Number(startSel.value) }); // the options are the only values
    const untilSel = el('select');
    untilSel.onchange = () => choose({ hours: Number(untilSel.value) });
    const field = (label: string, input: HTMLElement) => {
      const l = el('label', 'rvTime');
      l.append(el('span', '', label), input);
      return l;
    };
    const times = el('div', 'rvTimes');
    times.append(field('Start', startSel), field('Until', untilSel));
    const boxes = choiceGroup('rvBoxes', 'Box');
    const boxButtons = this.apps.map((a) => {
      const b = btn('rvChoice', a.name);
      b.onclick = () => {
        if (b.getAttribute('aria-disabled') !== 'true') choose({ app: a.id });
      };
      return b;
    });
    boxes.append(...boxButtons);
    const err = el('p', 'rvPopErr');
    err.setAttribute('role', 'alert');
    const bookBtn = btn('rvPrimary rvBookBtn', 'Book');
    bookBtn.type = 'submit';
    this.bookEl.append(head, time, lengths, stop, times, boxes, err, bookBtn);

    let sending = false;
    let refused = ''; // what the server said, until another choice is made
    const who = (b: Booking) => (this.isMine(b) ? 'You' : b.name);
    // Only a change is written: the live lines must not be read out again at every redraw.
    const put = (line: HTMLElement, text: string) => {
      if (line.textContent !== text) line.textContent = text;
    };
    const check = () => {
      if (sending) return;
      const t = this.clock();
      const choices = choicesFor(this.client.bookings, this.apps, pop, t, horizonEnd(t));
      const no = this.precheck(pop, t);
      const held = document.activeElement;
      const inside = !!held && this.bookEl.contains(held);
      const end = pop.start + pop.hours * HOUR;
      const endWord = (ms: number) => (startOfDay(ms) === startOfDay(pop.start) ? hourLabel(ms) : fullLabel(ms, t));
      free = choices.free;
      this.bookEl.setAttribute('aria-label', `Book ${this.appName(pop.app)}`);
      title.textContent = this.appName(pop.app);
      day.textContent = dayWord(pop.start, t);
      put(time, `${spanLabel(pop.start, end, t)} · ${hoursText(pop.hours)}`);

      lengths.hidden = !free;
      quick.forEach((b, k) => {
        b.hidden = !choices.lengths.includes(QUICK_HOURS[k]);
        b.setAttribute('aria-pressed', String(QUICK_HOURS[k] === pop.hours));
      });
      if (free) {
        const until = `Until ${endWord(pop.start + free * HOUR)}`;
        all.textContent = until;
        all.setAttribute('aria-label', `${until}, ${hoursText(free)}`);
        all.setAttribute('aria-pressed', String(free === pop.hours));
      }
      put(stop, stopLine(choices.stop, pop.start, this.hooks.memberId(), t));
      stop.hidden = !stop.textContent || !!no; // the refusal below says it

      const starts = choices.starts.map((s) => ({ value: s.at, text: s.by ? `${hourLabel(s.at)} · ${who(s.by)}` : hourLabel(s.at), off: !s.free }));
      if (!choices.starts.some((s) => s.at === pop.start)) starts.unshift({ value: pop.start, text: hourLabel(pop.start), off: true });
      setOptions(startSel, starts, pop.start);
      const ends = Array.from({ length: free }, (_, k) => ({ value: k + 1, text: `${endWord(pop.start + (k + 1) * HOUR)} · ${hoursText(k + 1)}`, off: false }));
      if (pop.hours > free) {
        // the chosen end has been taken: it stays, marked, so nothing changes by itself
        const by = choices.boxes.find((b) => b.id === pop.app)?.by;
        ends.push({ value: pop.hours, text: by ? `${endWord(end)} · ${who(by)}` : endWord(end), off: true });
      }
      setOptions(untilSel, ends, pop.hours);

      boxButtons.forEach((b, k) => {
        const box = choices.boxes[k];
        const by = box.by ? who(box.by) : '';
        b.textContent = by ? `${box.name} · ${by}` : box.name;
        b.title = b.textContent;
        b.setAttribute('aria-label', by ? `${box.name}, taken by ${by}` : box.free ? box.name : `${box.name}, not free`);
        b.setAttribute('aria-pressed', String(box.id === pop.app));
        b.setAttribute('aria-disabled', String(!box.free));
      });

      put(err, no ? refusalText(no.code, no.conflict, this.appName(pop.app), t) : refused);
      bookBtn.textContent = `Book ${spanLabel(pop.start, end, t)}`;
      bookBtn.setAttribute('aria-disabled', String(!!no));
      rove(lengths);
      rove(boxes);
      // A choice that went away under the focus hands it to Book, inside the window.
      if (inside && held.closest('[hidden]')) bookBtn.focus({ preventScroll: true });
      this.placeBook();
    };
    const choose = (change: Partial<Wanted>) => {
      if (sending) return;
      Object.assign(pop, change);
      if (change.start !== undefined) {
        const t = this.clock();
        const room = choicesFor(this.client.bookings, this.apps, pop, t, horizonEnd(t)).free;
        if (room) pop.hours = Math.min(pop.hours, room); // a new start keeps the length only as far as it is free
      }
      refused = '';
      this.reveal(pop);
      check();
    };
    this.popCheck = check;
    this.bookEl.onsubmit = (ev) => {
      ev.preventDefault();
      if (sending) return;
      const r = { app: pop.app, start: pop.start, hours: pop.hours };
      if (this.precheck(r, this.clock())) return check();
      sending = true;
      refused = '';
      bookBtn.setAttribute('aria-disabled', 'true');
      bookBtn.textContent = 'Booking...';
      void this.client.book(r.app, r.start, r.hours).then((out) => {
        sending = false;
        if (!out.ok) {
          refused = refusalText(out.code, out.conflict, this.appName(r.app), this.clock());
          if (this.pop === pop) check(); // the list may already say why (someone else's block)
          return;
        }
        if (!this.open_) return;
        this.say(`Booked ${this.appName(r.app)}, ${rangeLabel(r.start, r.start + r.hours * HOUR, this.clock())}.`);
        if (this.pop !== pop) return; // the window was closed or moved while the server answered
        this.pop = null;
        const at = this.cellAt(r);
        if (at) this.focusCell = at;
        this.render();
        this.cells[this.focusCell.row][this.focusCell.i].focus({ preventScroll: true });
      });
    };
    check();
    bookBtn.focus();
  }

  /** The grid's cell of a wanted start, when it is on the shown days. */
  private cellAt(want: Pick<Wanted, 'app' | 'start'>): { row: number; i: number } | null {
    const row = this.apps.findIndex((a) => a.id === want.app);
    const i = this.slots.indexOf(want.start);
    return row >= 0 && i >= 0 ? { row, i } : null;
  }

  /** How much of the grid the app names and the hour row take. */
  private gridEdges(): { left: number; top: number } {
    return {
      left: this.table?.querySelector('.rvApp')?.getBoundingClientRect().width ?? 0,
      top: this.table?.querySelector('thead')?.getBoundingClientRect().height ?? 0,
    };
  }

  /** After a choice in the window: the hour it now starts on is the grid's place, and comes into view. */
  private reveal(want: Wanted): void {
    const at = this.cellAt(want);
    if (!at) return;
    this.setFocus(at.row, at.i, false);
    const cell = this.cells[at.row][at.i].getBoundingClientRect();
    const view = this.scroll.getBoundingClientRect();
    const edge = this.gridEdges();
    if (cell.left < view.left + edge.left || cell.right > view.right) this.scroll.scrollLeft = scrollForColumn(this.cells[at.row], at.i);
    if (cell.top < view.top + edge.top) this.scroll.scrollTop -= view.top + edge.top - cell.top;
    else if (cell.bottom > view.bottom) this.scroll.scrollTop += cell.bottom - view.bottom;
  }

  /** Puts the dashed box over the chosen hours and the window beside it. Hours off the shown days: no box, the window stays where it was. */
  private placeBook(): void {
    const pop = this.pop;
    if (pop?.kind !== 'book') {
      this.pick.hidden = true;
      return;
    }
    const cells = this.cells[this.apps.findIndex((a) => a.id === pop.app)];
    const end = pop.start + pop.hours * HOUR;
    const column = (ms: number) => Math.min(this.slots.length, Math.max(0, Math.round((ms - this.slots[0]) / HOUR)));
    const from = column(pop.start);
    const to = column(end);
    this.pick.hidden = !cells || to <= from;
    if (this.pick.hidden) return;
    const first = cells[from];
    const last = cells[to - 1];
    Object.assign(this.pick.style, {
      left: `${first.offsetLeft}px`,
      top: `${first.offsetTop}px`,
      width: `${last.offsetLeft + last.offsetWidth - first.offsetLeft}px`,
      height: `${first.offsetHeight}px`,
    });
    // One column has room for the compact hour only, and none for the sliver of a longer choice.
    this.pickTime.textContent = pop.hours === 1 ? shortRange(pop.start, end) : to - from > 1 ? clockSpan(pop.start, end) : '';
    this.pick.classList.toggle('taken', !!findConflict(this.client.bookings, pop.app, pop.start, pop.hours));
    if (this.root.hidden || this.bookEl.hidden) return;

    const root = this.root.getBoundingClientRect();
    const view = this.scroll.getBoundingClientRect();
    const edge = this.gridEdges();
    const box = this.pick.getBoundingClientRect();
    // only what can be seen of the chosen hours has to stay uncovered
    const x = (v: number) => Math.max(view.left + edge.left, Math.min(v, view.right));
    const y = (v: number) => Math.max(view.top + edge.top, Math.min(v, view.bottom));
    const place = windowPlace(
      { left: x(box.left), right: x(box.right), top: y(box.top), bottom: y(box.bottom) },
      { width: this.bookEl.offsetWidth, height: this.bookEl.scrollHeight },
      { left: root.left + 8, top: root.top + 8, right: root.right - 8, bottom: root.bottom - 8 },
    );
    Object.assign(this.bookEl.style, {
      left: `${place.left - root.left - this.root.clientLeft}px`,
      top: `${place.top - root.top - this.root.clientTop}px`,
      maxHeight: `${place.maxHeight}px`,
    });
  }

  /** A click on empty space closes the booking window. */
  private onOutside(e: MouseEvent): void {
    if (this.pop?.kind !== 'book') return;
    const t = e.target;
    // The click that ends a drag comes to the grid (the pointer was captured) or its row, and a scrollbar's to the grid.
    if (!(t instanceof Element) || t === this.scroll || t.matches('tr, tbody') || e.composedPath().includes(this.bookEl)) return;
    if (t.closest('button, a, select, td.rvCell.free:not(.past)')) return;
    this.closePop();
  }

  /** Inside the window: Tab goes round its stops, the arrows move within a group of choices. */
  private onWindowKey(e: KeyboardEvent): void {
    const t = e.target;
    if (e.metaKey || e.ctrlKey || e.altKey || !(t instanceof HTMLElement)) return;
    if (e.key === 'Tab') {
      const stops = [...this.bookEl.querySelectorAll<HTMLElement>('button, select')].filter((s) => s.tabIndex >= 0 && !s.closest('[hidden]'));
      const i = stops.indexOf(t);
      e.preventDefault();
      stops[i < 0 ? 0 : (i + (e.shiftKey ? stops.length - 1 : 1)) % stops.length]?.focus();
      return;
    }
    const group = t.closest('[role="group"]');
    if (!group || !(t instanceof HTMLButtonElement)) return;
    const shown = [...group.querySelectorAll('button')].filter((b) => !b.hidden);
    const i = shown.indexOf(t);
    const to: Partial<Record<string, number>> = { ArrowLeft: i - 1, ArrowUp: i - 1, ArrowRight: i + 1, ArrowDown: i + 1, Home: 0, End: shown.length - 1 };
    const next = to[e.code];
    if (next === undefined) return;
    e.preventDefault();
    const b = shown[(next + shown.length) % shown.length];
    t.tabIndex = -1;
    b.tabIndex = 0;
    b.focus();
  }

  /** Whether a booking could be made now (the same rules as the server, which still decides): null when it can. The page keeps to its own 14 days. */
  private precheck(req: { app: string; start: number; hours: number }, now: number): { code: RefusalCode; conflict?: BookingView } | null {
    const no = checkBook(this.client.bookings, this.apps, req, now);
    if (no) return no.code === 'conflict' ? { code: 'conflict', conflict: no.conflict } : { code: no.code };
    if (req.start + req.hours * HOUR > horizonEnd(now)) return { code: 'horizon' };
    if (!this.client.canBook) return { code: this.client.me === null ? 'guest' : 'read-only' };
    return null;
  }
}

/**
 * The one line under the page's board (role=status), by what matters most: the connection is being brought back, then a notice the sign-in
 * gave ("your sign-in ends soon"), then the guest line. Nothing to say = null. The first "Connecting…" is the board's own (`PageState`).
 */
export function pageLine(facts: { reconnecting: boolean; notice: string | null; guest: boolean }): string | null {
  if (facts.reconnecting) return 'Reconnecting…';
  if (facts.notice) return facts.notice;
  return facts.guest ? 'Join the office once with your name to book' : null;
}
