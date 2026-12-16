import { gainFor } from '../shared/proximity';
import type { Link } from '../shared/protocol';

/**
 * Sets how loud each linked person is. Only people in the server's `links` get a volume (the server decides who may be heard).
 * The distance runs from `me` to the place the server last reported for them (`tx`, `ty`), not to the smoothed place that is
 * drawn: that one only moves while frames run, and the server links people by the reported place anyway. So a tab that is
 * hidden, or a build session, gets the same volumes as a tab that is drawing.
 * A link to someone this page does not know yet is skipped; the next link or position message brings them.
 */
export function applyVoiceVolumes(
  links: readonly Link[],
  me: { x: number; y: number },
  others: { get(id: string): { tx: number; ty: number } | undefined },
  setGain: (peer: string, gain: number) => void,
): void {
  for (const l of links) {
    const p = others.get(l.peer);
    if (p) setGain(l.peer, gainFor(l.kind, l.context, Math.hypot(p.tx - me.x, p.ty - me.y)));
  }
}
