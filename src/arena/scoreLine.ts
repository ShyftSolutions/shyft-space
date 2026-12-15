// What the arena score line says between the two team scores: the words (they give way first on a narrow page) and the clock
// (its own part, it never shrinks). Pure, so the texts are tested without a page.
import type { Phase } from '../../shared/arena';

/** m:ss for the time left (rounded up to the second). */
export function clockText(ms: number): string {
  const s = Math.ceil(Math.max(0, ms) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export interface PhaseParts {
  /** The round / phase words: "Round 1 · Buy", "Round 2", "Match over". May end in an ellipsis on a narrow page. */
  words: string;
  /** The countdown, or '' when the phase has none (then its part is hidden). */
  clock: string;
}

/** The two parts of the line for a phase. The full sentence ("Round 1 · Buy 0:09") is `${words} ${clock}`. */
export function phaseParts(phase: Phase, round: number, msLeft: number): PhaseParts {
  switch (phase) {
    case 'lobby': return { words: 'Waiting for the host to begin', clock: '' };
    case 'buy': return { words: `Round ${round} · Buy`, clock: clockText(msLeft) };
    case 'play': return { words: `Round ${round}`, clock: clockText(msLeft) };
    case 'roundEnd': return { words: `Round ${round} over`, clock: '' };
    case 'matchEnd': return { words: 'Match over', clock: '' };
  }
}
