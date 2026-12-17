// The people list under the place chip: one tidy row per person (a round face with the status on its corner, the name, one muted line
// when there is something to say, and three icon buttons in the same column on every row). The text and the buttons are decided by pure
// functions (tests/unit/people-list.test.ts); `createPeopleList` keeps the rows between redraws, so a redraw never drops the keyboard
// focus or the scroll place, and a face is drawn once per look.
import type { PlayerStatus, ViewMode } from '../shared/protocol';
import { statusId, statusLabel, timeLeftText } from '../shared/status';
import { icon, type IconName } from './icons';
import { statusBadge } from './status-badge';

/** What the list needs to know about one person. */
export interface PersonInput {
  id: string;
  name: string;
  isMe: boolean;
  mode: ViewMode;
  /** Close enough to talk to (never true for you). */
  near: boolean;
  status: PlayerStatus;
  /** A front-facing character frame to cut the face from. */
  face?: HTMLCanvasElement;
}

export interface PersonRowText {
  name: string;
  /** Show the small "You" mark after the name. */
  you: boolean;
  /** The one muted line under the name; '' when there is nothing to say (the line is then not shown at all). */
  sub: string;
  /** What a screen reader hears for the row: the name, "you", and the status in words. */
  label: string;
}

/** The row's words: the name, and under it the status in words (never colour alone), its note and time left, "In first person", "Nearby". */
export function personRowText(p: PersonInput, now: number): PersonRowText {
  const parts: string[] = [];
  if (statusId(p.status) !== 'available') parts.push(statusLabel(p.status));
  if (p.status.text) parts.push(p.status.text);
  const left = timeLeftText(p.status, now);
  if (left) parts.push(left);
  if (p.mode === '3d') parts.push('In first person');
  if (p.near && !p.isMe) parts.push('Nearby');
  const sub = parts.join(' · ');
  const label = [p.name, p.isMe ? 'you' : '', statusId(p.status) === 'available' ? statusLabel(p.status) : '', ...parts].filter(Boolean).join(', ');
  return { name: p.name, you: p.isMe, sub, label };
}

export type PersonActionKind = 'wave' | 'ring' | 'go' | 'stop';

export interface PersonAction {
  kind: PersonActionKind;
  /** The full name: the button's tip and its name for screen readers. */
  label: string;
  icon: IconName;
}

export interface ActionRules {
  online: boolean;
  /** Whether you can walk to them: not in a match, not to someone in one, not while building (the rule the list always had). */
  canGoTo(id: string): boolean;
  /** Who you are walking to now, if anyone. */
  walkingTo: string | null;
}

/** The buttons of a row, in column order: Wave, Ring, then Go to (or Stop while walking to them). Nobody gets any for yourself or offline. */
export function personActions(p: Pick<PersonInput, 'id' | 'name' | 'isMe'>, rules: ActionRules): PersonAction[] {
  if (p.isMe || !rules.online) return [];
  const out: PersonAction[] = [
    { kind: 'wave', label: `Wave at ${p.name}`, icon: 'wave' },
    { kind: 'ring', label: `Ring ${p.name}: they can come to you`, icon: 'bell' },
  ];
  if (rules.canGoTo(p.id)) {
    out.push(rules.walkingTo === p.id
      ? { kind: 'stop', label: `Stop walking to ${p.name}`, icon: 'stop' }
      : { kind: 'go', label: `Go to ${p.name}`, icon: 'walk' });
  }
  return out;
}

/**
 * A click with the mouse leaves no focus on the button (the keys go back to the game, and a redraw has nothing to give back); a key press
 * (Enter, Space: `detail` 0) keeps it, as the place chip does.
 */
export function releaseAfterMouse(e: { detail: number }, button: { blur(): void }) {
  if (e.detail > 0) button.blur();
}

export interface PeopleListHandlers {
  wave(id: string): void;
  ring(id: string): void;
  goTo(id: string): void;
  stop(): void;
}

export interface PeopleListState extends ActionRules {
  now: number;
}

const FACE = 28;
const faceIds = new WeakMap<HTMLCanvasElement, number>();
let nextFaceId = 1;

/** A number that is the same for the same character frame, so a caller can tell when a look changed. */
export function faceKey(src: HTMLCanvasElement | undefined): number {
  if (!src) return 0;
  let id = faceIds.get(src);
  if (!id) faceIds.set(src, (id = nextFaceId++));
  return id;
}

/** The face cut from a character frame, as the place chip's faces are; a row makes it once per frame (the style sheet rounds it). */
function faceOf(src: HTMLCanvasElement): HTMLCanvasElement {
  const c = Object.assign(document.createElement('canvas'), { width: FACE, height: FACE, className: 'faceImg' });
  const g = c.getContext('2d');
  if (g) {
    g.imageSmoothingEnabled = false;
    const side = Math.round(src.width * 0.7);
    g.drawImage(src, Math.round((src.width - side) / 2), Math.round(src.height * 0.04), side, side, 0, 0, FACE, FACE);
  }
  return c;
}

interface Row {
  el: HTMLElement;
  face: HTMLElement;
  faceSrc: HTMLCanvasElement | undefined;
  badge: HTMLElement | null;
  badgeKey: string;
  name: HTMLElement;
  you: HTMLElement;
  sub: HTMLElement;
  acts: HTMLElement;
  /** The person this row is for, kept current so a button always acts on who is shown. */
  id: string;
}

const setText = (el: HTMLElement, text: string) => {
  if (el.textContent !== text) el.textContent = text;
};

/**
 * Keeps `root` showing the people. `render` only touches what changed: rows keep their elements (so focus and scroll stay), a face is drawn once
 * per character frame, and a button turns from "Go to" into "Stop" in place.
 */
export function createPeopleList(root: HTMLElement, handlers: PeopleListHandlers) {
  const head = Object.assign(document.createElement('div'), { className: 'head' });
  const list = Object.assign(document.createElement('div'), { className: 'plist' });
  list.setAttribute('role', 'list');
  root.append(head, list);
  const rows = new Map<string, Row>();

  const onAct = (row: Row, kind: PersonActionKind) => {
    if (kind === 'wave') handlers.wave(row.id);
    else if (kind === 'ring') handlers.ring(row.id);
    else if (kind === 'go') handlers.goTo(row.id);
    else handlers.stop();
  };

  function makeRow(id: string): Row {
    const el = document.createElement('div');
    el.className = 'person';
    el.setAttribute('role', 'listitem');
    const face = Object.assign(document.createElement('span'), { className: 'face' });
    const text = Object.assign(document.createElement('span'), { className: 'ptext' });
    const line = Object.assign(document.createElement('span'), { className: 'pline' });
    const name = Object.assign(document.createElement('span'), { className: 'pname' });
    const you = Object.assign(document.createElement('span'), { className: 'you', textContent: 'You' });
    const sub = Object.assign(document.createElement('span'), { className: 'psub' });
    line.append(name, you);
    text.append(line, sub);
    const acts = Object.assign(document.createElement('span'), { className: 'acts' });
    el.append(face, text, acts);
    return { el, face, faceSrc: undefined, badge: null, badgeKey: '', name, you, sub, acts, id };
  }

  function update(row: Row, p: PersonInput, st: PeopleListState) {
    row.id = p.id;
    const t = personRowText(p, st.now);
    row.el.classList.toggle('near', p.near && !p.isMe);
    row.el.classList.toggle('me', p.isMe);
    row.el.setAttribute('aria-label', t.label);
    setText(row.name, t.name);
    row.name.title = t.name;
    row.you.hidden = !t.you;
    setText(row.sub, t.sub);
    row.sub.title = t.sub;
    row.sub.hidden = !t.sub;
    // The face, drawn once per character frame; a plain circle with the first letter until the picture is there.
    if (row.faceSrc !== p.face || !row.face.firstChild) {
      row.faceSrc = p.face;
      const pic = p.face ? faceOf(p.face) : Object.assign(document.createElement('span'), { className: 'faceImg blank', textContent: [...p.name][0]?.toUpperCase() ?? '' });
      row.face.querySelector('.faceImg')?.remove();
      row.face.prepend(pic);
    }
    // The status on the corner of the face: its picture in a ring of its colour, with the words as the tip.
    const bk = `${statusId(p.status)}|${p.status.emoji ?? ''}|${p.status.text ?? ''}|${p.status.until === undefined ? '' : Math.ceil((p.status.until - st.now) / 60_000)}`;
    if (bk !== row.badgeKey) {
      row.badgeKey = bk;
      row.badge?.remove();
      row.badge = statusBadge(p.status);
      row.badge.setAttribute('aria-hidden', 'true'); // the row's label says it in words
      row.face.append(row.badge);
    }
    // The buttons: same slots, same order; a slot is reused (keeping its focus) when its kind changes from Go to to Stop.
    const wanted = personActions(p, st);
    const have = [...row.acts.children] as HTMLButtonElement[];
    wanted.forEach((a, i) => {
      let b = have[i];
      if (!b) {
        b = Object.assign(document.createElement('button'), { type: 'button' });
        b.onclick = (e) => {
          onAct(row, b.dataset.act as PersonActionKind); // `act` is only ever set below, from a PersonActionKind
          releaseAfterMouse(e, b);
        };
        row.acts.append(b);
      }
      if (b.dataset.act !== a.kind) {
        b.dataset.act = a.kind;
        b.className = `act ${a.kind}`;
        b.innerHTML = icon(a.icon);
      }
      if (b.title !== a.label) {
        b.title = a.label;
        b.setAttribute('aria-label', a.label);
      }
    });
    for (const extra of have.slice(wanted.length)) extra.remove();
  }

  return {
    render(people: readonly PersonInput[], st: PeopleListState) {
      setText(head, st.online ? 'People' : 'Offline · solo mode');
      const keepFocus = document.activeElement instanceof HTMLElement && root.contains(document.activeElement) ? document.activeElement : null;
      const keepScroll = root.scrollTop;
      const seen = new Set<string>();
      const order: HTMLElement[] = [];
      for (const p of people) {
        let row = rows.get(p.id);
        if (!row) rows.set(p.id, (row = makeRow(p.id)));
        seen.add(p.id);
        update(row, p, st);
        order.push(row.el);
      }
      for (const [id, row] of rows) {
        if (seen.has(id)) continue;
        row.el.remove();
        rows.delete(id);
      }
      // Rows are moved only when their order is not already right: moving a node drops its focus.
      const same = list.children.length === order.length && order.every((el, i) => list.children[i] === el);
      if (!same) {
        list.replaceChildren(...order);
        if (keepFocus?.isConnected && document.activeElement !== keepFocus) keepFocus.focus({ preventScroll: true });
        root.scrollTop = keepScroll;
      }
    },
  };
}
