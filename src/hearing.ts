// Who can hear you, for the top-down map. A pure rule over what the client already knows: it reads the shared
// conversation rules (talking range, private rooms, statuses) and never decides who is linked: the server does.
import { HYSTERESIS, lineOfSight, positionContext, TALK_RANGE, type OfficeInput } from '../shared/proximity';
import { blocksConversations } from '../shared/status';
import type { PlayerStatus } from '../shared/protocol';

/** The least a person needs for the rule: where they are and what their status is. */
export interface HearingPerson {
  id: string;
  x: number;
  y: number;
  /** Missing while someone is not yet connected (the join-screen backdrop): such a person is never counted. */
  status?: Pick<PlayerStatus, 'kind' | 'preset'>;
}

export type HearingState =
  | { kind: 'none' }
  | { kind: 'ring'; strength: 'faint' | 'strong'; radius: number }
  | { kind: 'room'; areaId: string };

/** Someone this close (tiles) on the open floor makes the circle appear, faintly. */
export const NEAR_RANGE = TALK_RANGE * 2;
/** The circle's radius in tiles: a little past the talking range, so someone at the link distance is drawn inside it. */
export const RING_RADIUS = TALK_RANGE + 0.5;
/** How long the circle takes to fade in or out, in ms. */
export const HEARING_FADE_MS = 200;

/** The most the circle grows to, in tiles: where the server still keeps a pair linked (talking range plus hysteresis), plus the margin. */
export const MAX_RING_RADIUS = TALK_RANGE + HYSTERESIS + 0.5;

const NONE: HearingState = { kind: 'none' };
const FAINT: HearingState = { kind: 'ring', strength: 'faint', radius: RING_RADIUS };
const STRONG: HearingState = { kind: 'ring', strength: 'strong', radius: RING_RADIUS };
const NO_LINKS: ReadonlySet<string> = new Set();
/** One state per room, so standing in a room allocates nothing per frame. */
const ROOMS = new Map<string, HearingState>();
const roomState = (areaId: string): HearingState => {
  let st = ROOMS.get(areaId);
  if (!st) ROOMS.set(areaId, (st = { kind: 'room', areaId }));
  return st;
};

/**
 * What the map shows about hearing for `me`. `linked` holds the ids of the people the server has me linked to in an
 * open-floor conversation: the ring is strong while there is at least one (it grows to hold the farthest, up to the
 * most the server keeps a link), so it never claims a conversation the server has not made (a wall between you).
 * Faint: another available person within `NEAR_RANGE` tiles on the open floor, in line of sight, and not linked.
 * In a private room: the room, while someone else who can talk is in it too. At a desk, alone, or not taking
 * conversations: nothing. A person without a status is never counted.
 */
export function hearingState(me: HearingPerson, others: readonly HearingPerson[], linked: ReadonlySet<string> = NO_LINKS, office: OfficeInput = {}): HearingState {
  if (!me.status || blocksConversations(me.status)) return NONE;
  const mine = positionContext(me.x, me.y, me.id, office);
  if (mine !== 'open' && !mine.startsWith('area:')) return NONE;
  const inRoom = mine !== 'open';
  let near = false;
  let strong = false;
  let reach = 0;
  for (const p of others) {
    if (p.id === me.id || !p.status || blocksConversations(p.status)) continue;
    if (inRoom) {
      if (positionContext(p.x, p.y, p.id, office) === mine) return roomState(mine.slice('area:'.length));
      continue;
    }
    const d = Math.hypot(p.x - me.x, p.y - me.y);
    if (linked.has(p.id)) {
      strong = true;
      if (d > reach) reach = d;
    } else if (!near && d <= NEAR_RANGE && positionContext(p.x, p.y, p.id, office) === 'open' && lineOfSight(me.x, me.y, p.x, p.y)) {
      near = true;
    }
  }
  if (strong) {
    const radius = Math.min(MAX_RING_RADIUS, Math.max(RING_RADIUS, reach + 0.5));
    return radius === RING_RADIUS ? STRONG : { kind: 'ring', strength: 'strong', radius };
  }
  return near ? FAINT : NONE;
}

/** Moves `value` toward `target` at a full 0..1 swing per `HEARING_FADE_MS`; never overshoots. */
export function easeToward(value: number, target: number, dtMs: number): number {
  const step = dtMs / HEARING_FADE_MS;
  return value < target ? Math.min(target, value + step) : Math.max(target, value - step);
}
