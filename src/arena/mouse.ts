// When a match frees the mouse from looking around. The server sends an update for every shot, hit and purchase, so this goes by what changed.
import type { Phase } from '../../shared/protocol';

/** The phase of the match we are a player in, or null outside one. */
export type MyPhase = Phase | null;

/** Whether the mouse is freed going from `before` to `now`: on entering a match, when a buy phase starts (the shop) and when the match is over (its panel). */
export function freesMouse(before: MyPhase, now: MyPhase): boolean {
  if (now === null || now === before) return false;
  return before === null || now === 'buy' || now === 'matchEnd';
}
