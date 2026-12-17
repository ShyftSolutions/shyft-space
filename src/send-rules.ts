import type { LinkKind } from '../shared/protocol';

// What a person's browser sends to each linked peer. The server decides the link kind; the sender follows it.
// Voice goes to every linked peer (an ambient neighbour hears it faintly); these decide the rest.

/** The camera goes only to people in the same conversation, and only while the big-meeting video cap allows it. */
export const sendsCamera = (kind: LinkKind | undefined, videoAllowed: boolean): boolean => kind === 'conversation' && videoAllowed;

/** A screen share goes only to people in the same conversation. */
export const sendsScreen = (kind: LinkKind | undefined): boolean => kind === 'conversation';

/** Voice is sent twice (so a lost packet is patched) in groups of at most this many people, counting yourself (user ruling: up to 8). */
export const MAX_TWICE_PEOPLE = 8;

/** Voice goes twice only inside a conversation of up to MAX_TWICE_PEOPLE; a pod neighbour who overhears gets it once. */
export const voiceTwice = (kind: LinkKind | undefined, people: number): boolean => kind === 'conversation' && people <= MAX_TWICE_PEOPLE;
