// The admin key leaves the address bar: it is read from `#admin=<token>` (the part after `#` is not sent to the
// server or written in a proxy log) or the older `?admin=<token>`, remembered for this tab only, and taken out of the
// address. The join message still carries it, so the server's rule is unchanged.

import { storageName } from './base';

export const ADMIN_KEY_ITEM = 'shyft.adminKey';

export interface AdminKeyRead {
  /** The key to join with, if there is one. */
  key: string | undefined;
  /** `location.search` without its `admin` part (unchanged when it had none). */
  cleanSearch: string;
  /** `location.hash` without its `admin` part (unchanged when it had none). */
  cleanHash: string;
  /** string: remember it; null: forget it; undefined: leave storage alone. */
  store: string | null | undefined;
}

/** Takes the `admin` parts out of the text after its first character (`?` or `#`), keeping the rest byte for byte. */
function withoutAdmin(text: string, prefix: '?' | '#'): { text: string; had: boolean } {
  const body = text.startsWith(prefix) ? text.slice(1) : text;
  const parts = body.split('&');
  const kept = parts.filter((p) => p.split('=')[0] !== 'admin');
  if (kept.length === parts.length) return { text, had: false };
  const rest = kept.join('&');
  return { text: rest === '' ? '' : prefix + rest, had: true };
}

export function adminKeyFrom(search: string, hash: string, stored: string | null): AdminKeyRead {
  const fromHash = new URLSearchParams(hash.replace(/^#/, '')).get('admin');
  const fromSearch = new URLSearchParams(search).get('admin');
  const s = withoutAdmin(search, '?');
  const h = withoutAdmin(hash, '#');
  const given = fromHash ?? fromSearch;
  if (given === null) {
    return { key: stored ? stored : undefined, cleanSearch: s.text, cleanHash: h.text, store: undefined };
  }
  if (given === '') return { key: undefined, cleanSearch: s.text, cleanHash: h.text, store: null };
  return { key: given, cleanSearch: s.text, cleanHash: h.text, store: given };
}

/** Reads the key from the address and this tab's storage, remembers or forgets it, and cleans the address. */
export function takeAdminKey(): string | undefined {
  let stored: string | null = null;
  try {
    stored = sessionStorage.getItem(storageName(ADMIN_KEY_ITEM));
  } catch {
    stored = null; // blocked storage counts as none
  }
  const r = adminKeyFrom(location.search, location.hash, stored);
  if (r.store !== undefined) {
    try {
      if (r.store === null) sessionStorage.removeItem(storageName(ADMIN_KEY_ITEM));
      else sessionStorage.setItem(storageName(ADMIN_KEY_ITEM), r.store);
    } catch {
      // not remembered for this tab; the key still works for this load
    }
  }
  if (r.cleanSearch !== location.search || r.cleanHash !== location.hash) {
    try {
      history.replaceState(history.state, '', location.pathname + r.cleanSearch + r.cleanHash);
    } catch {
      // leave the address as it is
    }
  }
  return r.key;
}
