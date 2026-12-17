// This device's localStorage, made safe: a private window or blocked site data can make every access throw, and nothing here
// is worth failing over. Callers just lose the remembered value. Every name goes through `storageName()`: today's name at the
// root of a site, prefixed behind a portal (where other apps share the address and so the storage).
import { storageName } from './base';

/** What callers may do with the device's storage; names are given bare and kept under `storageName()`. */
export type DeviceStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The device's storage, when the browser lets us have it. */
export function deviceStorage(): DeviceStore | undefined {
  try {
    if (typeof localStorage === 'undefined') return undefined;
    const raw = localStorage;
    return {
      getItem: (key) => raw.getItem(storageName(key)),
      setItem: (key, value) => raw.setItem(storageName(key), value),
      removeItem: (key) => raw.removeItem(storageName(key)),
    };
  } catch {
    return undefined;
  }
}

/** The stored value, or null when there is none or storage is unavailable. */
export function readLocal(key: string): string | null {
  try {
    return deviceStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** Stores a value; null removes it. Silently does nothing when storage is unavailable. */
export function writeLocal(key: string, value: string | null): void {
  try {
    const s = deviceStorage();
    if (value === null) s?.removeItem(key);
    else s?.setItem(key, value);
  } catch {
    /* not remembered this time */
  }
}
