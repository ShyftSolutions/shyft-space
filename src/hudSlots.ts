// Who owns the page's shared spots (pure rules, no DOM; src/hudPanels.ts applies them).
// Side slot: one panel at a time at the top right (Status, Admin, Arena, Pets, the Keys card, Customize desk, build mode); opening one closes the other, like tabs.
// Customize desk and build mode hold the slot (unsaved edits), so other panels are refused
// with a short note until they are closed. Centre slot: the newest dialog on top, the older
// one hidden (not closed) until the newer one goes.

/** The z-index scale in src/style.css (`--z-<name>`), lowest first. */
export const Z_SCALE = ['world', 'overlay', 'side', 'centre', 'join', 'notice', 'full', 'tip'] as const;

export type SideId = 'status' | 'admin' | 'arena' | 'pets' | 'keys' | 'deskLook' | 'builder';
export type HeldId = 'deskLook' | 'builder';
export type CentreId = 'deskCard' | 'shop' | 'board' | 'reservations';

export interface SlotState {
  side: SideId | null;
  /** Open centre dialogs, oldest first; the last one shows. */
  centre: CentreId[];
}

export interface SlotPolicy {
  holds: readonly HeldId[];
}

export const DEFAULT_POLICY: SlotPolicy = { holds: ['deskLook', 'builder'] };
export const EMPTY_SLOTS: SlotState = { side: null, centre: [] };

const HOLD_NOTE: Record<HeldId, string> = {
  deskLook: 'Close Customize desk first',
  builder: 'Leave build mode first (B)',
};

export type OpenSideResult =
  | { ok: true; state: SlotState; close: SideId[] }
  | { ok: false; state: SlotState; close: SideId[]; reason: string };

function heldBy(state: SlotState, policy: SlotPolicy): HeldId | null {
  const side = state.side;
  if (side === 'deskLook' || side === 'builder') return policy.holds.includes(side) ? side : null;
  return null;
}

export function openSide(state: SlotState, id: SideId, policy: SlotPolicy = DEFAULT_POLICY): OpenSideResult {
  if (state.side === id) return { ok: true, state, close: [] };
  const held = heldBy(state, policy);
  if (held) return { ok: false, state, close: [], reason: HOLD_NOTE[held] };
  return { ok: true, state: { ...state, side: id }, close: state.side ? [state.side] : [] };
}

export function closeSide(state: SlotState, id: SideId): SlotState {
  return state.side === id ? { ...state, side: null } : state;
}

export function openCentre(state: SlotState, id: CentreId): SlotState {
  return { ...state, centre: [...state.centre.filter((c) => c !== id), id] };
}

export function closeCentre(state: SlotState, id: CentreId): SlotState {
  return state.centre.includes(id) ? { ...state, centre: state.centre.filter((c) => c !== id) } : state;
}

export function visibleCentre(state: SlotState): CentreId | null {
  return state.centre.length ? state.centre[state.centre.length - 1] : null;
}

export interface EscContext {
  /** Focus is in a text field (Esc blurs it, as before). */
  typing: boolean;
  penDown: boolean;
  largeShare: boolean;
  petMenu: boolean;
}

export type EscTarget =
  | { kind: 'blur' | 'pen' | 'share' | 'petMenu' }
  | { kind: 'centre'; id: CentreId }
  | { kind: 'side'; id: SideId }
  | null;

/** The centre dialog an Esc press closes: the newest one that is not the held scoreboard (K), else null. */
export function escCentre(state: SlotState): CentreId | null {
  for (let i = state.centre.length - 1; i >= 0; i--) {
    if (state.centre[i] !== 'board') return state.centre[i];
  }
  return null;
}

/**
 * What one Esc press closes. A centre dialog (desk card, shop) is on top of the large shared screen, so it goes first
 * (drawn over the call panel or not). The held scoreboard (K), build mode and Customize desk are never targets.
 */
export function escTarget(state: SlotState, ctx: EscContext): EscTarget {
  if (ctx.typing) return { kind: 'blur' };
  if (ctx.penDown) return { kind: 'pen' };
  if (ctx.petMenu) return { kind: 'petMenu' };
  const centre = escCentre(state);
  if (centre) return { kind: 'centre', id: centre };
  if (ctx.largeShare) return { kind: 'share' };
  const side = state.side;
  if (side && side !== 'builder' && side !== 'deskLook') return { kind: 'side', id: side };
  return null;
}

const OPENER: Record<SideId, string | null> = {
  status: 'statusBtn',
  admin: 'adminBtn',
  arena: 'arenaBtn',
  pets: 'petsBtn',
  keys: 'keysBtn',
  builder: 'buildBtn',
  deskLook: null, // opened from the desk cue or the call panel, which may be gone by then
};

/** The id of the button that opens a side panel (focus goes back there after Esc). */
export function focusTarget(id: SideId): string | null {
  return OPENER[id];
}

/**
 * The side panel the bar must close because its opener button is gone (the slim bar of a match, or no building right), or null. Build mode
 * and Customize desk are never named: they are held panels with their own exits (builder.buildingOff says "An admin turned building off",
 * a match ends build mode, Customize desk refuses the match), and closing them from here would end build mode without a word.
 */
export function sideWithoutOpener(owner: SideId | null, openerHidden: (buttonId: string) => boolean): SideId | null {
  if (!owner || owner === 'builder' || owner === 'deskLook') return null;
  const opener = focusTarget(owner);
  return opener && openerHidden(opener) ? owner : null;
}

/** Start match / Join with a held Customize desk would drop its unsaved changes: refuse. */
export function matchEntry(
  state: SlotState,
  policy: SlotPolicy = DEFAULT_POLICY,
): { ok: true } | { ok: false; reason: string } {
  if (state.side === 'deskLook' && policy.holds.includes('deskLook')) return { ok: false, reason: HOLD_NOTE.deskLook };
  return { ok: true };
}

// ---- The bar at the bottom: which buttons it holds (ui-redesign Q3) ---------------------------------------------------------

/** The element ids of the bar's buttons. */
export type BarButtonId =
  | 'statusBtn' | 'micBtn' | 'camBtn' | 'shareBtn' | 'chatBtn'
  | 'deskBtn' | 'characterBtn' | 'petsBtn' | 'arenaBtn' | 'reserveBtn'
  | 'buildBtn' | 'adminBtn' | 'keysBtn' | 'leaveMatchBtn';

export interface BarContext {
  /** Playing in an arena match (a watcher is not in the match: the watcher keeps the full bar). */
  inMatch: boolean;
  /** Hosts the arena match. */
  isHost: boolean;
  isAdmin: boolean;
  /** May use the office builder. */
  canBuild: boolean;
  /** The server has the Reservation board (RESERVATION_APPS is not `off`); without it there is no calendar button. */
  reservations: boolean;
}

/**
 * The bar's buttons in order, as groups (a thin line separates two groups; an empty group is never listed). The full bar is: you (status) |
 * mic, camera, share | chat | desk, character, pets, arena | build (if the member may), admin (admins), keys. In a match the bar is slim
 * (Q3): mic, camera | Leave match, and Arena for the host | keys. The page shows exactly these (`hidden` on the rest); the 1024-wide check
 * is `barWidth` in src/hudLayout.ts.
 */
export function barButtons(ctx: BarContext): BarButtonId[][] {
  if (ctx.inMatch) {
    return [['micBtn', 'camBtn'], ['leaveMatchBtn', ...(ctx.isHost ? (['arenaBtn'] as const) : [])], ['keysBtn']];
  }
  return [
    ['statusBtn'],
    ['micBtn', 'camBtn', 'shareBtn'],
    ['chatBtn'],
    ['deskBtn', 'characterBtn', 'petsBtn', 'arenaBtn', ...(ctx.reservations ? (['reserveBtn'] as const) : [])],
    [...(ctx.canBuild ? (['buildBtn'] as const) : []), ...(ctx.isAdmin ? (['adminBtn'] as const) : []), 'keysBtn'],
  ];
}
