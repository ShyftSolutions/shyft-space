// The reservation board's own page (reservations.html): the board and nothing else of the office. It opens the same /ws as the office but
// says `board` instead of `join`, so the server keeps it out of the people list and sends it only the board (clock, who it books as, the
// bookings and their changes). It never loads the world, the avatars, the calls or the join card: no camera, no microphone, nothing to draw.
// Behind a portal or with a provider the sign-in says who books (the page sends no name); with sign-in off the member id and name this
// device saved when it joined the office are sent, and a device that never joined can look but not book.
import '../style.css';
import type { ClientMsg, ServerMsg } from '../../shared/protocol';
import { oidc, portal } from '../base';
import { savedBoardHello } from '../member';
import { Net } from '../net';
import { openOidcSession } from '../oidc-client';
import { openPortalSession } from '../portal-client';
import { showSignedOut } from '../signed-out';
import { ReservationClient } from './client';
import { ReservationPanel, pageLine } from './panel';

/** A page that was hidden this long may have a quietly dead socket (a laptop that slept): it reconnects for a fresh list when shown. */
const STALE_AFTER_MS = 60_000;
const HOME = '/reservations';

const line = document.getElementById('pageLine');
const root = document.getElementById('reservePanel');
if (!line || !root) throw new Error('reservations.html is missing #pageLine or #reservePanel');

const net = new Net();
let welcomed = false;
let clockOffset = 0;
let memberId = '';
let guest = false;
let reconnecting = false;
let notice: string | null = null;
let noticeTimer: ReturnType<typeof setTimeout> | undefined;

const client = new ReservationClient({ send: (m) => net.send(m), now: () => Date.now() + clockOffset });
const panel = new ReservationPanel(root, { client, memberId: () => memberId, page: true, welcomed: () => welcomed });
client.onChange = () => panel.refresh();

function showLine(): void {
  const text = pageLine({ reconnecting, notice, guest });
  line!.textContent = text ?? '';
  line!.hidden = text === null;
}

/** A notice from the sign-in ("your sign-in ends soon") shows on the line for as long as it asks, then goes. */
function setNotice(text: string, ttlMs: number): void {
  notice = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    notice = null;
    showLine();
  }, ttlMs);
  showLine();
}

function onMessage(msg: ServerMsg): void {
  switch (msg.t) {
    case 'boardWelcome':
      clockOffset = msg.now - Date.now();
      memberId = msg.memberId ?? '';
      guest = msg.memberId === null && msg.reservations !== undefined;
      welcomed = true;
      reconnecting = false;
      client.fromWelcome(msg.reservations); // the panel follows: the board, or "turned off"
      showLine();
      return;
    case 'reservation':
      client.onBooking(msg.booking);
      return;
    case 'reservationsGone':
      client.onGone(msg.ids);
      return;
    case 'reserveResult':
      client.onResult(msg);
      return;
    default:
      return; // a board page is sent nothing else
  }
}

async function start(): Promise<void> {
  // The page waits for the sign-in's answer before it connects, as the office does before its join card. Its "Connecting…" is the board's
  // own line (panel.ts), so the sign-in has no waiting line of its own here.
  const deps = {
    notice: (text: string, opts: { ttlMs: number }) => setNotice(text, opts.ttlMs),
    home: HOME,
    waitLine: () => {},
  };
  const portalSession = openPortalSession({ ...deps, card: (card, before) => showSignedOut(card, before, HOME) });
  // `plain`: this page has no call to go back to, so it leaves the office tab's "back to your call" mark alone.
  const oidcSession = portalSession ? null : openOidcSession({ ...deps, plain: true, card: (card, before) => showSignedOut(card, before, HOME) });
  const session = portalSession ?? oidcSession;
  await session?.start();

  net.onMessage = onMessage;
  net.onStatus = (online) => {
    if (online) return; // the welcome that follows clears "Reconnecting…"
    client.onDisconnect(); // what was asked will never be answered
    reconnecting = welcomed; // before the first welcome the board itself says "Connecting…"
    showLine();
  };
  session?.attach(net, () => {}); // after onStatus: without it a 4401 never shows the card

  // With a sign-in the account says who books; with it off the hello carries what this device saved, and none means look only.
  const hello: ClientMsg = { t: 'board', ...(portal || oidc ? {} : savedBoardHello() ?? {}) };
  net.connect(hello);

  // The browser knows before the socket does: the network is gone or back, the page wakes from sleep.
  window.addEventListener('offline', () => net.drop());
  window.addEventListener('online', () => net.checkNow());
  let hiddenAt: number | null = null;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      return;
    }
    const wasHiddenFor = hiddenAt === null ? 0 : Date.now() - hiddenAt;
    hiddenAt = null;
    if (wasHiddenFor > STALE_AFTER_MS) net.drop(); // a fresh welcome replaces a list that may be old
    net.checkNow();
  });
}

void start();
