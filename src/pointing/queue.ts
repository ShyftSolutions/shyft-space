// The queue: a panel floating over the board's right side with the tickets waiting for a column, the stack-mode switch,
// "Skip top ticket", the add-ticket form and, for the host of an empty session, "Load sample tickets".
import { LIMITS, type PointingOp } from '../../shared/pointing';
import { cleanLine } from '../../shared/pointing-csv';
import { type PointingView, type ViewTask, viewQueue } from '../../shared/pointing-view';
import { button, el, setText, syncChildren } from './dom';
import type { Rect } from './drop';
import type { ControlId } from './model';
import type { CardPool, CardState } from './task-card';

export const queueHeader = (count: number, stackOn: boolean): string => `Queue [${count}] · Stack mode ${stackOn ? 'on' : 'off'}`;

export interface QueuePlan {
  header: string;
  /** The tickets waiting, top first. */
  tasks: ViewTask[];
  empty: boolean;
  /** The session holds no ticket at all (the host may load the sample tickets). */
  noTickets: boolean;
  stackOn: boolean;
}

export function queuePlan(view: PointingView): QueuePlan {
  const tasks = viewQueue(view);
  return {
    header: queueHeader(tasks.length, view.head.stackMode),
    tasks,
    empty: tasks.length === 0,
    noTickets: view.tasks.length === 0,
    stackOn: view.head.stackMode,
  };
}

export interface QueueDeps {
  act(op: PointingOp): void;
  /** CSV import (3.10); no button without it. */
  onImport?: () => void;
}

export class Queue {
  readonly root = el('aside', 'pbQueue');
  private header = el('h3', 'pbQueueHead');
  private stack = button('', () => this.deps.act({ op: 'stack', on: !this.stackOn }), 'pbStack');
  private skipTop = button('Skip top ticket', () => this.deps.act({ op: 'skipTask' }));
  private list = el('div', 'pbQueueList');
  private emptyText = el('p', 'pbQueueEmpty');
  private form = el('form', 'pbAdd');
  private keyInput = el('input');
  private titleInput = el('input');
  private addBtn = el('button', undefined, 'Add ticket');
  private samples = button('Load sample tickets', () => this.deps.act({ op: 'samples' }));
  private importBtn: HTMLButtonElement | null = null;
  private tools = el('div', 'pbQueueTools');
  private stackOn = true;

  constructor(private deps: QueueDeps) {
    this.root.setAttribute('aria-label', 'Queue');
    this.keyInput.placeholder = 'ID';
    this.keyInput.maxLength = LIMITS.key;
    this.keyInput.setAttribute('aria-label', 'Ticket ID');
    this.titleInput.placeholder = 'Title';
    this.titleInput.maxLength = LIMITS.title;
    this.titleInput.setAttribute('aria-label', 'Ticket title');
    this.addBtn.type = 'submit';
    this.addBtn.disabled = true;
    const check = () => (this.addBtn.disabled = !this.ready());
    this.keyInput.oninput = check;
    this.titleInput.oninput = check;
    // Both are required (the server drops an empty one without a word); Enter in either field adds.
    this.form.onsubmit = (e) => {
      e.preventDefault();
      if (!this.ready()) return;
      this.deps.act({ op: 'addTask', key: cleanLine(this.keyInput.value, LIMITS.key), title: cleanLine(this.titleInput.value, LIMITS.title) });
      this.keyInput.value = '';
      this.titleInput.value = '';
      check();
      this.keyInput.focus();
    };
    this.form.append(this.keyInput, this.titleInput, this.addBtn);
    this.stack.setAttribute('aria-pressed', 'true');
    this.tools.append(this.stack, this.skipTop);
    if (deps.onImport) this.importBtn = button('Import CSV', deps.onImport);
    const bottom = el('div', 'pbQueueTools');
    bottom.append(this.samples);
    if (this.importBtn) bottom.append(this.importBtn);
    this.bottom = bottom;
    this.root.append(this.header, this.tools, this.emptyText, this.list, this.form, bottom);
  }

  private bottom: HTMLElement;

  private ready(): boolean {
    return cleanLine(this.keyInput.value, LIMITS.key) !== '' && cleanLine(this.titleInput.value, LIMITS.title) !== '';
  }

  render(view: PointingView, controls: ReadonlySet<ControlId>, cards: CardPool, stateOf: (t: ViewTask) => CardState) {
    const plan = queuePlan(view);
    this.stackOn = plan.stackOn;
    setText(this.header, plan.header);
    setText(this.stack, `Stack mode: ${plan.stackOn ? 'on' : 'off'}`);
    this.stack.setAttribute('aria-pressed', String(plan.stackOn));
    this.stack.hidden = !controls.has('stack');
    this.skipTop.hidden = !controls.has('skipTop') || plan.empty;
    this.tools.hidden = this.stack.hidden && this.skipTop.hidden;
    setText(this.emptyText, plan.noTickets ? 'No tickets yet.' : 'The queue is empty.');
    this.emptyText.hidden = !plan.empty;
    syncChildren(this.list, plan.tasks.map((t) => cards.element(t, stateOf(t))));
    this.form.hidden = !controls.has('addTask');
    const showSamples = controls.has('samples') && plan.noTickets;
    this.samples.hidden = !showSamples;
    if (this.importBtn) this.importBtn.hidden = !controls.has('import');
    this.bottom.hidden = !showSamples && (this.importBtn?.hidden ?? true);
  }

  /** Where the panel is, for a drop back to the queue; null while it is hidden. */
  rect(): Rect | null {
    if (this.root.hidden) return null;
    const r = this.root.getBoundingClientRect();
    return r.width > 0 ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null;
  }

  light(on: boolean) {
    this.root.classList.toggle('lit', on);
  }
}
