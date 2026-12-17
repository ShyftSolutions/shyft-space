/** What SpeakingReport needs from the page; the tests pass fakes. */
export interface SpeakingDeps {
  /** Sends the media message with this speaking value. */
  send(speaking: boolean): void;
  now(): number;
  setTimer(fn: () => void, ms: number): number;
  clearTimer(id: number): void;
}

/** The least time between two reports of "talking" or "not talking". */
const MIN_GAP_MS = 1000;

/** Tells the server when we start or stop talking, at most once a second. */
export class SpeakingReport {
  private sent = false;
  private wanted = false;
  private at = 0;
  private timer = 0;

  constructor(private readonly deps: SpeakingDeps) {}

  /** The latest state; goes out now, or when the second since the last report is up. */
  want(speaking: boolean) {
    this.wanted = speaking;
    this.flush();
  }

  /**
   * The server forgot us (a new connection): what was sent counts as "not talking". If we are talking now with the mic on, say so
   * again at once, without the one-second wait.
   */
  reconnected(micOn: boolean) {
    this.sent = false;
    if (this.timer) {
      this.deps.clearTimer(this.timer);
      this.timer = 0;
    }
    if (micOn && this.wanted) this.report();
  }

  private flush() {
    if (this.wanted === this.sent) return;
    const wait = MIN_GAP_MS - (this.deps.now() - this.at);
    if (wait > 0) {
      this.timer ||= this.deps.setTimer(() => {
        this.timer = 0;
        this.flush();
      }, wait);
      return;
    }
    this.report();
  }

  private report() {
    this.sent = this.wanted;
    this.at = this.deps.now();
    this.deps.send(this.sent);
  }
}
