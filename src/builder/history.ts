import { cloneLayout, type Layout } from '../../shared/layout';
import { sameLayout } from './same';

export const UNDO_STEPS = 100;

/** A draft as it was, and the office version it was made on. */
export interface Step {
  layout: Layout;
  base: number;
}

/** Undo and redo for a draft: up to 100 earlier layouts, kept as copies, each with the office version it was made on. */
export class History {
  private past: Step[] = [];
  private future: Step[] = [];
  /** The draft as it was when a paint stroke began, kept until the stroke ends. */
  private open: Step | null = null;

  /** Remember `current` (made on office version `base`) as the thing to go back to, before it changes. A new edit forgets the redo list. */
  push(current: Layout, base: number) {
    this.past.push({ layout: cloneLayout(current), base });
    if (this.past.length > UNDO_STEPS) this.past.shift();
    this.future = [];
  }

  /** True from the mouse going down in a paint stroke until it comes up. Undo and redo wait meanwhile. */
  get inStroke() {
    return this.open !== null;
  }

  /** A paint stroke starts: remember the draft as it is, but make no step until the stroke ends. One that was never closed ends first. */
  beginStroke(current: Layout, base: number) {
    if (this.open) this.endStroke(current);
    this.open = { layout: cloneLayout(current), base };
  }

  /** The stroke ends: it becomes one step, unless it changed nothing (then the undo and redo lists stay as they were). Returns whether a step was made. */
  endStroke(current: Layout): boolean {
    const start = this.open;
    this.open = null;
    if (!start || sameLayout(start.layout, current)) return false;
    this.push(start.layout, start.base);
    return true;
  }

  canUndo() {
    return this.past.length > 0;
  }

  canRedo() {
    return this.future.length > 0;
  }

  /** The layout to go back to, with the office version it was made on, given the one on screen; or null when there is nothing to undo. */
  undo(current: Layout, base: number): Step | null {
    if (this.open) return null;
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push({ layout: cloneLayout(current), base });
    return prev;
  }

  redo(current: Layout, base: number): Step | null {
    if (this.open) return null;
    const next = this.future.pop();
    if (!next) return null;
    this.past.push({ layout: cloneLayout(current), base });
    return next;
  }

  clear() {
    this.open = null;
    this.past = [];
    this.future = [];
  }
}
