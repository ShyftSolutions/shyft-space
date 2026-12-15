// The people list: avatar head, name as the server made it unique ("Sam (2)"), a star on whoever holds the host powers,
// "host (away)" / "standing in" while a stand-in hosts, and each person's state. The host also turns people on and off
// and hands host over. `personRows` is the plain data; `People` draws it.
import type { Pid, PointingOp } from '../../shared/pointing';
import type { PointingView } from '../../shared/pointing-view';
import { Confirm, button, el, setText, syncChildren } from './dom';
import type { ControlId } from './model';
import { liveTurnMs, turnText } from './turn-time';

export type PersonStatus = 'active' | 'skipped' | 'away' | 'waiting';

export interface PersonRow {
  pid: Pid;
  name: string;
  /** A player id the office already broadcasts, for the avatar head (never a member id). */
  player?: string;
  guest: boolean;
  /** Holds the host powers now (the star). */
  host: boolean;
  /** "standing in" on the stand-in host, "host (away)" on the original host while someone else hosts. */
  note: 'standing in' | 'host (away)' | null;
  status: PersonStatus;
  /** Holds the turn now. */
  pointing: boolean;
  mine: boolean;
  /** Turn time saved so far in ms (without the turn running now); null before Start, when nothing is shown. */
  turnMs: number | null;
  /** The host may make this person host (not a guest, not away, not the host already). */
  canHost: boolean;
}

/** Join order, as the server sent it. */
export function personRows(view: PointingView, me: Pid | null): PersonRow[] {
  const { head } = view;
  const started = head.startedAt !== undefined;
  const standIn = head.host !== head.hostHome;
  return view.participants.map((p) => ({
    pid: p.pid,
    name: p.name,
    player: p.player,
    guest: p.guest,
    host: p.pid === head.host,
    note: standIn ? (p.pid === head.host ? 'standing in' : p.pid === head.hostHome ? 'host (away)' : null) : null,
    status: p.away ? 'away' : p.skipped ? 'skipped' : !started ? 'waiting' : 'active',
    pointing: started && head.endedAt === undefined && head.turn === p.pid,
    mine: p.pid === me,
    turnMs: started ? (p.turnMs ?? 0) : null,
    canHost: !p.guest && !p.away && p.pid !== head.host,
  }));
}

export interface PeopleDeps {
  /** The picture to draw for a player id (the same character the call panel shows), if the office knows it. */
  avatarOf(player: string): HTMLCanvasElement | undefined;
  act(op: PointingOp): void;
  /** Office (server) time, for the running turn. */
  now(): number;
}

interface RowEl {
  root: HTMLElement;
  head: HTMLCanvasElement;
  name: HTMLElement;
  star: HTMLElement;
  note: HTMLElement;
  status: HTMLElement;
  /** Small muted m:ss after the name; hidden before Start. Aria-hidden: the row's label carries the total (as of the last patch). */
  time: HTMLElement;
  toggle: HTMLButtonElement;
  makeHost: Confirm;
  /** The pid the toggle and confirm currently act on. */
  pid: Pid;
  skipped: boolean;
}

const HEAD = 28;

const STATUS_TEXT: Record<PersonStatus, string> = { active: 'active', skipped: 'skipped', away: 'away', waiting: 'waiting' };

export class People {
  readonly root = el('aside', 'pbPeople');
  private title = el('h3', 'pbPeopleHead', 'People');
  private list = el('ul', 'pbPeopleList');
  private rows = new Map<Pid, RowEl>();
  /** The pid whose text counts up now, and the view it counts in. */
  private holder: Pid | null = null;
  private lastView: PointingView | null = null;

  constructor(private deps: PeopleDeps) {
    this.root.setAttribute('aria-label', 'People');
    this.root.append(this.title, this.list);
  }

  render(view: PointingView, me: Pid | null, controls: ReadonlySet<ControlId>) {
    const data = personRows(view, me);
    this.lastView = view;
    this.holder = null;
    const nodes: HTMLElement[] = [];
    const live = new Set<Pid>();
    for (const p of data) {
      live.add(p.pid);
      const r = this.row(p.pid);
      this.update(r, p, controls);
      if (p.pointing && view.head.turnSince !== undefined) this.holder = p.pid;
      nodes.push(r.root);
    }
    for (const [pid, r] of this.rows) {
      if (live.has(pid)) continue;
      r.makeHost.cancel();
      this.rows.delete(pid);
    }
    syncChildren(this.list, nodes);
    setText(this.title, `People (${data.length})`);
  }

  /** The running clock's text, written only when the string changed. Nothing else on the row is touched. */
  tickClock(now: number) {
    if (this.holder === null || !this.lastView) return;
    const r = this.rows.get(this.holder);
    if (r) setText(r.time, turnText(liveTurnMs(this.lastView, this.holder, now)));
  }

  private row(pid: Pid): RowEl {
    let r = this.rows.get(pid);
    if (r) return r;
    const root = el('li', 'pbPerson');
    const head = el('canvas', 'pbHead28');
    head.width = HEAD;
    head.height = HEAD;
    head.setAttribute('aria-hidden', 'true');
    const text = el('span', 'pbPersonText');
    const name = el('span', 'pbName');
    const star = el('span', 'pbStar', '★');
    star.title = 'Host';
    const note = el('span', 'pbNote');
    const status = el('span', 'pbStatus');
    const time = el('span', 'pbTime');
    time.setAttribute('aria-hidden', 'true');
    text.append(star, name, time, note, status);
    const state: { row: RowEl | null } = { row: null };
    const toggle = button('', () => {
      const cur = state.row!;
      this.deps.act({ op: 'skipPerson', p: cur.pid, skipped: !cur.skipped });
    }, 'pbSmall');
    const makeHost = new Confirm('Make host', '', 'Make host', () => this.deps.act({ op: 'host', to: state.row!.pid }), { className: 'pbSmall' });
    const tools = el('span', 'pbPersonTools');
    tools.append(toggle, makeHost.root);
    root.append(head, text, tools);
    r = { root, head, name, star, note, status, time, toggle, makeHost, pid, skipped: false };
    state.row = r;
    this.rows.set(pid, r);
    return r;
  }

  private update(r: RowEl, p: PersonRow, controls: ReadonlySet<ControlId>) {
    r.pid = p.pid;
    r.skipped = p.status === 'skipped';
    r.root.classList.toggle('away', p.status === 'away');
    r.root.classList.toggle('skipped', p.status === 'skipped');
    r.root.classList.toggle('pointing', p.pointing);
    r.root.classList.toggle('mine', p.mine);
    setText(r.name, p.mine ? `${p.name} (you)` : p.name);
    r.star.hidden = !p.host;
    r.note.hidden = p.note === null;
    setText(r.note, p.note ?? '');
    setText(r.status, p.pointing ? 'pointing' : STATUS_TEXT[p.status]);
    r.status.classList.toggle('strong', p.pointing);
    r.time.hidden = p.turnMs === null;
    if (p.turnMs !== null) setText(r.time, turnText(this.lastView ? liveTurnMs(this.lastView, p.pid, this.deps.now()) : p.turnMs));
    // The label carries the total as of the last patch; the ticking text never rewrites it (and the list is not a live region).
    const spent = p.turnMs === null ? '' : `, turn time ${turnText(p.turnMs)}`;
    r.root.setAttribute('aria-label', `${p.name}${p.host ? ', host' : ''}${p.note ? `, ${p.note}` : ''}, ${p.pointing ? 'pointing' : STATUS_TEXT[p.status]}${spent}`);
    this.drawHead(r.head, p.player);
    r.toggle.hidden = !controls.has('skipPerson');
    setText(r.toggle, r.skipped ? 'Turn on' : 'Turn off');
    r.toggle.setAttribute('aria-label', `${r.skipped ? 'Turn on' : 'Turn off'} ${p.name}`);
    r.makeHost.hidden = !controls.has('makeHost') || !p.canHost;
    r.makeHost.text = `Make ${p.name} the host?`;
  }

  /** The head and shoulders of the person's character, or a grey placeholder when it is not known. */
  private drawHead(c: HTMLCanvasElement, player: string | undefined) {
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, HEAD, HEAD);
    const src = player !== undefined ? this.deps.avatarOf(player) : undefined;
    if (!src || src.width === 0) {
      ctx.fillStyle = 'rgba(163, 169, 194, 0.35)';
      ctx.beginPath();
      ctx.arc(HEAD / 2, HEAD / 2, HEAD / 2 - 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.imageSmoothingEnabled = false;
    const side = Math.round(src.width * 0.7);
    ctx.drawImage(src, Math.round((src.width - side) / 2), 0, side, side, 0, 0, HEAD, HEAD);
  }
}
