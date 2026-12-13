import type { LinkKind } from '../shared/protocol';

// What a person's browser sends to each linked peer. The server decides the link kind; the sender follows it.
// Voice goes to every linked peer (an ambient neighbour hears it faintly); these two decide the rest.

/** The camera goes only to people in the same conversation, and only while the big-meeting video cap allows it. */
export const sendsCamera = (kind: LinkKind | undefined, videoAllowed: boolean): boolean => kind === 'conversation' && videoAllowed;

/** A screen share goes only to people in the same conversation. */
export const sendsScreen = (kind: LinkKind | undefined): boolean => kind === 'conversation';
