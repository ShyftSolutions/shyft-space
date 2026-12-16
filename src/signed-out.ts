// The card for a sign-in that has ended or access that has changed (behind a company portal). It stands over the office in both
// views, takes focus, keeps keys from reaching the office behind it, and has one button that loads the page again: the portal
// does the signing in. The words are in portal-session.ts.
import { at } from './base';
import { CARD_TEXT, type CardKind } from './portal-session';

let card: HTMLElement | null = null;

/** Whether the card is up. After it, nothing in the page connects again. */
export const signedOutShown = (): boolean => card !== null;

const TITLE: Record<CardKind, string> = { 'signed-out': 'Signed out', 'no-access': 'Access changed' };

/**
 * Shows the card (once; the first reason stays). `beforeShow` runs first, whatever happens after: the page switches the camera,
 * the microphone and screen share off and lets go of held keys there, so the lights go out.
 */
export function showSignedOut(kind: CardKind, beforeShow?: () => void): void {
  if (card) return;
  try {
    beforeShow?.();
  } finally {
    build(kind);
  }
}

function build(kind: CardKind): void {
  document.exitPointerLock?.(); // First person: free the mouse
  // The mouse may be taken again by a click on the world; the card covers it, but a lock that comes anyway is let go at once.
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement) document.exitPointerLock?.();
  });

  const words = CARD_TEXT[kind];
  const root = document.createElement('div');
  root.id = 'signedOut';
  root.setAttribute('role', 'alertdialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-labelledby', 'signedOutTitle');
  root.setAttribute('aria-describedby', 'signedOutText');
  const box = document.createElement('div');
  box.className = 'card';
  const title = Object.assign(document.createElement('h1'), { id: 'signedOutTitle', textContent: TITLE[kind] });
  const text = Object.assign(document.createElement('p'), { id: 'signedOutText', textContent: words.text });
  const button = Object.assign(document.createElement('button'), { type: 'button', className: 'primary', textContent: words.button });
  button.addEventListener('click', () => location.assign(at('/')));
  box.append(title, text, button);
  root.append(box);

  // The office behind the card cannot be reached by keyboard, pointer or a screen reader.
  for (const el of Array.from(document.body.children)) if (el instanceof HTMLElement && el.tagName !== 'SCRIPT') el.inert = true;
  document.body.append(root);
  card = root;
  button.focus();

  // Keys never reach the office's own handlers (they listen on the window, after this). Enter and Space still press the button.
  for (const type of ['keydown', 'keyup', 'keypress'] as const) {
    window.addEventListener(type, (e) => {
      e.stopPropagation();
      if (type === 'keydown' && (e as KeyboardEvent).key === 'Tab') e.preventDefault(); // focus stays on the one button
    }, true);
  }
  document.addEventListener('focusin', (e) => {
    if (e.target !== button) button.focus();
  });
}
