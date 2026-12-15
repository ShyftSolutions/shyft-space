/** How long after a reconnect a person who was there before the loss counts as coming back, not as new. */
export const REJOIN_QUIET_MS = 30_000;

/**
 * After the connection is lost, people who were in the room come back one by one as they reconnect too.
 * Their join is not news: the page writes no "joined" line for them, for a short while after we are back.
 */
export class RejoinQuiet {
  private ids = new Set<string>();
  private until: number | null = null;

  /** The connection was lost with these people in the room. May be called again with nobody (failed retries). */
  lost(ids: Iterable<string>, now: number) {
    // names from an earlier loss whose window has passed no longer count as returning
    if (this.until !== null && now >= this.until) this.ids.clear();
    for (const id of ids) this.ids.add(id);
    this.until = null;
  }

  /** The connection is back: the quiet window starts now. */
  back(now: number) {
    if (this.ids.size > 0) this.until = now + REJOIN_QUIET_MS;
  }

  /** This person is known to be here (in the welcome list) or has left again: their next join is news. */
  forget(id: string) {
    this.ids.delete(id);
  }

  /** True once per person: this id was here before the loss and joins again within the window. */
  isReturning(id: string, now: number): boolean {
    if (this.until === null) return false;
    if (now >= this.until) {
      this.ids.clear();
      this.until = null;
      return false;
    }
    return this.ids.delete(id);
  }
}
