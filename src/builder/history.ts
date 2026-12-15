import { cloneLayout, type Layout } from '../../shared/layout';
import { sameLayout } from './same';

export const UNDO_STEPS = 100;

/** Undo and redo for a draft: up to 100 earlier layouts, kept as copies. */
export class History {
  private past: Layout[] = [];
  private future: Layout[] = [];
  /** The draft as it was when a paint stroke began, kept until the stroke ends. */
  private open: Layout | null = null;

  /** Remember `current` as the thing to go back to, before it changes. A new edit forgets the redo list. */
  push(current: Layout) {
    this.past.push(cloneLayout(current));
    if (this.past.length > UNDO_STEPS) this.past.shift();
    this.future = [];
  }

  /** True from the mouse going down in a paint stroke until it comes up. Undo and redo wait meanwhile. */
  get inStroke() {
    return this.open !== null;
  }

  /** A paint stroke starts: remember the draft as it is, but make no step until the stroke ends. One that was never closed ends first. */
  beginStroke(current: Layout) {
    if (this.open) this.endStroke(current);
    this.open = cloneLayout(current);
  }

  /** The stroke ends: it becomes one step, unless it changed nothing (then the undo and redo lists stay as they were). Returns whether a step was made. */
  endStroke(current: Layout): boolean {
    const start = this.open;
    this.open = null;
    if (!start || sameLayout(start, current)) return false;
    this.push(start);
    return true;
  }

  canUndo() {
    return this.past.length > 0;
  }

  canRedo() {
    return this.future.length > 0;
  }

  /** The layout to go back to, given the one on screen; or null when there is nothing to undo. */
  undo(current: Layout): Layout | null {
    if (this.open) return null;
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(cloneLayout(current));
    return prev;
  }

  redo(current: Layout): Layout | null {
    if (this.open) return null;
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(cloneLayout(current));
    return next;
  }

  clear() {
    this.open = null;
    this.past = [];
    this.future = [];
  }
}
