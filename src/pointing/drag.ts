// Drag a ticket card with the pointer (mouse, pen or touch). Only a card the shared rules let this person move can be picked
// up. While it is dragged the places it can go light up; on release one `move` goes to the server and the card stays where it
// was, marked "placing…", until the server's patch (or a refusal) says otherwise. Nothing is moved on this side.
import type { PointingOp } from '../../shared/pointing';
import type { PointingClient } from './client';
import { type DropTarget, dragScrollStep, dropTargetAt } from './drop';
import type { Columns } from './columns';
import type { Queue } from './queue';

/** The pointer must travel this far before a press becomes a drag (so a click on a card is still a click). */
export const DRAG_START_PX = 5;

export const pastThreshold = (x0: number, y0: number, x: number, y: number): boolean => Math.hypot(x - x0, y - y0) >= DRAG_START_PX;

type MoveOp = Extract<PointingOp, { op: 'move' }>;

/** The op for dropping `task` on `target`, or null when nothing would change (same column, queue to queue) or nothing is under it. */
export function moveOpFor(target: DropTarget, task: { id: string; column: string | null }): MoveOp | null {
  if (!target) return null;
  if ('gap' in target) return { op: 'move', task: task.id, to: { gap: target.gap } };
  if ('column' in target) return task.column === target.column ? null : { op: 'move', task: task.id, to: { column: target.column } };
  return task.column === null ? null : { op: 'move', task: task.id, to: { queue: true } };
}

export interface DragDeps {
  client: PointingClient;
  /** The board's root: the ghost lives in it, and it carries `pbDragging` while a card is held. */
  root: HTMLElement;
  columns: Columns;
  queue: Queue;
  /** A drop was sent: draw "placing…". */
  onChange(): void;
  /** A carried ticket was put down (dropped or cancelled): the page may move again. */
  onEnd?(): void;
}

interface Held {
  id: string;
  card: HTMLElement;
  pointerId: number;
  x0: number;
  y0: number;
  x: number;
  y: number;
  offX: number;
  offY: number;
  dragging: boolean;
  ghost: HTMLElement | null;
  raf: number;
  target: DropTarget;
}

export class Drag {
  private held: Held | null = null;

  constructor(private deps: DragDeps) {}

  /** A card is being dragged now (Esc puts it back first). */
  get active(): boolean {
    return this.held?.dragging ?? false;
  }

  /** `pointerdown` on a card. Only a card marked draggable, and not its buttons, starts anything. */
  begin(e: PointerEvent, taskId: string, card: HTMLElement) {
    if (this.held || e.button !== 0 || card.dataset.draggable !== '1') return;
    if (e.target instanceof Element && e.target.closest('button, input, textarea')) return;
    const r = card.getBoundingClientRect();
    this.held = { id: taskId, card, pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, offX: e.clientX - r.left, offY: e.clientY - r.top, dragging: false, ghost: null, raf: 0, target: null };
    try {
      card.setPointerCapture(e.pointerId);
    } catch {
      // The listeners below are on the document, so a refused capture only matters for a pointer that leaves the window.
    }
    document.addEventListener('pointermove', this.move);
    document.addEventListener('pointerup', this.up);
    document.addEventListener('pointercancel', this.cancelEvent);
  }

  /** Esc: drops the card where it was. Returns whether a card was being dragged. */
  cancel(): boolean {
    const was = this.active;
    this.finish();
    return was;
  }

  private move = (e: PointerEvent) => {
    const h = this.held;
    if (!h || e.pointerId !== h.pointerId) return;
    h.x = e.clientX;
    h.y = e.clientY;
    if (!h.dragging) {
      if (!pastThreshold(h.x0, h.y0, h.x, h.y)) return;
      this.start(h);
    }
    this.track(h);
  };

  private up = (e: PointerEvent) => {
    const h = this.held;
    if (!h || e.pointerId !== h.pointerId) return;
    h.x = e.clientX;
    h.y = e.clientY;
    if (h.dragging) {
      const target = this.targetAt(h.x, h.y);
      const task = this.deps.client.view?.tasks.find((t) => t.id === h.id);
      const op = task ? moveOpFor(target, task) : null;
      if (op) {
        this.deps.client.act(op);
        this.deps.client.markPending(h.id);
      }
      this.finish();
      if (op) this.deps.onChange();
      return;
    }
    this.finish();
  };

  private cancelEvent = (e: PointerEvent) => {
    if (this.held && e.pointerId === this.held.pointerId) this.finish();
  };

  private start(h: Held) {
    h.dragging = true;
    const ghost = h.card.cloneNode(true) as HTMLElement; // a copy of our own card, with its text as it is
    ghost.classList.add('pbGhost');
    ghost.removeAttribute('tabindex');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.style.width = `${h.card.getBoundingClientRect().width}px`;
    this.deps.root.append(ghost);
    h.ghost = ghost;
    h.card.classList.add('dragging');
    this.deps.root.classList.add('pbDragging');
    const loop = () => {
      const cur = this.held;
      if (!cur || !cur.dragging) return;
      const board = this.deps.columns.measure().board;
      const step = dragScrollStep(cur.x, cur.y, board);
      if (step !== 0) {
        this.deps.columns.root.scrollLeft += step;
        this.track(cur);
      }
      cur.raf = requestAnimationFrame(loop);
    };
    h.raf = requestAnimationFrame(loop);
  }

  private track(h: Held) {
    if (h.ghost) {
      h.ghost.style.left = `${h.x - h.offX}px`;
      h.ghost.style.top = `${h.y - h.offY}px`;
    }
    h.target = this.targetAt(h.x, h.y);
    this.deps.columns.light(h.target);
    this.deps.queue.light(!!h.target && 'queue' in h.target);
  }

  private targetAt(x: number, y: number): DropTarget {
    const m = this.deps.columns.measure();
    return dropTargetAt(x, y, { board: m.board, columns: m.columns, queue: this.deps.queue.rect() });
  }

  private finish() {
    const h = this.held;
    if (!h) return;
    const carried = h.dragging;
    this.held = null;
    cancelAnimationFrame(h.raf);
    document.removeEventListener('pointermove', this.move);
    document.removeEventListener('pointerup', this.up);
    document.removeEventListener('pointercancel', this.cancelEvent);
    try {
      h.card.releasePointerCapture(h.pointerId);
    } catch {
      // Capture was already released (the card moved in the page).
    }
    h.ghost?.remove();
    h.card.classList.remove('dragging');
    this.deps.root.classList.remove('pbDragging');
    this.deps.columns.light(null);
    this.deps.queue.light(false);
    if (carried) this.deps.onEnd?.();
  }
}
