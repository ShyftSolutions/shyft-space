// Two tabs of the same person must not ring twice. A claim on a Web Lock (`ifAvailable`) is atomic across tabs, so exactly one
// tab wins a given name for a short while. Without Web Locks every tab decides alone; the notification `tag` still collapses
// the desktop notices.

/** The part of `navigator.locks` this module uses. */
export interface LockManagerLike {
  request(
    name: string,
    options: { ifAvailable: boolean },
    callback: (lock: unknown) => Promise<unknown> | unknown,
  ): Promise<unknown>;
}

export interface CrossTab {
  /** True when this tab may act on `name` now. A granted claim is held for `holdMs`, so other tabs get false meanwhile. */
  claim(name: string, holdMs: number): Promise<boolean>;
}

export function createCrossTab(
  locks: LockManagerLike | undefined,
  later: (fn: () => void, ms: number) => unknown = (fn, ms) => setTimeout(fn, ms),
): CrossTab {
  return {
    claim(name, holdMs) {
      if (!locks) return Promise.resolve(true);
      return new Promise<boolean>((resolve) => {
        try {
          const done = locks.request('shyft.reach:' + name, { ifAvailable: true }, (lock) => {
            if (!lock) {
              resolve(false);
              return undefined;
            }
            resolve(true);
            return new Promise<void>((release) => later(release, holdMs));
          });
          // A failing lock manager must never silence the alert.
          Promise.resolve(done).catch(() => resolve(true));
        } catch {
          resolve(true);
        }
      });
    },
  };
}
