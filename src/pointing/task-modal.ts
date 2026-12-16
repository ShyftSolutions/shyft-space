// A ticket's details: description and the fields that travel on demand, tag picker, comments, "Move to" and (host) Delete.
// It opens over the board, makes the board behind it inert, and Esc closes it alone. It sends `detail` when it opens and
// shows what the server answers; the move buttons are on only when the shared rule says this person may move the ticket now.
import { LIMITS, REFUSAL_TEXT, columnLabel, type MoveTarget, type Pid, type RefusalCode } from '../../shared/pointing';
import { cleanText } from '../../shared/pointing-csv';
import { type PointingView, type ViewTask, viewMoveRefusal } from '../../shared/pointing-view';
import type { EndedHere, PointingClient } from './client';
import { Confirm, button, el, setText, trapTab } from './dom';
import type { BoardModel } from './model';
import { TagPicker } from './tags';

export interface MoveChoice {
  id: string;
  /** The column's heading, or "New column left" / "New column right" / "Back to the queue". */
  label: string;
  to: MoveTarget;
  /** Off while this person may not move the ticket, and for the column it is already in. */
  disabled: boolean;
  current: boolean;
}

/** The places a ticket can go from the details, and why none is on when the person may not move it now. */
export function moveChoices(view: PointingView, me: Pid | null, task: ViewTask): { choices: MoveChoice[]; refusal: RefusalCode | null } {
  const refusal = viewMoveRefusal(view, me, task.id);
  const off = refusal !== null;
  const choices: MoveChoice[] = view.columns.map((c, i) => ({
    id: c.id,
    label: columnLabel(i),
    to: { column: c.id },
    disabled: off || task.column === c.id,
    current: task.column === c.id,
  }));
  choices.push({ id: 'left', label: 'New column left', to: { gap: 0 }, disabled: off, current: false });
  choices.push({ id: 'right', label: 'New column right', to: { gap: view.columns.length }, disabled: off, current: false });
  if (task.column !== null) choices.push({ id: 'queue', label: 'Back to the queue', to: { queue: true }, disabled: off, current: false });
  return { choices, refusal };
}

/** What the details do on a board change: stay as they are, show the unsent comment after the session ended, or close. */
export type ModalStanding = 'live' | 'ended' | 'close';

/** The words shown over a comment that was typed but never sent because the session ended. */
export const NOT_SENT_TEXT = 'Not sent: the session ended';

/**
 * Whether the open details stay. While the session is live they stay as long as the ticket is on the board (a deleted ticket
 * closes them). When the session has ended (the view is gone) they stay only if the person had typed a comment: the text is
 * kept to read and copy, and goes on staying until Close, even if a new session begins. Anything else closes them.
 */
export function modalStanding(s: { live: boolean; taskThere: boolean; ended: boolean; endedHere: EndedHere | null; typed: string }): ModalStanding {
  if (s.ended) return 'ended';
  if (s.live) return s.taskThere ? 'live' : 'close';
  return s.endedHere !== null && s.typed.trim() !== '' ? 'ended' : 'close';
}

export interface ModalDeps {
  client: PointingClient;
  /** What this person may do on the board (the delete button follows `deleteTask`, the tag delete `deleteTag`). */
  model(): BoardModel;
  /** Opened or closed: the board makes what it shows behind the details inert, and finds focus a place when `taskId`'s button is gone. */
  onOpenChange(open: boolean, taskId: string): void;
}

const META: [string, (t: ViewTask) => string][] = [
  ['Type', (t) => t.issueType],
  ['Status', (t) => t.status],
  ['Priority', (t) => t.priority],
];

export class TaskModal {
  readonly root = el('div', 'pbModal');
  private box = el('div', 'pbModalBox pbDetails');
  private key = el('span', 'pbModalKey');
  private heading = el('h3', 'pbModalTitle');
  private body = el('div', 'pbModalBody');
  private msg = el('p', 'pbModalMsg');
  private meta = el('dl', 'pbMeta');
  private description = el('p', 'pbDescription');
  private tags: TagPicker;
  private moveRow = el('div', 'pbMoveRow');
  private moveHint = el('p', 'pbModalHint');
  private comments = el('ul', 'pbComments');
  private commentInput = el('textarea');
  private sendBtn = el('button', 'pbPrimary', 'Add comment');
  private del: Confirm;
  private task: string | null = null;
  private opener: HTMLElement | null = null;
  private shownComments = '';
  private lastSent = '';
  private moveKey = '';
  private ended = false;
  private endedClose: HTMLButtonElement;
  private commentSection: HTMLElement;
  private parts: HTMLElement[] = [];

  constructor(private deps: ModalDeps) {
    this.root.hidden = true;
    this.box.tabIndex = -1;
    this.box.setAttribute('role', 'dialog');
    this.box.setAttribute('aria-modal', 'true');
    this.box.addEventListener('keydown', (e) => trapTab(this.box, e)); // Tab never leaves the details for the page behind
    const head = el('div', 'pbModalHead');
    const headText = el('div', 'pbModalHeadText'); // the key small over the title
    headText.append(this.key, this.heading);
    head.append(headText, button('✕', () => this.close(), 'pbClose', 'Close the details (Esc)'));
    this.msg.setAttribute('aria-live', 'polite');
    this.tags = new TagPicker({ act: (op) => deps.client.act(op) });
    this.commentInput.maxLength = LIMITS.comment;
    this.commentInput.rows = 2;
    this.commentInput.placeholder = 'Write a comment (Enter sends, Shift+Enter starts a new line)';
    this.commentInput.setAttribute('aria-label', 'Comment');
    this.commentInput.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        this.send();
      }
    };
    this.commentInput.oninput = () => (this.sendBtn.disabled = cleanText(this.commentInput.value, LIMITS.comment).trim() === '');
    this.sendBtn.type = 'button';
    this.sendBtn.disabled = true;
    this.sendBtn.onclick = () => this.send();
    this.del = new Confirm('Delete ticket', 'Delete this ticket and its comments for everyone?', 'Delete ticket', () => {
      if (this.task !== null) deps.client.act({ op: 'deleteTask', task: this.task });
    }, { className: 'pbDelete' });
    const section = (title: string, ...kids: HTMLElement[]) => {
      const s = el('section', 'pbModalSection');
      s.append(el('h4', undefined, title), ...kids);
      return s;
    };
    this.endedClose = button('Close', () => this.close(), 'pbPrimary');
    this.endedClose.hidden = true;
    this.commentSection = section('Comments', this.comments, this.commentInput, this.sendBtn, this.endedClose);
    // Everything but the head, the message and the comment box goes away when the session has ended.
    const tagSection = section('Tag', this.tags.root);
    const moveSection = section('Move to', this.moveRow, this.moveHint);
    this.parts = [this.meta, this.description, tagSection, moveSection, this.del.root];
    // The head and the message stay put; the body scrolls. Delete is last and apart from the rest.
    this.body.append(this.meta, this.description, tagSection, moveSection, this.commentSection, this.del.root);
    this.box.append(head, this.msg, this.body);
    this.root.append(this.box);
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  get taskId(): string | null {
    return this.task;
  }

  /** Opens the details of `taskId`; `opener` gets focus back on close. */
  open(taskId: string, opener: HTMLElement | null) {
    if (this.isOpen) this.hideNow();
    this.task = taskId;
    this.opener = opener;
    this.shownComments = '';
    this.moveKey = '';
    this.lastSent = '';
    this.setEnded(false);
    this.msg.textContent = '';
    this.commentInput.value = '';
    this.sendBtn.disabled = true;
    this.root.hidden = false;
    this.deps.onOpenChange(true, taskId);
    this.deps.client.act({ op: 'detail', task: taskId });
    this.render();
    this.box.focus();
  }

  close() {
    if (!this.isOpen) return;
    const id = this.task ?? '';
    this.hideNow();
    const back = this.opener;
    this.opener = null;
    this.deps.onOpenChange(false, id);
    if (back?.isConnected) back.focus();
  }

  private hideNow() {
    this.del.cancel();
    this.setEnded(false);
    this.root.hidden = true;
    this.task = null;
  }

  /** A refusal for something done here (the board shows it in its own status line too). */
  showRefusal(text: string) {
    if (!this.isOpen || this.ended) return;
    this.msg.textContent = text;
    // A refused comment goes back into the box rather than being lost.
    if (this.lastSent !== '' && this.commentInput.value === '') {
      this.commentInput.value = this.lastSent;
      this.sendBtn.disabled = false;
    }
    this.lastSent = '';
  }

  private send() {
    const text = cleanText(this.commentInput.value, LIMITS.comment).trim();
    if (text === '' || this.task === null) return;
    this.deps.client.act({ op: 'comment', task: this.task, text });
    this.lastSent = text;
    this.commentInput.value = '';
    this.sendBtn.disabled = true;
  }

  render() {
    if (!this.isOpen || this.task === null) return;
    const view = this.deps.client.view;
    const task = view?.tasks.find((t) => t.id === this.task);
    const standing = modalStanding({ live: view !== null, taskThere: task !== undefined, ended: this.ended, endedHere: this.deps.client.endedHere, typed: this.commentInput.value });
    if (standing === 'ended') {
      this.setEnded(true);
      return;
    }
    if (!view || !task) {
      // The ticket is gone (deleted by the host), or the session ended with nothing typed: close.
      this.close();
      return;
    }
    const model = this.deps.model();
    const detail = this.deps.client.detail.get(task.id);
    setText(this.key, task.key);
    setText(this.heading, task.title);
    this.box.setAttribute('aria-label', `Details of ${task.key}`);

    const rows: [string, string][] = META.map(([k, f]): [string, string] => [k, f(task)]);
    if (detail) rows.push(['Estimate', detail.extra.estimate], ['Project', detail.extra.project], ['Assignee', detail.extra.assignee]);
    const shown = rows.filter(([, v]) => v !== '');
    const key = JSON.stringify(shown);
    if (this.meta.dataset.key !== key) {
      this.meta.dataset.key = key;
      this.meta.replaceChildren(...shown.flatMap(([k, v]) => [el('dt', undefined, k), el('dd', undefined, v)]));
    }
    this.meta.hidden = shown.length === 0;
    if (!detail) setText(this.description, 'Loading details…');
    else setText(this.description, detail.description === '' ? 'No description.' : detail.description);
    this.description.classList.toggle('muted', !detail || detail.description === '');

    this.tags.render(view, task, model.controls.has('deleteTag'));

    const { choices, refusal } = moveChoices(view, this.deps.client.me, task);
    const moveKey = JSON.stringify([choices, refusal]);
    if (moveKey !== this.moveKey) {
      this.moveKey = moveKey;
      this.moveRow.replaceChildren(
        ...choices.map((c) => {
          const b = button(c.label, () => this.move(c.to), c.current ? 'on' : '', 'column' in c.to ? `Move to column ${c.label}` : c.label);
          b.disabled = c.disabled;
          if (c.current) b.setAttribute('aria-current', 'true'); // the ticket is in this column
          return b;
        }),
      );
    }
    setText(this.moveHint, refusal !== null ? REFUSAL_TEXT[refusal] : '');
    this.moveHint.hidden = refusal === null;

    this.del.hidden = !model.controls.has('deleteTask');
    this.renderComments(detail?.comments ?? null);
    this.commentInput.disabled = !model.controls.has('addTask');
  }

  /** The session ended while a comment was typed: the text stays to read, nothing more can be done here but Close. */
  private setEnded(on: boolean) {
    if (this.ended === on) return;
    this.ended = on;
    for (const p of this.parts) p.hidden = on;
    this.comments.hidden = on;
    this.sendBtn.hidden = on;
    this.endedClose.hidden = !on;
    this.commentInput.readOnly = on;
    this.commentInput.setAttribute('aria-label', on ? 'Comment (not sent)' : 'Comment');
    if (on) {
      this.msg.textContent = NOT_SENT_TEXT;
      this.commentInput.disabled = false;
      this.endedClose.focus();
    }
  }

  /** Sends the move and closes the details: the board shows "placing…" until the server answers. */
  private move(to: MoveTarget) {
    if (this.task === null) return;
    const id = this.task;
    this.deps.client.act({ op: 'move', task: id, to });
    this.deps.client.markPending(id);
    this.close();
  }

  private renderComments(list: readonly { id: string; name: string; text: string; at: number }[] | null) {
    const key = list === null ? 'loading' : list.map((c) => c.id).join(',');
    if (key === this.shownComments) return;
    this.shownComments = key;
    if (list === null) {
      this.comments.replaceChildren(el('li', 'pbModalHint', 'Loading comments…'));
      return;
    }
    if (list.length === 0) {
      this.comments.replaceChildren(el('li', 'pbModalHint', 'No comments yet.'));
      return;
    }
    this.comments.replaceChildren(
      ...list.map((c) => {
        const li = el('li', 'pbComment');
        const who = el('div', 'pbCommentWho');
        who.append(el('b', undefined, c.name), ` · ${new Date(c.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`);
        li.append(who, el('div', 'pbCommentText', c.text));
        return li;
      }),
    );
    this.comments.scrollTop = this.comments.scrollHeight;
    this.lastSent = ''; // the comment arrived: nothing to put back
  }
}
