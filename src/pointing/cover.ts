// What the open Pointing board makes inert, and which thing Esc closes first. Pure: the caller measures and acts.
import { boxesOverlap } from './layout';
import type { Box } from '../hudLayout';

export interface CoverItem {
  box: Box;
  hidden: boolean;
  /** The page lies this one over the board right now (the chat, once the person opened it): it stays usable. */
  raised: boolean;
}

/** One answer per item: the board (or the share docked beside it: `covers` takes both boxes) sits on it, it is shown and it is not raised over the board. */
export function coverInert(items: CoverItem[], covers: Box | readonly Box[]): boolean[] {
  const boxes: readonly Box[] = 'x' in covers ? [covers] : covers;
  return items.map((i) => !i.hidden && !i.raised && boxes.some((b) => boxesOverlap(i.box, b)));
}

export type EscapeStep = 'pen' | 'chat' | 'panel' | 'board';

/**
 * Esc while the board is open: the pen on the docked share goes down first, then an opened chat (it lies over the board) closes,
 * then a side panel (Status, Admin, Pets, Arena, Keys), then the board's own Esc, which closes the details or the import preview before the board.
 */
export function boardEscapeStep(s: { chatOpen: boolean; sidePanel: boolean; penOn?: boolean }): EscapeStep {
  if (s.penOn) return 'pen';
  if (s.chatOpen) return 'chat';
  return s.sidePanel ? 'panel' : 'board';
}
