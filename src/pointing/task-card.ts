// One ticket card. `cardState` says what the card shows and whether it can be picked up (the shared view rules decide);
// `CardPool` keeps one element per task, so a patch touches only the cards that changed and a card keeps its place in the DOM.
import type { Pid, Tag } from '../../shared/pointing';
import { type PointingView, type ViewTask, viewMoveRefusal, viewStackTop } from '../../shared/pointing-view';
import { icon } from '../icons';
import { el } from './dom';

export interface CardState {
  /** The top of the queue in stack mode: filled, with a "Top" mark. */
  top: boolean;
  /** In the queue in stack mode but not the top: dimmed. */
  dimmed: boolean;
  /** The ticket placed last: a plain dashed outline for everyone. */
  lastPlaced: boolean;
  /** A drop was sent and the server has not answered yet. */
  pending: boolean;
  /** This person may pick the card up now. */
  draggable: boolean;
  tag: Tag | null;
  comments: number;
}

/** `enabled` is false while the board catches up. `pending` comes from `PointingClient.isPending`. */
export function cardState(view: PointingView, me: Pid | null, task: ViewTask, o: { enabled: boolean; pending: boolean; stackTopId?: string | null }): CardState {
  const stackTopId = o.stackTopId !== undefined ? o.stackTopId : viewStackTop(view)?.id ?? null;
  const inQueue = task.column === null;
  return {
    top: view.head.stackMode && inQueue && stackTopId === task.id,
    dimmed: view.head.stackMode && inQueue && stackTopId !== task.id,
    lastPlaced: !inQueue && view.head.lastPlaced === task.id,
    pending: o.pending,
    draggable: o.enabled && !o.pending && viewMoveRefusal(view, me, task.id) === null,
    tag: (task.tag !== undefined && view.tags.find((t) => t.id === task.tag)) || null,
    comments: task.comments,
  };
}

/** Changes whenever what the card draws changes. */
export const signature = (task: ViewTask, s: CardState): string =>
  JSON.stringify([task.key, task.title, s.tag?.name, s.tag?.color, s.comments, s.top, s.dimmed, s.lastPlaced, s.pending, s.draggable]);

export interface CardDeps {
  /** The info button, or Enter on the focused card. */
  onOpen(taskId: string, opener: HTMLElement): void;
  onPointerDown(e: PointerEvent, taskId: string, card: HTMLElement): void;
}

interface Entry {
  root: HTMLElement;
  sig: string;
}

export class CardPool {
  private cards = new Map<string, Entry>();

  constructor(private deps: CardDeps) {}

  /** The card of `task`, made on first use and redrawn only when `signature` changed. */
  element(task: ViewTask, s: CardState): HTMLElement {
    let entry = this.cards.get(task.id);
    if (!entry) {
      entry = { root: this.make(task.id), sig: '' };
      this.cards.set(task.id, entry);
    }
    const sig = signature(task, s);
    if (sig !== entry.sig) {
      entry.sig = sig;
      this.draw(entry.root, task, s);
    }
    return entry.root;
  }

  find(taskId: string): HTMLElement | null {
    return this.cards.get(taskId)?.root ?? null;
  }

  /** Forgets the cards of tasks that are gone. */
  prune(live: ReadonlySet<string>) {
    for (const id of this.cards.keys()) if (!live.has(id)) this.cards.delete(id);
  }

  clear() {
    this.cards.clear();
  }

  private make(taskId: string): HTMLElement {
    const root = el('div', 'pbCard');
    root.tabIndex = 0;
    root.dataset.task = taskId;
    root.setAttribute('role', 'group');
    root.addEventListener('pointerdown', (e) => this.deps.onPointerDown(e, taskId, root));
    root.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target === root) {
        e.preventDefault();
        this.deps.onOpen(taskId, root);
      }
    });
    return root;
  }

  private draw(root: HTMLElement, task: ViewTask, s: CardState) {
    root.classList.toggle('top', s.top);
    root.classList.toggle('dimmed', s.dimmed);
    root.classList.toggle('last', s.lastPlaced);
    root.classList.toggle('pending', s.pending);
    root.classList.toggle('grab', s.draggable);
    root.dataset.draggable = s.draggable ? '1' : '';
    root.setAttribute('aria-label', `${task.key}: ${task.title}${s.tag ? `, ${s.tag.name}` : ''}${s.top ? ', top of the queue' : ''}${s.lastPlaced ? ', placed last' : ''}`);

    const head = el('div', 'pbCardHead');
    head.append(el('b', 'pbKey', task.key));
    if (s.top) head.append(el('span', 'pbTop', 'Top'));
    const info = el('button', 'pbInfo');
    info.innerHTML = icon('info'); // a fixed string of our own, never user text
    info.type = 'button';
    info.setAttribute('aria-label', `Details of ${task.key}`);
    info.title = 'Details';
    info.onclick = () => this.deps.onOpen(task.id, info);
    head.append(info);

    const foot = el('div', 'pbCardFoot');
    if (s.tag) foot.append(el('span', `pbTagChip tagc-${s.tag.color}`, s.tag.name));
    if (s.comments > 0) {
      const c = el('span', 'pbCount', `💬 ${s.comments}`);
      c.title = `${s.comments} comment${s.comments === 1 ? '' : 's'}`;
      c.setAttribute('aria-label', c.title);
      foot.append(c);
    }
    if (s.pending) foot.append(el('span', 'pbPlacing', 'placing…'));
    root.replaceChildren(head, el('div', 'pbCardTitle', task.title), foot);
  }
}
