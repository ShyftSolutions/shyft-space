/** What decides whether the call panel is visible. DOM-free so it can be unit-tested. */
export interface StripInput {
  /** The Pointing board is open and the panel is the one-row strip. */
  compact: boolean;
  /** How many tiles the panel holds (your own included). */
  tiles: number;
  /** You are sharing your screen (the "You are sharing" chip is showing). */
  sharing: boolean;
  /** A running share is folded to its one-line chip. */
  foldShown: boolean;
  /** A running share is docked beside the board: the strip stays, it is where that share lives in the page. */
  dockedShown?: boolean;
}

/**
 * The strip hides only when it would hold nothing but your own tile: compact, at most one tile, you are not sharing and
 * no folded or docked share is waiting. Outside the compact mode the panel is never hidden by this rule.
 */
export function stripShown({ compact, tiles, sharing, foldShown, dockedShown = false }: StripInput): boolean {
  if (!compact) return true;
  return tiles > 1 || sharing || foldShown || dockedShown;
}
