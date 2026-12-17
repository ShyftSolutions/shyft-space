/** How long the cover may stay when the office does not come: after this the page goes on as it does when the load fails. */
export const COVER_LIMIT_MS = 10_000;

/**
 * The plain cover between "Enter office" and the first real office. A page starts with the built-in office, which is not the
 * one people are about to enter, so nothing of it may show. The cover goes up once per page (a reconnect or a newly published
 * office keeps showing the office you are in) and always comes down: its time limit hangs on no request and on no frame.
 */
export class OfficeCover {
  private state: 'before' | 'up' | 'gone' = 'before';
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** `show` puts the cover on the page or takes it off; `late` runs when the time limit took it off. */
  constructor(private show: (up: boolean) => void, private late: () => void, private limitMs = COVER_LIMIT_MS) {}

  /** While it is up no office is drawn and no key or click reaches one. */
  get up(): boolean {
    return this.state === 'up';
  }

  raise(): void {
    if (this.state !== 'before') return;
    this.state = 'up';
    this.timer = setTimeout(() => {
      this.lift();
      this.late();
    }, this.limitMs);
    this.show(true);
  }

  lift(): void {
    if (this.state !== 'up') return;
    this.state = 'gone';
    clearTimeout(this.timer);
    this.show(false);
  }
}
