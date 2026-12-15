// What the Pointing board and its cue say and offer, from the view the server sent. Pure: the board and the cue only draw
// this. It reads the shared view rules (never a copy) and the person's own flags; the server still checks every op.
import { REFUSAL_TEXT, type Pid } from '../../shared/pointing';
import { type PointingView, viewIsHost, viewQueue, viewRotation } from '../../shared/pointing-view';
import type { EndedHere } from './client';

export type BannerKind =
  | 'not-listed'
  | 'no-session'
  | 'waiting'
  | 'ready'
  | 'turn-on-someone'
  | 'mine'
  | 'theirs'
  | 'all-off'
  | 'open-floor'
  | 'ended'
  | 'catching-up';

export type ControlId =
  | 'new'
  | 'start'
  | 'end'
  | 'discard'
  | 'skipTurn'
  | 'endTurn'
  | 'skipPerson'
  | 'makeHost'
  | 'stack'
  | 'skipTop'
  | 'samples'
  | 'import'
  | 'addTask'
  | 'deleteTask'
  | 'deleteTag';

export interface BoardModelInput {
  view: PointingView | null;
  /** My participant key; null until the server lists me. */
  me: Pid | null;
  /** Guests take part but never start or host a session (the server refuses `guest-host` too). */
  guest: boolean;
  /** An office admin: may End or Discard a session without being its host. */
  admin: boolean;
  catchingUp: boolean;
  /** A session ended in front of me: still inside the room ('in-room'), or read-only after the room closed ('left'). */
  endedHere: EndedHere | null;
  /** The ended session's results are the board (they carry their own New session button, so the header's goes). */
  resultsShown?: boolean;
}

export interface BoardModel {
  banner: { kind: BannerKind; text: string };
  /** The buttons to show. */
  controls: ReadonlySet<ControlId>;
  /** The state word on the cue. */
  cue: string;
}

const none: ReadonlySet<ControlId> = new Set();

export function boardModel(i: BoardModelInput): BoardModel {
  const { view, me } = i;
  const newSession: ReadonlySet<ControlId> = i.guest ? none : new Set<ControlId>(['new']);

  if (i.catchingUp) return { banner: { kind: 'catching-up', text: 'Catching up…' }, controls: none, cue: 'Catching up…' };
  // "Session ended" is said once, by the banner; the cue says what the board shows instead.
  const endedCue = i.resultsShown ? 'Results' : 'Ended';
  if (i.endedHere) {
    const header = i.endedHere === 'in-room' && !i.resultsShown ? newSession : none;
    return { banner: { kind: 'ended', text: 'Session ended' }, controls: header, cue: endedCue };
  }
  if (!view) {
    const text = i.guest ? `No session yet. ${REFUSAL_TEXT['guest-host']}` : 'No session yet. Press New session to start one.';
    return { banner: { kind: 'no-session', text }, controls: newSession, cue: 'No session yet' };
  }
  if (view.head.endedAt !== undefined) return { banner: { kind: 'ended', text: 'Session ended' }, controls: newSession, cue: endedCue };
  if (me === null || !view.participants.some((p) => p.pid === me)) {
    return { banner: { kind: 'not-listed', text: REFUSAL_TEXT['not-listed'] }, controls: none, cue: view.head.startedAt === undefined ? 'Waiting to start' : 'In session' };
  }

  const host = viewIsHost(view, me);
  const started = view.head.startedAt !== undefined;
  const controls = new Set<ControlId>(['addTask']);
  const nameOf = (pid: Pid | null) => view.participants.find((p) => p.pid === pid)?.name ?? 'Someone';
  let banner: BoardModel['banner'];

  if (!started) {
    const ready = viewRotation(view).length > 0;
    banner = host
      ? ready
        ? { kind: 'ready', text: 'Ready — press Start' }
        : { kind: 'turn-on-someone', text: 'Turn at least one person on to start' }
      : { kind: 'waiting', text: 'Waiting for the host to start' };
    if (host && ready) controls.add('start');
    if (host || i.admin) controls.add('discard');
  } else {
    const turn = view.head.turn;
    const open = viewQueue(view).length === 0;
    if (turn === null) banner = { kind: 'all-off', text: 'All participants are turned off — turn one back on to continue' };
    else if (open) banner = { kind: 'open-floor', text: 'Open floor — anyone can adjust placements' };
    else if (turn === me) banner = { kind: 'mine', text: 'Your turn — drop the top ticket into a column.' };
    else banner = { kind: 'theirs', text: `${nameOf(turn)} is pointing.` };
    if (turn !== null && turn === me) controls.add('endTurn');
    if (host && turn !== null && turn !== me) controls.add('skipTurn');
    if (host && !open) controls.add('skipTop');
    if (host || i.admin) controls.add('end');
  }
  if (host) for (const c of ['skipPerson', 'makeHost', 'stack', 'samples', 'import', 'deleteTask', 'deleteTag'] as const) controls.add(c);

  const turn = view.head.turn;
  const cue = !started ? 'Waiting to start' : turn === null ? 'Nobody is pointing' : turn === me ? 'You are pointing' : `${nameOf(turn)} is pointing`;
  return { banner, controls, cue };
}

