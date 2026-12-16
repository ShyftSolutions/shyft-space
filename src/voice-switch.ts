// When a person's voice should be brought up to date with a normal offer. Pure: no timers and no WebRTC; the time is passed in.
//
// The connection remembers what it last asked for (`twice`); the rule can answer differently later (the group grew past
// eight, a pod neighbour walked up). This class remembers since when the answer has differed for each person, and says who is
// due and when to look again. The caller decides whether a person can be offered to right now.

/** The side that offers first waits this long after the answer started to differ: a short flap sends nothing. */
export const SWITCH_AFTER_MS = 2000;
/** The polite side waits longer, so the other side's offer normally gets there first and settles it. */
export const SWITCH_AFTER_POLITE_MS = 5000;
/** One person is released per this long, so a big room does not offer to everyone at once. */
export const SWITCH_GAP_MS = 250;
/** Offers for one lasting difference. An offer that changed nothing is not repeated for ever. */
export const SWITCH_TRIES = 3;

interface Entry {
  since: number;
  polite: boolean;
  tries: number;
}

export class VoiceSwitch {
  private entries = new Map<string, Entry>();
  private lastRelease = Number.NEGATIVE_INFINITY;

  /** People whose answer differs now. */
  get size() {
    return this.entries.size;
  }

  /** Tell it whether the rule's answer differs from what was asked for. Matching again forgets the person. */
  set(id: string, differs: boolean, polite: boolean, now: number) {
    if (!differs) {
      this.entries.delete(id);
      return;
    }
    const entry = this.entries.get(id);
    if (entry) entry.polite = polite;
    else this.entries.set(id, { since: now, polite, tries: 0 });
  }

  forget(id: string) {
    this.entries.delete(id);
  }

  clear() {
    this.entries.clear();
    this.lastRelease = Number.NEGATIVE_INFINITY;
  }

  /**
   * The one person to offer to now, or null. Someone who is due but not `ready` stays due and does not use up the turn; the
   * person who has been due longest and is ready goes. Their count starts again from now.
   */
  release(now: number, ready: (id: string) => boolean): string | null {
    if (now - this.lastRelease < SWITCH_GAP_MS) return null;
    let best: { id: string; at: number } | null = null;
    for (const [id, e] of this.entries) {
      const at = this.dueAt(e);
      if (e.tries >= SWITCH_TRIES || at > now || !ready(id)) continue;
      if (!best || at < best.at) best = { id, at };
    }
    if (!best) return null;
    const entry = this.entries.get(best.id);
    if (entry) {
      entry.since = now;
      entry.tries++;
    }
    this.lastRelease = now;
    return best.id;
  }

  /** Milliseconds until it is worth looking again (always more than 0), or null when nobody is waiting. */
  nextIn(now: number): number | null {
    let first = Number.POSITIVE_INFINITY;
    for (const e of this.entries.values()) if (e.tries < SWITCH_TRIES) first = Math.min(first, this.dueAt(e));
    if (first === Number.POSITIVE_INFINITY) return null;
    if (first <= now) return SWITCH_GAP_MS; // due but could not go yet: look again soon
    return Math.max(first - now, this.lastRelease + SWITCH_GAP_MS - now, 1);
  }

  private dueAt(e: Entry) {
    return e.since + (e.polite ? SWITCH_AFTER_POLITE_MS : SWITCH_AFTER_MS);
  }
}
