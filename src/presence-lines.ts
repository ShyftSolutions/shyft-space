/**
 * The "joined" and "left" lines in the chat. A person who was here before a connection loss and comes back during the
 * quiet window (`returning`, from RejoinQuiet) is not news; a leave of someone the page never knew writes nothing.
 */
export type PresenceEvent =
  | { t: 'join'; name: string; returning: boolean }
  | { t: 'leave'; name: string | undefined };

export function presenceLine(ev: PresenceEvent): string | null {
  if (ev.t === 'join') return ev.returning ? null : `${ev.name} joined`;
  return ev.name === undefined ? null : `${ev.name} left`;
}
