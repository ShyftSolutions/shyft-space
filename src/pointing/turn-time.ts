// Each person's turn time on the board: plain text from milliseconds, and the total including the turn that is running now.
// DOM-free. The server counts (`head.turnSince`, `participants[].turnMs`); this only shows it.
import type { Pid } from '../../shared/pointing';
import type { PointingView } from '../../shared/pointing-view';

/** `0:00` up to `59:59`, then `h:mm:ss`. Whole seconds, rounded down; negative or broken input counts as zero. */
export function turnText(ms: number): string {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/**
 * The saved total plus, for whoever holds the turn while the server's clock runs, the time since it started.
 * `now` is office (server) time; a clock slightly behind never makes the total smaller than what was saved.
 */
export function liveTurnMs(view: PointingView, pid: Pid, now: number): number {
  const saved = view.participants.find((p) => p.pid === pid)?.turnMs ?? 0;
  const since = view.head.turnSince;
  if (since === undefined || view.head.turn !== pid) return saved;
  return saved + Math.max(0, now - since);
}
