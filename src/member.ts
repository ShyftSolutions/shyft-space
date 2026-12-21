// Who this browser is: the member id and the profile saved on this device. Kept apart from the join card so a page that
// only needs the id (the reservation board page) does not load the character art with it.
import type { AvatarChoice, Look } from '../shared/protocol';
import { isUuid } from '../shared/member';
import { oidc, portal } from './base';
import { readLocal, writeLocal } from './storage';

const STORAGE_KEY = 'shyft-office:profile';
const MEMBER_KEY = 'shyft-office:member';

export interface Profile {
  name: string;
  look: Look;
  avatar: AvatarChoice;
}

let memberId: string | undefined;

/**
 * A fresh random v4 UUID. `crypto.randomUUID` only exists in secure contexts (https or localhost), so on plain http at a LAN
 * address it is missing; build the same thing from `getRandomValues`, which is available everywhere.
 */
export function newMemberUuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; // version 4
  b[8] = (b[8] & 0x3f) | 0x80; // variant 10xx
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * A random id that stays the same in this browser, so desk claims and the saved character survive reloads. Where storage is
 * blocked it still stays the same for this page, so the player and the join message agree on who you are.
 */
export function getMemberId(): string {
  if (memberId) return memberId;
  // Behind a portal, or where people sign in at a provider, the id comes from the account (useMemberId); nothing is stored.
  if (portal || oidc) return (memberId = newMemberUuid());
  memberId = readLocal(MEMBER_KEY) || newMemberUuid();
  writeLocal(MEMBER_KEY, memberId);
  return memberId;
}

/** Behind a portal or a provider: the id the account gave, used for this visit only and not stored. */
export function useMemberId(id: string): void {
  memberId = id;
}

/**
 * The profile saved on this device. Where people sign in at a provider it belongs to the account that saved it (`account`, kept
 * beside it and never handed on): another account's is ignored whole, name and look; one saved before sign-in came has none and
 * counts for whoever comes first. Everywhere else it is read as it always was.
 */
export function loadProfile(): Partial<Profile> | null {
  let raw: (Partial<Profile> & { account?: unknown }) | null;
  try {
    raw = JSON.parse(readLocal(STORAGE_KEY) ?? 'null');
  } catch {
    return null; // a damaged entry: start fresh
  }
  if (!oidc || raw === null || typeof raw !== 'object') return raw;
  const { account, ...rest } = raw;
  return account === undefined || account === getMemberId() ? rest : null;
}

/** In a private window the profile just isn't remembered. Where people sign in at a provider, the account is kept beside it. */
export const saveProfile = (p: Profile) => writeLocal(STORAGE_KEY, JSON.stringify(oidc ? { ...p, account: getMemberId() } : p));

/**
 * What the board page says as its first message with sign-in off: the member id and name this device saved when it joined the
 * office, or null (view only). Read only: it never makes or stores an id, and the name is the saved one, not typed here.
 */
export function savedBoardHello(): { memberId: string; name: string } | null {
  const id = readLocal(MEMBER_KEY);
  if (!isUuid(id)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readLocal(STORAGE_KEY) ?? 'null');
  } catch {
    return null; // a damaged entry: no name
  }
  const name = raw !== null && typeof raw === 'object' ? (raw as { name?: unknown }).name : undefined; // as: a saved profile is plain JSON, checked just below
  const clean = typeof name === 'string' ? name.trim().slice(0, 24) : '';
  return clean ? { memberId: id.toLowerCase(), name: clean } : null;
}
