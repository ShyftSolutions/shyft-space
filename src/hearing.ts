// Who can hear you, for the top-down map. A pure rule over what the client already knows: it reads the shared
// conversation rules (talking range, private rooms, statuses) and never decides who is linked: the server does.
import { positionContext, TALK_RANGE, type OfficeInput } from '../shared/proximity';
import { blocksConversations } from '../shared/status';
import type { PlayerStatus } from '../shared/protocol';

/** The least a person needs for the rule: where they are and what their status is. */
export interface HearingPerson {
  id: string;
  x: number;
  y: number;
  status: Pick<PlayerStatus, 'kind' | 'preset'>;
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

const NONE: HearingState = { kind: 'none' };
const FAINT: HearingState = { kind: 'ring', strength: 'faint', radius: RING_RADIUS };
const STRONG: HearingState = { kind: 'ring', strength: 'strong', radius: RING_RADIUS };

/**
 * What the map shows about hearing for `me`. On the open floor: a ring while another available person is within
 * `NEAR_RANGE` tiles, strong once one is within `TALK_RANGE`. In a private room: the room, while someone else who can
 * talk is in it too. At a desk, alone, or not taking conversations: nothing. One pass over `others`, no allocation
 * apart from the room result.
 */
export function hearingState(me: HearingPerson, others: readonly HearingPerson[], office: OfficeInput = {}): HearingState {
  if (blocksConversations(me.status)) return NONE;
  const mine = positionContext(me.x, me.y, me.id, office);
  if (mine !== 'open' && !mine.startsWith('area:')) return NONE;
  const inRoom = mine !== 'open';
  let near = false;
  for (const p of others) {
    if (p.id === me.id || blocksConversations(p.status)) continue;
    if (inRoom) {
      if (positionContext(p.x, p.y, p.id, office) === mine) return { kind: 'room', areaId: mine.slice('area:'.length) };
      continue;
    }
    const d = Math.hypot(p.x - me.x, p.y - me.y);
    if (d > NEAR_RANGE || positionContext(p.x, p.y, p.id, office) !== 'open') continue;
    if (d <= TALK_RANGE) return STRONG;
    near = true;
  }
  return near ? FAINT : NONE;
}

/** Moves `value` toward `target` at a full 0..1 swing per `HEARING_FADE_MS`; never overshoots. */
export function easeToward(value: number, target: number, dtMs: number): number {
  const step = dtMs / HEARING_FADE_MS;
  return value < target ? Math.min(target, value + step) : Math.max(target, value - step);
}
