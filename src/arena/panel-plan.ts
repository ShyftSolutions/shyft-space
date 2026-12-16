// What the Arena panel and its banner show, decided without the DOM so it can be tested.
import type { ClientMsg, Phase } from '../../shared/protocol';

export const ARENA_OFF_TEXT = 'An admin has switched the Arena off.';
export const ARENA_INTRO_TEXT = 'Two teams, rounds, a shop between them. Everyone else in the office is left alone.';

export const QUAKE_HEAD = 'Quake';
export const QUAKE_NOTE = 'The classic shooter, on your own. Free levels from LibreQuake. Your call goes on while you play.';
export const QUAKE_BUTTON = 'Play alone';

type Op = Extract<ClientMsg, { t: 'arena' }>['op'];

export interface ArenaPanelInput {
  /** The office's Arena switch, as last told by the server. */
  enabled: boolean;
  /** The running match, if any; `score` is the ready-made score line. */
  match: { phase: Phase; host: string; round: number; score: string } | null;
  inMatch: boolean;
  isHost: boolean;
  playerCount: number;
  maxPlayers: number;
  minPlayers: number;
  /** Quake is set up on this server (/quake/index.json said so). Left out = not. */
  quakeInstalled?: boolean;
}

export interface ArenaPanelButton {
  label: string;
  op: Op;
  primary?: boolean;
  disabled?: boolean;
  title?: string;
  ask?: string;
}

export interface ArenaPanelPlan {
  /** Text lines shown above the buttons, in order. */
  notes: string[];
  buttons: ArenaPanelButton[];
  /** The team lists under the buttons (only for players). */
  showTeams: boolean;
  /** The banner's Join button for people watching a match. */
  bannerJoin: boolean;
  /** The Quake part under the match part, or null when it is not shown. */
  quake: { head: string; note: string; button: string } | null;
}

/** The Arena panel's lines and buttons. The Quake part is separate from the Arena switch and the match: it shows when installed and you are not in a match. */
export function arenaPanelPlan(i: ArenaPanelInput): ArenaPanelPlan {
  const plan = matchPlan(i);
  return { ...plan, quake: i.quakeInstalled && !i.inMatch ? { head: QUAKE_HEAD, note: QUAKE_NOTE, button: QUAKE_BUTTON } : null };
}

function matchPlan(i: ArenaPanelInput): Omit<ArenaPanelPlan, 'quake'> {
  const full = i.playerCount >= i.maxPlayers;
  const m = i.match;
  const bannerJoin = !!m && !i.inMatch && i.enabled && !full;
  if (!m) {
    return i.enabled
      ? { notes: [ARENA_INTRO_TEXT], buttons: [{ label: 'Start match', op: 'start', primary: true }], showTeams: false, bannerJoin }
      : { notes: [ARENA_OFF_TEXT], buttons: [], showTeams: false, bannerJoin };
  }
  const score = `${m.score} · ${m.phase === 'lobby' ? 'waiting to begin' : `round ${m.round}`}`;
  if (i.inMatch) {
    const buttons: ArenaPanelButton[] = [];
    if (i.isHost && m.phase === 'lobby') {
      const short = i.playerCount < i.minPlayers;
      buttons.push({ label: 'Begin', op: 'begin', primary: true, disabled: short, title: short ? `Needs ${i.minPlayers} or more players` : '' });
    }
    if (i.isHost) {
      buttons.push({ label: 'Reset', op: 'reset', disabled: m.phase === 'lobby', ask: 'Reset the match to round 1?' });
      buttons.push({ label: 'Stop', op: 'stop', ask: 'Stop the match for everyone?' });
    }
    buttons.push({ label: 'Leave', op: 'leave' });
    return { notes: [score], buttons, showTeams: true, bannerJoin };
  }
  if (!i.enabled) return { notes: [ARENA_OFF_TEXT, score], buttons: [], showTeams: false, bannerJoin };
  if (full) return { notes: [score, 'The match is full.'], buttons: [], showTeams: false, bannerJoin };
  return { notes: [score], buttons: [{ label: 'Join', op: 'join', primary: true }], showTeams: false, bannerJoin };
}

/** The Arena switch after a message: the last known value stays when the message carries none (old server, disconnect reset). */
export function nextEnabled(prev: boolean, msg: { enabled?: boolean }): boolean {
  return msg.enabled ?? prev;
}
