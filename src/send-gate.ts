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
  /**
   * Runs once the load is over, also when it threw (the first position is the office's spawn point). False when there is
   * still no first office and the next connection's load has to bring it: then no place may go out yet.
   */
  settle: () => unknown;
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
    if (steps.settle() !== false) {
      gate.officeLoaded();
      if (gate.isCurrent(token)) steps.sendPlace();
    }
  }
}

export interface WelcomeSteps {
  /** What the server must hear before the place: status, its preferences, microphone and camera. */
  first: () => void;
  /** Everything else the page does with a welcome. */
  rest: () => void;
  /** Sends the place (through the gate, so on the very first connection it does nothing yet). */
  sendPlace: () => void;
  /** Starts this connection's loads, with its token. */
  load: (token: number) => void;
}

/**
 * Handles a welcome. The gate opens in the `finally`: a panel that throws here costs that panel, never every call and
 * chat line of the connection. The error still goes to the caller, which reports it. The place goes out at once when it
 * can, so a hidden tab that reconnects does not wait for the loads.
 */
export function welcomeFlow(gate: SendGate, steps: WelcomeSteps): void {
  try {
    steps.first();
    steps.rest();
  } finally {
    const token = gate.welcome();
    try {
      steps.sendPlace();
    } finally {
      steps.load(token);
    }
  }
}
