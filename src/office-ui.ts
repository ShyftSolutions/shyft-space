import { AREAS, DESK_PODS, areaAt, areaById, deskAt, deskById, tileAt, type Area } from '../shared/map';
import type { ClientMsg, OfficeSnapshot, ServerMsg } from '../shared/protocol';
import { deskViewOn, setDeskViewOn } from './desk-presence';
import { hudPanels } from './hudPanels';
import { session } from './session';
import { helperStatus, onHelperStatus } from './studio/helper-ui';
import { OFFLINE_COLOR, statusColor } from './types';
import { statusBadge } from './status-badge';
import { statusIcon, timeLeftText } from '../shared/status';
import { placeChipText, type PlaceChipInput } from './hudText';

/** The few things this module needs from the rest of the client. */
export interface OfficeUiDeps {
  send(msg: ClientMsg): void;
  /** Everyone currently in the office, including you. */
  people(): { memberId: string; name: string }[];
  /** Where you are and which way you face. */
  me(): { memberId: string; x: number; y: number; a: number };
}

type Reason = 'full' | 'restricted' | 'locked' | 'arena';
type NotifyMsg = Extract<ServerMsg, { t: 'notify' }>;

let deps: OfficeUiDeps = { send: () => {}, people: () => [], me: () => ({ memberId: '', x: 0, y: 0, a: 0 }) };
let office: OfficeSnapshot | null = null;
/** Areas and desks the server turned us away from, and until when (performance.now) we assume it would again. */
const turnedAway = new Map<string, number>();
const TURNED_AWAY_MS = 3000;
const lastBlockedAt = new Map<string, number>();
let lastPrivateArea: string | null | undefined;
let adminAllowed: Record<string, string[]> = {};
let cardDesk: string | null = null;
/** What the last sprite reload found, for the admin panel. */
let spritesStatus: {
  count: number;
  rejected?: { file: string; errors: string[] }[];
  warnings?: { file: string; warning: string }[];
} | null = null;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function initOfficeUi(d: OfficeUiDeps) {
  deps = d;
  const btn = $<HTMLButtonElement>('adminBtn');
  hudPanels.registerSide('admin', {
    open: () => {
      $('adminPanel').hidden = false;
      renderAdmin();
    },
    close: () => {
      $('adminPanel').hidden = true;
    },
  });
  hudPanels.registerCentre('deskCard', 'deskCard', () => closeDeskCard());
  initPlaceChip();
  // A click with the mouse leaves no focus on the button (the keys go back to the game); a key press (Enter, Space) keeps it (rule F1).
  btn.onclick = (e) => {
    hudPanels.toggle('admin');
    if (e.detail > 0) btn.blur();
  };
  $<HTMLButtonElement>('deskBtn').onclick = (e) => {
    claimOrWalk();
    if (e.detail > 0) (e.currentTarget as HTMLElement).blur();
  };
}

// ------------------------------------------------------------ the place chip and the people list

/** Whether the people list under the chip is open. It starts closed (ui-redesign Q5). */
let peopleOpen = false;
let chipKey = '';
let chipSaid = '';
let chipFaces: HTMLCanvasElement[] = [];

/** The people list is open (Esc closes it first). */
export const isPeopleOpen = () => peopleOpen;

/** Opens or closes the people list under the chip; the chip says which in aria-expanded. */
export function setPeopleOpen(open: boolean) {
  if (open === peopleOpen) return;
  peopleOpen = open;
  $('people').hidden = !open;
  $('placeChip').setAttribute('aria-expanded', String(open));
}

function initPlaceChip() {
  const chip = $<HTMLButtonElement>('placeChip');
  // Click, Enter or Space opens and closes the list. A click with the mouse leaves no focus on the chip (the keys go back to the game); a key press keeps it.
  chip.onclick = (e) => {
    setPeopleOpen(!peopleOpen);
    if (e.detail > 0) chip.blur();
  };
}

/**
 * Writes where you are and who is here into the chip: the place, "Private" with a lock where the room is private (both views), a few small faces
 * and the count. Touches the page only when what it shows changed; the place is also said once, politely, for screen readers.
 */
export function setPlaceChip(input: PlaceChipInput, faces: HTMLCanvasElement[] = []) {
  const t = placeChipText(input);
  const key = `${t.label}|${faces.length}|${t.showOffice}`;
  const sameFaces = faces.length === chipFaces.length && faces.every((f, i) => f === chipFaces[i]);
  if (key === chipKey && sameFaces) return;
  const chip = $('placeChip');
  if (key !== chipKey) {
    chipKey = key;
    chip.setAttribute('aria-label', t.label);
    chip.querySelector('.chipName')!.textContent = t.name;
    chip.querySelector<HTMLElement>('.chipLock')!.hidden = !t.privateMark;
    chip.querySelector('.chipLockText')!.textContent = [t.privateMark, t.here].filter(Boolean).join(' · ');
    chip.querySelector('.chipCount')!.textContent = t.count;
    // `hidden` (the style sheet's `[hidden] { display: none !important }`): the faces keep their canvases, so leaving the room shows them again.
    chip.querySelector<HTMLElement>('.chipFaces')!.hidden = !t.showOffice;
    chip.querySelector<HTMLElement>('.chipCount')!.hidden = !t.showOffice;
    const said = [t.name, t.privateMark].filter(Boolean).join(', ');
    if (said !== chipSaid) {
      chipSaid = said;
      $('placeLive').textContent = said;
    }
  }
  if (!sameFaces) {
    chipFaces = faces;
    chip.querySelector('.chipFaces')!.replaceChildren(...faces.map((src) => {
      const c = Object.assign(document.createElement('canvas'), { width: 24, height: 24 });
      const g = c.getContext('2d');
      if (g) {
        g.imageSmoothingEnabled = false;
        const side = Math.round(src.width * 0.7);
        g.drawImage(src, Math.round((src.width - side) / 2), Math.round(src.height * 0.04), side, side, 0, 0, c.width, c.height);
      }
      return c;
    }));
  }
}

/** Called once `welcome` arrives, so admin-only controls appear for admins. */
export function onWelcome() {
  $('adminBtn').hidden = !session.isAdmin;
}

// ------------------------------------------------------------------ state

export function setOffice(snapshot: OfficeSnapshot) {
  office = snapshot;
  renderAdmin();
  renderDeskCard();
  for (const cb of officeListeners) cb();
}

/** The last office state the server sent (read-only: pods, desks and areas as they are now), null before the first. */
export const officeSnapshot = (): OfficeSnapshot | null => office;

const officeListeners: (() => void)[] = [];
/** Calls `cb` every time a new office state arrives (a desk locked, a pod mode changed, a room's list changed). */
export function onOfficeChange(cb: () => void) {
  officeListeners.push(cb);
}

/** The server reloaded the sprite sheets; admins also learn which files were rejected. */
export function onSprites(msg: Extract<ServerMsg, { t: 'sprites' }>) {
  if (msg.rejected || spritesStatus) spritesStatus = { count: msg.sprites.length, rejected: msg.rejected, warnings: msg.warnings };
  renderAdmin();
}

export function setAdminState(areaAllowed: Record<string, string[]>, building?: boolean, helper?: boolean, arena?: boolean) {
  adminAllowed = areaAllowed;
  if (arena !== undefined) arenaEnabled = arena;
  if (building !== undefined) buildingEnabled = building;
  if (helper !== undefined) helperEnabled = helper;
  renderAdmin();
}

/** An admin turned building on or off. */
export function setBuilding(enabled: boolean) {
  buildingEnabled = enabled;
  renderAdmin();
}

function occupants(areaId: string): number | undefined {
  return office?.areas.find((a) => a.id === areaId)?.occupants;
}

/** How many are in a private area now, when the office snapshot says. */
export function areaOccupants(area: Area): number | undefined {
  return occupants(area.id);
}

/** "<name> · <n> here", the label shown for the private area you are in. */
export function areaLabel(area: Area): string {
  const n = occupants(area.id);
  return n === undefined ? area.name : `${area.name} · ${n} here`;
}

/**
 * Whether walking from one position to another would be refused, judging from what we know. Full
 * areas are predicted from occupancy. Restricted areas and locked desks are only known after the
 * server has turned us away once.
 */
export function predictEntry(fx: number, fy: number, tx: number, ty: number): Reason | null {
  const now = performance.now();
  const to = areaAt(tx, ty);
  if (to && to.id !== areaAt(fx, fy)?.id) {
    if ((turnedAway.get(to.id) ?? 0) > now) return 'restricted';
    const a = office?.areas.find((x) => x.id === to.id);
    if (a?.capacity !== undefined && a.occupants >= a.capacity) return 'full';
  }
  const desk = deskAt(tx, ty);
  if (desk && desk.id !== deskAt(fx, fy)?.id && (turnedAway.get(desk.id) ?? 0) > now) return 'locked';
  return null;
}

// -------------------------------------------------------- per-frame updates

/** Call a few times a second with the private area the player is in, if any. */
export function updateArea(area: Area | null) {
  if (lastPrivateArea !== undefined && area?.id !== lastPrivateArea && area) {
    notice(`You have entered ${area.name}`, { key: 'entered', ttlMs: 3000 });
  }
  lastPrivateArea = area?.id ?? null;
}

// -------------------------------------------------------------- server events

/** The server refused a move, so tell the player why and what they can do about it. */
export function blocked(reason: Reason, areaId?: string, deskId?: string) {
  const area = areaId ? areaById(areaId) : undefined;
  const turnedKey = deskId ?? area?.id;
  if (turnedKey && reason !== 'full') turnedAway.set(turnedKey, performance.now() + TURNED_AWAY_MS);
  // Holding a key against a closed door must not rebuild the notice every frame.
  const key = `${reason}:${deskId ?? areaId}`;
  if (performance.now() - (lastBlockedAt.get(key) ?? -Infinity) < 1500) return;
  lastBlockedAt.set(key, performance.now());

  const name = area?.name ?? 'That room';
  if (reason === 'arena') {
    notice('Not during a match', { key, ttlMs: 2000 });
  } else if (reason === 'full') {
    notice(`${name} is full`, { key, ttlMs: 2500 });
  } else if (reason === 'restricted' && area) {
    notice(`${name} is for invited people only.`, {
      key,
      ttlMs: 8000,
      buttons: [{ label: 'Knock', onClick: () => deps.send({ t: 'knock', areaId: area.id }) }],
    });
  } else if (deskId) {
    const owner = office?.desks.find((d) => d.id === deskId)?.owner?.name;
    notice(owner ? `${owner}'s desk is locked` : 'That desk is locked', { key, ttlMs: 3000 });
  } else {
    notice(`${name} is closed`, { key, ttlMs: 2500 });
  }
}

export function onNotify(msg: NotifyMsg) {
  if (msg.kind === 'error' && msg.text) {
    notice(msg.text, { ttlMs: 4000 });
  } else if (msg.kind === 'knock' && msg.areaId && msg.memberId) {
    const { areaId, memberId } = msg;
    const answer = (allow: boolean) => deps.send({ t: 'admit', areaId, memberId, allow });
    notice(`${msg.text ?? 'Someone'} is knocking at ${areaById(areaId)?.name ?? 'the room'}`, {
      key: `knock:${memberId}`,
      ttlMs: 60_000,
      buttons: [
        { label: 'Let in', onClick: () => answer(true) },
        { label: 'Decline', onClick: () => answer(false) },
      ],
    });
  } else if (msg.kind === 'knockResult' && msg.areaId) {
    if (msg.ok) turnedAway.delete(msg.areaId);
    notice(msg.ok ? 'You were let in. Walk right in.' : 'Your knock was declined.', { ttlMs: 4000 });
  } else if (msg.kind === 'deskInvite' && msg.deskId) {
    const { deskId } = msg;
    turnedAway.delete(deskId);
    notice(`${msg.text ?? 'Someone'} invited you to their desk`, {
      key: `invite:${deskId}`,
      ttlMs: 30_000,
      buttons: [{ label: 'Go there', onClick: () => deps.send({ t: 'walkToDesk', deskId }) }],
    });
  } else if (msg.kind === 'deskReset') {
    notice('The office was redesigned and desks were reset. Click a free desk to claim a new one.', {
      key: 'deskReset',
      ttlMs: 12_000,
      buttons: [{ label: 'Got it', onClick: () => {} }],
    });
  } else if (msg.kind === 'deskRemoved') {
    notice(msg.text ?? 'Your desk was removed in the latest office update.', {
      key: 'deskRemoved',
      ttlMs: 12_000,
      buttons: [{ label: 'Got it', onClick: () => {} }],
    });
  }
}

// ---------------------------------------------------------------- notices

interface NoticeOpts {
  /** A notice with the same key replaces the old one instead of piling up. */
  key?: string;
  ttlMs?: number;
  buttons?: { label: string; onClick: () => void }[];
  /** Shown before the text, e.g. a status badge. */
  lead?: HTMLElement;
}

/** Whether a notice with this key is on screen right now. */
export function noticeShown(key: string): boolean {
  return $('notices').querySelector(`[data-key="${CSS.escape(key)}"]`) !== null;
}

/** A notice that other notices must not push out: the lost-connection line, a knock and a ring (`ringing:` is your own call to someone, not a ring). */
function keepNotice(el: Element): boolean {
  // Every child of #notices is made in notice() as an HTMLElement.
  const key = (el as HTMLElement).dataset.key ?? '';
  return key === 'conn' || key.startsWith('knock:') || key.startsWith('ring:');
}

export function notice(text: string, opts: NoticeOpts = {}) {
  const box = $('notices');
  if (opts.key) box.querySelectorAll(`[data-key="${CSS.escape(opts.key)}"]`).forEach((el) => el.remove());
  const el = document.createElement('div');
  el.className = 'notice';
  if (opts.key) el.dataset.key = opts.key;
  const span = Object.assign(document.createElement('span'), { textContent: text });
  if (opts.lead) span.prepend(opts.lead);
  el.append(span);
  for (const b of opts.buttons ?? []) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = b.label;
    btn.onclick = () => {
      b.onClick();
      el.remove();
    };
    el.append(btn);
  }
  box.append(el);
  // Above four, the oldest goes, except the one just added and those that must stay in sight: "Connection lost", a knock and a ring
  // (their buttons are the only way to answer). When all of those are protected, nothing is dropped.
  while (box.childElementCount > 4) {
    const oldest = Array.from(box.children).find((c) => c !== el && !keepNotice(c));
    if (!oldest) break;
    oldest.remove();
  }
  window.setTimeout(() => el.remove(), opts.ttlMs ?? 4000);
}

/** Remove the notices with this key (a lasting notice whose reason is gone). */
export function dropNotice(key: string) {
  $('notices').querySelectorAll(`[data-key="${CSS.escape(key)}"]`).forEach((el) => el.remove());
}

/** After a reconnect: the server forgot the rings of the old connection, so their buttons would do nothing. */
export function dropRings() {
  for (const el of Array.from($('notices').children)) if ((el as HTMLElement).dataset.key?.startsWith('ring:')) el.remove();
}

/** A person left the office: their ring, wave or knock notice (its buttons would do nothing now) goes, and one line says they left. */
export function senderLeft(playerId: string, memberId: string | undefined, name: string) {
  const box = $('notices');
  const keys = [`ring:${playerId}`, `wave:${playerId}`];
  if (memberId) keys.push(`knock:${memberId}`);
  let removed = false;
  for (const key of keys) {
    box.querySelectorAll(`[data-key="${CSS.escape(key)}"]`).forEach((el) => {
      el.remove();
      removed = true;
    });
  }
  if (removed) notice(`${name} left`, { key: `left:${playerId}`, ttlMs: 4000 });
}

// ------------------------------------------------------------------ desks

/** A desk's label and highlight, as the top-down renderer draws it. */
export interface DeskTag {
  tiles: { x: number; y: number }[];
  /** Centre of the desk surface, in tiles. */
  anchor: { x: number; y: number };
  text: string;
  /** The owner's status colour, or grey when they are away. */
  dot: string;
  /** Hovered, or you are standing close. */
  show: boolean;
  mine: boolean;
}

/** The desk surface tile, where labels float. */
function surface(deskId: string): { x: number; y: number } {
  const d = deskById(deskId)!;
  const t = d.tiles.find((p) => tileAt(p.x, p.y) === 'd') ?? d.seat;
  return { x: t.x + 0.5, y: t.y + 0.5 };
}

export function myDeskId(): string | undefined {
  const me = deps.me().memberId;
  return office?.desks.find((d) => d.owner?.memberId === me)?.id;
}

/** Labels for claimed desks in the top-down view. */
export function deskTags(hover: string | null): DeskTag[] {
  const me = deps.me();
  return (office?.desks ?? []).flatMap((s) => {
    const desk = deskById(s.id);
    if (!desk || !s.owner) return [];
    const near = Math.hypot(me.x - (desk.seat.x + 0.5), me.y - (desk.seat.y + 0.5)) <= 2;
    const status = s.owner.online ? s.owner.status ?? { kind: 'available' as const } : null;
    return [{
      tiles: desk.tiles,
      anchor: surface(s.id),
      text: `${s.locked ? '🔒 ' : ''}${status ? statusIcon(status) : ''}${status && statusIcon(status) ? ' ' : ''}${s.owner.name}${s.owner.online ? '' : ' (offline)'}${status?.text ? ` · ${status.text}` : ''}`,
      dot: status ? statusColor(status) : OFFLINE_COLOR,
      // Your own name is already over your head, so your own desk only labels itself on hover.
      show: hover === s.id || (near && s.owner.memberId !== me.memberId),
      mine: s.owner.memberId === me.memberId,
    }];
  });
}

/** Floating labels for claimed desks in first-person view. */
export function deskMarkers(): { x: number; y: number; text: string; dot: string }[] {
  return (office?.desks ?? []).flatMap((s) => {
    if (!s.owner || !deskById(s.id)) return []; // a desk the new layout has not reached this browser yet
    const status = s.owner.online ? s.owner.status ?? { kind: 'available' as const } : null;
    const note = status?.text ? ` · ${status.text}` : '';
    return [{ ...surface(s.id), text: `${s.locked ? '🔒 ' : ''}${s.owner.name}${note}`, dot: status ? statusColor(status) : OFFLINE_COLOR }];
  });
}

/** The desk the player faces within 1.5 tiles, for the first-person view. */
export function facedDesk(): string | null {
  const me = deps.me();
  for (const reach of [0.5, 1.0, 1.5]) {
    const x = me.x + Math.cos(me.a) * reach, y = me.y + Math.sin(me.a) * reach;
    if (tileAt(Math.floor(x), Math.floor(y)) === 'd') return deskAt(x, y)?.id ?? null;
  }
  return null;
}

/** The name of whoever holds a desk, if anyone does. */
export const deskOwnerName = (deskId: string): string | undefined => office?.desks.find((d) => d.id === deskId)?.owner?.name;

/** Desk id to the member id of its owner, for every claimed desk (what desk presence needs to tell your own desk). */
export function deskOwners(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of office?.desks ?? []) if (d.owner) out[d.id] = d.owner.memberId;
  return out;
}

/** What to call a desk space you are in: "Your desk", "<owner>'s desk" or "Free desk". */
export function deskTitle(deskId: string): string {
  const owner = office?.desks.find((d) => d.id === deskId)?.owner;
  if (!owner) return 'Free desk';
  return owner.memberId === deps.me().memberId ? 'Your desk' : `${owner.name}'s desk`;
}

// What the cue shows now. It is called every frame, so it writes to the page only when the text or the handler changed.
let cueShown: string | null = null;
let cueCustomize: (() => void) | null = null;

/** Shows or hides the small "Your desk" cue. Pass the same `customize` function each time: a new one counts as a change. */
export function showDeskCue(text: string | null, customize: (() => void) | null = null) {
  const shown = text || null;
  if (shown === cueShown && (!shown || customize === cueCustomize)) return;
  const el = $('deskCue');
  if (shown !== cueShown) el.hidden = !shown;
  cueShown = shown;
  if (!shown) return;
  let label = el.querySelector('.cueText') as HTMLElement | null;
  let button = el.querySelector('.cueBtn') as HTMLButtonElement | null;
  if (!label || !button) {
    label = Object.assign(document.createElement('span'), { className: 'cueText' });
    button = Object.assign(document.createElement('button'), { type: 'button', className: 'cueBtn', textContent: 'Customize desk' });
    el.replaceChildren(label, button);
  }
  if (label.textContent !== shown) label.textContent = shown;
  button.hidden = !customize;
  button.onclick = customize;
  cueCustomize = customize;
}

/** What the "press F" hint says now ("" while it is hidden); the page is written only when this changes. */
let hintShown = '';

/** Shows or hides the "press F" hint. */
export function showDeskHint(deskId: string | null) {
  let text = '';
  if (deskId) {
    const owner = office?.desks.find((d) => d.id === deskId)?.owner;
    text = owner ? `Press F: ${owner.name}'s desk` : 'Press F: free desk';
  }
  if (text === hintShown) return;
  hintShown = text;
  const el = $('deskHint');
  el.hidden = !text;
  if (text) el.textContent = text;
}

/** The "Desk" button and G key: go to your desk, or claim one if you have none. */
function claimOrWalk() {
  if (myDeskId()) deps.send({ t: 'walkToDesk' });
  else deps.send({ t: 'desk', op: 'claim' }); // the server answers "No desks are free." when there is none
}

export function walkToMyDesk() {
  if (myDeskId()) deps.send({ t: 'walkToDesk' });
  else notice('You have no desk yet. Click an empty desk to claim it.', { key: 'nodesk', ttlMs: 3500 });
}

export function openDeskCard(deskId: string) {
  cardDesk = deskId;
  renderDeskCard();
}

export function closeDeskCard() {
  cardDesk = null;
  renderDeskCard();
}

/**
 * The office was compiled again (a layout revision, or a desk look arrived with a claim). Keep the card on
 * the same desk and draw it again; it closes only when that desk no longer exists.
 */
export function refreshDeskCard() {
  if (cardDesk && !deskById(cardDesk)) cardDesk = null;
  renderDeskCard();
}

export const deskCardOpen = () => cardDesk !== null;
// A running time limit counts down on an open desk card.
window.setInterval(() => {
  const st = cardDesk ? office?.desks.find((d) => d.id === cardDesk)?.owner?.status : undefined;
  if (st?.until !== undefined) renderDeskCard();
}, 60_000);

function renderDeskCard() {
  const card = $('deskCard');
  const desk = cardDesk ? deskById(cardDesk) : undefined;
  hudPanels.setCentre('deskCard', !!desk);
  if (!desk) return;
  const state = office?.desks.find((d) => d.id === desk.id);
  const me = deps.me();
  const mine = state?.owner?.memberId === me.memberId;
  const pod = DESK_PODS.find((p) => p.id === desk.podId);
  card.replaceChildren();

  const head = document.createElement('div');
  head.className = 'head';
  head.textContent = `Desk · ${pod?.name ?? ''}`;
  const close = Object.assign(document.createElement('button'), { type: 'button', textContent: '×', title: 'Close' });
  close.onclick = closeDeskCard;
  head.append(close);
  card.append(head);

  const line = document.createElement('div');
  if (!state?.owner) {
    line.textContent = 'This desk is free.';
  } else {
    const dot = state.owner.status ? statusBadge(state.owner.status) : Object.assign(document.createElement('i'), { className: 'dot' });
    line.append(dot, document.createTextNode(`${state.owner.name}${mine ? ' (you)' : ''}${state.owner.online ? '' : ' · offline'}`));
    const ownerNote = state.owner.online && state.owner.status ? [state.owner.status.text, timeLeftText(state.owner.status, Date.now())].filter(Boolean).join(' · ') : '';
    if (ownerNote) line.append(Object.assign(document.createElement('div'), { className: 'sys', textContent: ownerNote }));
    if (state.locked) line.append(Object.assign(document.createElement('div'), { className: 'sys', textContent: '🔒 Locked: only invited people can join.' }));
  }
  card.append(line);

  const actions = document.createElement('div');
  actions.className = 'actions';
  const act = (label: string, onClick: () => void) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: label });
    b.onclick = onClick;
    actions.append(b);
    return b;
  };
  if (!state?.owner) {
    act('Claim desk', () => deps.send({ t: 'desk', op: 'claim', deskId: desk.id }));
  } else if (mine) {
    act('Unclaim desk', () => {
      deps.send({ t: 'desk', op: 'unclaim' });
      closeDeskCard();
    });
    act(state.locked ? 'Unlock' : 'Lock', () => deps.send({ t: 'desk', op: state.locked ? 'unlock' : 'lock' }));
    act('Walk to my desk', () => deps.send({ t: 'walkToDesk' }));
  }
  card.append(actions);

  if (mine) {
    const auto = document.createElement('label');
    auto.className = 'autoview';
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: deskViewOn() });
    box.onchange = () => setDeskViewOn(box.checked);
    auto.append(box, document.createTextNode(' Show my video view when I’m at a desk or in a meeting room'));
    card.append(auto);
  }

  if (mine) {
    const invite = document.createElement('div');
    invite.className = 'group';
    invite.append(Object.assign(document.createElement('b'), { textContent: 'Invite to desk' }));
    const others = deps.people().filter((p) => p.memberId !== me.memberId && !p.memberId.startsWith('eph-'));
    if (!others.length) invite.append(Object.assign(document.createElement('div'), { className: 'sys', textContent: 'No one else is here.' }));
    for (const p of others) {
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: p.name });
      b.onclick = () => {
        deps.send({ t: 'deskInvite', memberId: p.memberId });
        notice(`Invited ${p.name}`, { ttlMs: 2000 });
      };
      invite.append(b);
    }
    card.append(invite);
  }
}

// ------------------------------------------------------------ admin panel

/** Whether members may edit the office layout (the admin panel shows and sets it). */
let buildingEnabled = true;
/** Whether an admin has switched the item helper on (the admin panel shows and sets it). */
let helperEnabled = false;
/** Whether Office Arena can be started (the admin panel shows and sets it). */
let arenaEnabled = true;

onHelperStatus(() => renderAdmin());

function renderAdmin() {
  const panel = $('adminPanel');
  if (panel.hidden) return;
  panel.replaceChildren(Object.assign(document.createElement('div'), { className: 'head', textContent: 'Admin' }));

  const pods = document.createElement('div');
  pods.className = 'group';
  pods.append(Object.assign(document.createElement('b'), { textContent: 'Desk pods' }));
  for (const p of office?.pods ?? []) {
    const label = document.createElement('label');
    const select = document.createElement('select');
    for (const mode of ['ambient', 'cubicle'] as const) {
      select.append(Object.assign(document.createElement('option'), { value: mode, textContent: mode, selected: p.mode === mode }));
    }
    select.onchange = () => deps.send({ t: 'admin', op: 'podMode', podId: p.id, mode: select.value as 'ambient' | 'cubicle' });
    label.append(document.createTextNode(`${DESK_PODS.find((x) => x.id === p.id)?.name ?? p.id} `), select);
    pods.append(label);
  }
  panel.append(pods);

  const building = document.createElement('div');
  building.className = 'group';
  const switchLabel = document.createElement('label');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = buildingEnabled;
  box.onchange = () => deps.send({ t: 'admin', op: 'building', enabled: box.checked });
  switchLabel.append(document.createTextNode('Members can edit the office '), box);
  building.append(Object.assign(document.createElement('b'), { textContent: 'Building' }), switchLabel);
  panel.append(building);

  const arenaGroup = document.createElement('div');
  arenaGroup.className = 'group';
  const arenaLabel = document.createElement('label');
  const arenaBox = document.createElement('input');
  arenaBox.type = 'checkbox';
  arenaBox.checked = arenaEnabled;
  arenaBox.onchange = () => deps.send({ t: 'admin', op: 'arena', enabled: arenaBox.checked });
  arenaLabel.append(document.createTextNode('Office Arena can be played '), arenaBox);
  arenaGroup.append(Object.assign(document.createElement('b'), { textContent: 'Arena' }), arenaLabel);
  panel.append(arenaGroup);

  // The item helper: off until an admin switches it on, and only possible when the server has a service set up.
  const helper = document.createElement('div');
  helper.className = 'group';
  const helperLabel = document.createElement('label');
  const helperBox = document.createElement('input');
  helperBox.type = 'checkbox';
  const unavailable = helperStatus() === 'unavailable' && !helperEnabled;
  helperBox.checked = helperEnabled;
  helperBox.disabled = unavailable;
  helperBox.onchange = () => deps.send({ t: 'admin', op: 'helper', enabled: helperBox.checked });
  helperLabel.append(document.createTextNode('Builders can ask the AI helper for a first draft '), helperBox);
  helper.append(Object.assign(document.createElement('b'), { textContent: 'Item helper' }), helperLabel);
  if (unavailable) helper.append(Object.assign(document.createElement('div'), { className: 'bnote', textContent: 'The item helper is switched off on this server.' }));
  else if (helperEnabled) helper.append(Object.assign(document.createElement('div'), { className: 'bnote', textContent: 'What builders type or upload for the helper is sent to the AI service set up on this server.' }));
  panel.append(helper);

  const sprites = document.createElement('div');
  sprites.className = 'group';
  sprites.append(Object.assign(document.createElement('b'), { textContent: 'Custom characters' }));
  const reload = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Reload sprites' });
  reload.onclick = () => deps.send({ t: 'admin', op: 'reloadSprites' });
  sprites.append(reload);
  if (spritesStatus) {
    sprites.append(Object.assign(document.createElement('div'), {
      className: 'sys',
      textContent: `${spritesStatus.count} sheet${spritesStatus.count === 1 ? '' : 's'} loaded`,
    }));
    for (const r of spritesStatus.rejected ?? []) {
      sprites.append(Object.assign(document.createElement('div'), { className: 'sys', textContent: `Skipped ${r.file}: ${r.errors.join(', ')}` }));
    }
    for (const w of spritesStatus.warnings ?? []) {
      sprites.append(Object.assign(document.createElement('div'), { className: 'sys', textContent: `Check ${w.file}: ${w.warning}` }));
    }
  }
  panel.append(sprites);

  const restricted = (office?.areas ?? []).filter((a) => a.restricted);
  if (!restricted.length) {
    panel.append(Object.assign(document.createElement('div'), {
      className: 'sys',
      textContent: 'No room is set to “Knock to enter” yet. A builder can tick it on a room.',
    }));
    return;
  }
  const people = deps.people().filter((p) => /^[0-9a-f-]{36}$/i.test(p.memberId));
  for (const a of restricted) {
    const area = AREAS.find((x) => x.id === a.id);
    const allowed = new Set(adminAllowed[a.id] ?? []);
    const group = document.createElement('div');
    group.className = 'group';
    group.append(Object.assign(document.createElement('b'), { textContent: `${area?.name ?? a.id} · who can walk in` }));
    for (const p of people) {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = allowed.has(p.memberId);
      box.onchange = () => {
        if (box.checked) allowed.add(p.memberId);
        else allowed.delete(p.memberId);
        deps.send({ t: 'admin', op: 'areaAllowed', areaId: a.id, memberIds: [...allowed] });
      };
      label.append(box, document.createTextNode(` ${p.name}`));
      group.append(label);
    }
    panel.append(group);
  }
}
