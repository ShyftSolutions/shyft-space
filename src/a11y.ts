/** The part of an element these helpers use: a real element fits, and so does a plain object in a test. */
export interface Markable {
  classList: { toggle(name: string, force?: boolean): boolean };
  setAttribute(name: string, value: string): void;
}

/** Marks a choice or a switch as on or off for the eye (the `on` class) and for a screen reader (aria-pressed) in one step. */
export function markOn(el: Markable, on: boolean): void {
  el.classList.toggle('on', on);
  el.setAttribute('aria-pressed', String(on));
}

/** The same for the microphone and camera buttons, which carry the `off` class while they are off. */
export function markDevice(el: Markable, on: boolean): void {
  el.classList.toggle('off', !on);
  el.setAttribute('aria-pressed', String(on));
}
