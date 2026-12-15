// "Recent sessions": the room's ended sessions of the last 12 hours, as one button in the board's header and a short list.
// Each line opens that session's results in place of the columns (Close brings the board back). The server lists only the
// sessions this person may open, and checks again when one is asked for; this only draws the list and asks.
import type { PastSummary } from '../../shared/pointing-report';
import { button, el } from './dom';

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const two = (n: number) => String(n).padStart(2, '0');

/** "14:05 · 12 tickets · 47 points" (the time the session ended, on this device's clock). */
export function recentLine(p: PastSummary): string {
  const d = new Date(p.endedAt);
  return `${two(d.getHours())}:${two(d.getMinutes())} · ${plural(p.tasks, 'ticket')} · ${plural(p.points, 'point')}`;
}

/** The lines to show, newest first. */
export function recentList(past: readonly PastSummary[]): { id: string; text: string }[] {
  return [...past].sort((a, b) => b.endedAt - a.endedAt).map((p) => ({ id: p.id, text: recentLine(p) }));
}

export interface RecentDeps {
  /** Opens that session's results (the client asks the server for the report). */
  open(id: string): void;
}

export class RecentSessions {
  readonly root = el('div', 'pbRecent');
  private toggle: HTMLButtonElement;
  private list = el('ul', 'pbRecentList');
  private key = '';

  constructor(private deps: RecentDeps) {
    this.root.hidden = true;
    this.list.hidden = true;
    this.toggle = button('Recent sessions', () => this.setOpen(this.list.hidden), 'pbRecentBtn');
    this.toggle.setAttribute('aria-expanded', 'false');
    this.list.setAttribute('aria-label', 'Recent sessions');
    this.root.append(this.toggle, this.list);
  }

  get isOpen(): boolean {
    return !this.list.hidden;
  }

  /** Closes the list and puts focus back on the button when it was inside the list. */
  close() {
    const inside = this.list.contains(document.activeElement);
    this.setOpen(false);
    if (inside) this.toggle.focus();
  }

  /** Shows the button only while the room has a past session; the list is rebuilt only when it changed. */
  render(past: readonly PastSummary[]) {
    const lines = recentList(past);
    this.root.hidden = lines.length === 0;
    if (lines.length === 0) {
      this.setOpen(false);
      this.key = '';
      return;
    }
    const key = JSON.stringify(lines);
    if (key === this.key) return;
    this.key = key;
    this.list.replaceChildren(
      ...lines.map((l) => {
        const li = el('li');
        li.append(el('span', 'pbRecentText', l.text), button('Open', () => this.pick(l.id), '', `Open the session of ${l.text}`));
        return li;
      }),
    );
  }

  private pick(id: string) {
    this.setOpen(false);
    this.toggle.focus();
    this.deps.open(id);
  }

  private setOpen(open: boolean) {
    this.list.hidden = !open;
    this.toggle.setAttribute('aria-expanded', String(open));
    if (open) this.list.querySelector<HTMLElement>('button')?.focus();
  }
}
