// When a match frees the mouse from looking around, and when it takes it back. The server sends an update for every shot, hit and
// purchase, so this goes by what changed. It only decides; the page (src/main.ts) frees and takes the mouse.
import type { Phase } from '../../shared/protocol';

/** The phase of the match we are a player in, or null outside one. */
export type MyPhase = Phase | null;

/** What to do with the mouse now: let it go (there are buttons to press), take it back for looking around, or nothing. */
export type MouseMove = 'free' | 'take' | null;

/**
 * The mouse through a match: free in the lobby (Begin), in the shop and when the match is over (the panel), and back to looking around
 * when the rounds start and when the shop closes. Only a mouse the match let go of is taken back, never one freed with Esc.
 */
export class MatchMouse {
  private phase: MyPhase = null;
  /** The match let the mouse go and has not given it back. */
  private owed = false;

  /** At every update of the match. A new round, a shot, a hit and the score leave the mouse alone. */
  onPhase(now: MyPhase): MouseMove {
    const before = this.phase;
    if (now === before) return null;
    this.phase = now;
    if (now === null || now === 'matchEnd') {
      this.owed = false;
      return now && 'free';
    }
    if (before === null || now === 'lobby') {
      this.owed = true;
      return 'free';
    }
    return before === 'lobby' ? this.take() : null;
  }

  /** The host pressed Begin: they are done with the buttons, however the mouse got free. */
  onBegin() {
    this.owed = true;
  }

  /** `held`: the mouse was looking around when the shop opened. */
  onShopOpen(held: boolean): MouseMove {
    if (held) this.owed = true;
    return 'free';
  }

  /** The shop closed: by B, by Esc, or because the round began. */
  onShopClose(): MouseMove {
    return this.phase === 'buy' || this.phase === 'play' ? this.take() : null;
  }

  /** The mouse is looking around again: nothing to give back. */
  onHeld() {
    this.owed = false;
  }

  private take(): MouseMove {
    if (!this.owed) return null;
    this.owed = false; // one try: if the browser refuses, a click does it
    return 'take';
  }
}
