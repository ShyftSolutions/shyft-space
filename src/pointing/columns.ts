// The columns: board order, heading from the Fibonacci scale, "n tickets", cards by drop time (oldest on top), and the thin
// zones between them where a card can open a new column. Drawing is keyed: a patch touches only the columns and cards that changed.
import { columnLabel } from '../../shared/pointing';
import type { PointingView, ViewTask } from '../../shared/pointing-view';
import type { DropTarget, Rect } from './drop';
import { el, setText, syncChildren } from './dom';
import type { CardPool, CardState } from './task-card';

export interface ColumnPlan {
  id: string;
  /** The heading: the column's place on the Fibonacci scale. */
  label: string;
  countText: string;
  /** Oldest drop first. */
  tasks: ViewTask[];
}

export const ticketsText = (n: number): string => `${n} ticket${n === 1 ? '' : 's'}`;

const byId = (a: ViewTask, b: ViewTask) => a.id.length - b.id.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The columns in board order with their tickets; the view's columns are already in board order. */
export function columnPlan(view: PointingView): ColumnPlan[] {
  const ordered = [...view.columns].sort((a, b) => a.order - b.order);
  const by = new Map<string, ViewTask[]>(ordered.map((c) => [c.id, []]));
  for (const t of view.tasks) if (t.column !== null) by.get(t.column)?.push(t);
  return ordered.map((c, i) => {
    const tasks = (by.get(c.id) ?? []).sort((a, b) => (a.at ?? 0) - (b.at ?? 0) || byId(a, b));
    return { id: c.id, label: columnLabel(i), countText: ticketsText(tasks.length), tasks };
  });
}

interface ColumnEl {
  root: HTMLElement;
  count: HTMLElement;
  list: HTMLElement;
}

export class Columns {
  /** The scrolling area: the drag scrolls it at the edges. */
  readonly root = el('div', 'pbColumns');
  private strip = el('div', 'pbStrip');
  private cols = new Map<string, ColumnEl>();
  private gaps: HTMLElement[] = [];
  private empty = false;
  /** Column ids in board order, as last drawn. */
  private ids: string[] = [];

  constructor() {
    this.root.append(this.strip);
    this.root.setAttribute('role', 'region');
    this.root.setAttribute('aria-label', 'Columns');
  }

  render(view: PointingView, cards: CardPool, stateOf: (t: ViewTask) => CardState) {
    const plan = columnPlan(view);
    this.empty = plan.length === 0;
    this.ids = plan.map((c) => c.id);
    const nodes: HTMLElement[] = [];
    const live = new Set<string>();
    for (let i = 0; i <= plan.length; i++) {
      nodes.push(this.gap(i));
      if (i === plan.length) break;
      const c = plan[i];
      live.add(c.id);
      const ce = this.column(c.id);
      ce.root.setAttribute('aria-label', `Column ${c.label}, ${c.countText}`);
      ce.root.querySelector('.pbColHead b')!.textContent = c.label;
      setText(ce.count, c.countText);
      syncChildren(ce.list, c.tasks.map((t) => cards.element(t, stateOf(t))));
      nodes.push(ce.root);
    }
    for (const id of this.cols.keys()) if (!live.has(id)) this.cols.delete(id);
    syncChildren(this.strip, nodes);
    this.gaps.length = plan.length + 1;
    this.gaps[0].textContent = this.empty ? 'Drop a ticket here to make the first column' : '';
    this.gaps[0].classList.toggle('empty', this.empty);
  }

  private gap(i: number): HTMLElement {
    let g = this.gaps[i];
    if (!g) {
      g = el('div', 'pbGap');
      g.setAttribute('aria-hidden', 'true');
      this.gaps[i] = g;
    }
    if (i > 0) g.classList.remove('empty');
    return g;
  }

  private column(id: string): ColumnEl {
    let c = this.cols.get(id);
    if (!c) {
      const root = el('section', 'pbCol');
      root.setAttribute('role', 'group');
      const head = el('div', 'pbColHead');
      head.append(el('b'));
      const count = el('span', 'pbColCount');
      head.append(count);
      const list = el('div', 'pbColList');
      root.append(head, list);
      c = { root, count, list };
      this.cols.set(id, c);
    }
    return c;
  }

  /** The measured boxes the drag works from (columns in board order). */
  measure(): { board: Rect; columns: { id: string; box: Rect }[] } {
    const b = this.root.getBoundingClientRect();
    return {
      board: { left: b.left, top: b.top, right: b.right, bottom: b.bottom },
      columns: this.ids.map((id) => {
        const r = this.cols.get(id)!.root.getBoundingClientRect();
        return { id, box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } };
      }),
    };
  }

  /** Lights the zone a drop would land in (or none). */
  light(target: DropTarget) {
    this.gaps.forEach((g, i) => g.classList.toggle('lit', !!target && 'gap' in target && target.gap === i));
    for (const [id, c] of this.cols) c.root.classList.toggle('lit', !!target && 'column' in target && target.column === id);
  }
}
