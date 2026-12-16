/**
 * Decides when this page may tell the server where it stands.
 *
 * The server gives a connection no calls and refuses its chat lines until it has accepted a first place, so a place that
 * never goes out means no calls at all. Two rules keep the order right: nothing goes out before this connection's welcome
 * has been handled (status, status preferences and media go first), and on the very first connection not before the first
 * office is loaded either (a newcomer must not report the built-in office's spawn point). The gate is opened by the welcome
 * itself, never by a load that was started for an earlier connection.
 */
export class SendGate {
  private welcomed = false;
  private office = false;
  private generation = 0;

  /** Open for sending: this connection's welcome is handled and the first office is known. */
  get open(): boolean {
    return this.welcomed && this.office;
  }

  /** This connection's welcome has been handled. Returns the token its own load must show to send the place. */
  welcome(): number {
    this.welcomed = true;
    return this.generation;
  }

  /** The connection was lost, or a new socket is starting: shut until its welcome is handled. */
  lose(): void {
    this.welcomed = false;
    this.generation++;
  }

  /** The first office is loaded (whichever connection loaded it). */
  officeLoaded(): void {
    this.office = true;
  }

  /** Whether `token` still belongs to the connection that is current. */
  isCurrent(token: number): boolean {
    return token === this.generation;
  }
}

export interface AfterWelcomeSteps {
  /** Loads items and the published office; may throw. */
  load: () => Promise<void>;
  /** Runs once the load is over, also when it threw (the first position is the office's spawn point). */
  settle: () => void;
  /** Sends the place (through the gate). */
  sendPlace: () => void;
  /** Called with what the load threw; the page logs it and carries on. */
  onError: (err: unknown) => void;
}

/**
 * What follows a welcome. The place goes out in the `finally`: a load that throws on a reconnect must not leave a hidden
 * tab, where no frame runs, without a place and so without calls. A load that belongs to an earlier connection sends
 * nothing; the current connection's own flow does.
 */
export async function afterWelcomeFlow(gate: SendGate, token: number, steps: AfterWelcomeSteps): Promise<void> {
  try {
    await steps.load();
  } catch (err) {
    steps.onError(err);
  } finally {
    steps.settle();
    gate.officeLoaded();
    if (gate.isCurrent(token)) steps.sendPlace();
  }
}
