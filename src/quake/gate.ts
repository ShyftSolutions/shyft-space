// Whether to go on reading a game frame, and from where. A sandboxed frame can still send itself to another page (the engine has a command
// for it, which a settings line could run), and that page would be in the same window, with the same origin 'null', able to send what our
// game page sends. Which message of the old page and the new one arrives first is not certain, so nothing relies on it:
//  - before the start message, the window is read for the three things the page can mean then: `ready`, `back` and `left`;
//  - with the start message the office hands over one end of a private line (a MessagePort). From then on everything is read from the
//    other end, which only the game's page holds; a page it navigates to has no port, so what it says is never kept;
//  - from the window, after the start, only `left` is still heard: all it can do is close the game.
// A second page load, or `left`, ends the reading for good. No DOM in here, so the rule can be tested.
import { fromFrameWindow, readShape, type FrameEvent, type GameMessage } from './messages';

/** What the person is told when it happens. */
export const LEFT_LINE = 'The game tried to open another page, so it was closed.';

/** The part of a MessagePort that is used. */
export interface GatePort {
  onmessage: ((e: MessageEvent) => void) | null;
  close(): void;
}

export class FrameGate {
  private loads = 0;
  private closed = false;
  private port: GatePort | null = null;

  /** A load event of the frame. True when this is not the first: the frame has left the game's page. */
  loaded(): boolean {
    if (this.closed) return false;
    if (++this.loads <= 1) return false;
    this.close();
    return true;
  }

  /** Nothing more is read from this frame (it left, it was removed, the layer closed): the line is closed and its handler dropped. */
  close() {
    this.closed = true;
    if (this.port) {
      this.port.onmessage = null;
      this.port.close();
      this.port = null;
    }
  }

  get reading(): boolean {
    return !this.closed;
  }

  /** Whether the start message has been sent: the window is then read for `left` only. */
  get started(): boolean {
    return this.port !== null;
  }

  /**
   * The start message is being sent with the other end of `port`. From now on its messages go to `deliver`, checked for shape (and `ready`,
   * which belongs to the time before the start, is dropped); `left` ends the reading and is delivered once.
   */
  begin(port: GatePort, deliver: (m: GameMessage) => void) {
    if (this.closed || this.port) return;
    this.port = port;
    port.onmessage = (e) => {
      if (this.closed) return;
      const m = readShape(e.data);
      if (!m || m.kind === 'ready') return;
      if (m.kind === 'left') this.close();
      deliver(m);
    };
  }

  /** A message to our window, from our frame. Before the start: `ready`, `back` or `left`. After it: only `left`. So a save only ever comes over the line. */
  read(event: FrameEvent, frameWindow: unknown): GameMessage | null {
    if (this.closed || !fromFrameWindow(event, frameWindow)) return null;
    const m = readShape(event.data);
    if (!m || !(m.kind === 'left' || (!this.port && (m.kind === 'ready' || m.kind === 'back')))) return null;
    if (m.kind === 'left') this.close();
    return m;
  }
}
