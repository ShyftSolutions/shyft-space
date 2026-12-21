// The card for a sign-in that has ended or access that has changed (behind a company portal). It stands over the office in both
// views, takes focus, keeps keys from reaching the office behind it, and has one button that loads the page again: the portal
// does the signing in. The words are in portal-session.ts. A visit that signs in at a provider brings its own words (oidc-way.ts),
// each with the address its one button goes to.
import { at } from './base';
import type { CardWords } from './oidc-way';
import { CARD_TEXT, type CardKind } from './portal-session';

let card: HTMLElement | null = null;

/** Whether the card is up. After it, nothing in the page connects again. */
export const signedOutShown = (): boolean => card !== null;

const TITLE: Record<CardKind, string> = { 'signed-out': 'Signed out', 'no-access': 'Access changed' };

/**
 * The portal's cards: their words from portal-session.ts, an alert dialog, and a button that loads the page again at `home` (the
 * office, or the page that asked: the reservation board page). A card that brings its own address keeps it.
 */
function wordsOf(card: CardKind | CardWords, home: string): CardWords {
  if (typeof card !== 'string') return card;
  return { title: TITLE[card], text: CARD_TEXT[card].text, button: CARD_TEXT[card].button, href: home, role: 'alertdialog' };
}

/**
 * Shows the card (once; the first reason stays). `beforeShow` runs first, whatever happens after: the page switches the camera,
 * the microphone and screen share off and lets go of held keys there, so the lights go out. `home` is where the portal card's button
 * goes (default the office).
 */
export function showSignedOut(kind: CardKind | CardWords, beforeShow?: () => void, home = '/'): void {
  if (card) return;
  try {
    beforeShow?.();
  } finally {
    build(wordsOf(kind, home));
  }
}

function build(words: CardWords): void {
  document.exitPointerLock?.(); // First person: free the mouse
  // The mouse may be taken again by a click on the world; the card covers it, but a lock that comes anyway is let go at once.
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement) document.exitPointerLock?.();
  });

  const root = document.createElement('div');
  root.id = 'signedOut';
  root.setAttribute('role', words.role);
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-labelledby', 'signedOutTitle');
  root.setAttribute('aria-describedby', 'signedOutText');
  const box = document.createElement('div');
  box.className = 'card';
  const title = Object.assign(document.createElement('h1'), { id: 'signedOutTitle', textContent: words.title });
  const text = Object.assign(document.createElement('p'), { id: 'signedOutText', textContent: words.text });
  const button = Object.assign(document.createElement('button'), { type: 'button', className: 'primary', textContent: words.button });
  button.addEventListener('click', () => location.assign(at(words.href)));
  box.append(title, text, button);
  root.append(box);

  // The office behind the card cannot be reached by keyboard, pointer or a screen reader.
  for (const el of Array.from(document.body.children)) if (el instanceof HTMLElement && el.tagName !== 'SCRIPT') el.inert = true;
  document.body.append(root);
  card = root;
  // Most cards put the first focus on the button. One (back to the call) puts it on the box, so a stray Enter does nothing; Tab then
  // moves to the button.
  const onBox = words.focus === 'box';
  if (onBox) box.setAttribute('tabindex', '-1');
  (onBox ? box : button).focus();

  // Keys never reach the office's own handlers (they listen on the window, after this). Enter and Space still press the button.
  for (const type of ['keydown', 'keyup', 'keypress'] as const) {
    window.addEventListener(type, (e) => {
      e.stopPropagation();
      if (type === 'keydown' && !onBox && (e as KeyboardEvent).key === 'Tab') e.preventDefault(); // focus stays on the one button
    }, true);
  }
  document.addEventListener('focusin', (e) => {
    if (e.target !== button && !(onBox && e.target === box)) button.focus();
  });
}
