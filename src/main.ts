import './style.css';
import { MAP_H, MAP_W, SPAWN, bodyBlocked, moveWithCollision, areaAt, areaById, deskAt, getWorld, onWorldChange } from '../shared/map';
import { walkRules, type WalkContext } from '../shared/path';
import { RUN_MULT, WALK_SPEED } from '../shared/movement';
import type {
  AvatarChoice, ChatScope, ClientMsg, ConversationInfo, ItemInfo, Link, PlayerState, PlayerStatus, ServerMsg, ViewMode,
} from '../shared/protocol';
import { awayText, devicesOff, expireStatus, statusIcon, statusId, statusLabel, timeLeftText } from '../shared/status';
import { CATALOG } from '../shared/wardrobe';
import { loadAvatar, makeAvatar } from './art';
import { Builder } from './builder/builder';
import { stepCarts } from './cart';
import { CartDriver, ShiftTap, cartKeys, holdTogglesCart, shiftFocusFree } from './cart-drive';
import { callDebugOn, startCallDebug } from './call-debug';
import { chatIdle } from './chat-fade';
import { CallPanel, ShareButton, type ShareControl, type TileInfo } from './callPanel';
import { changeCharacter, getMemberId, newMemberUuid, showJoinScreen, useMemberId } from './join';
import {
  CHAT_HOLD_KEY, NEARBY_REFUSED, NOBODY_NEAR_TEXT, NO_DRAFT, SentNearby,
  chatEnter, chatTarget, conversationStarted, draftTyped, linkState, switchPressed, switchView, type ChatPlace, type ChatTo,
} from './chat-target';
import { presenceLine } from './presence-lines';
import { OfficeCover } from './office-cover';
import { SendGate, afterWelcomeFlow, welcomeFlow } from './send-gate';
import { MeshTransport, shareScreen, shouldShowDeviceLine, type DeviceLineShown } from './media';
import { InkStore } from './inkModel';
import { ShareStage, shareFullControl, shareTooFar, stagePlan, type StageItem } from './shareStage';
import {
  areaLabel, areaOccupants, blocked, closeDeskCard, refreshDeskCard, deskOwnerName, deskOwners, myDeskId, deskTitle, showDeskCue, notice, senderLeft, dropNotice, dropRings, deskCardOpen, deskMarkers, deskTags, facedDesk, initOfficeUi, onNotify,
  isPeopleOpen, onSprites, onWelcome, openDeskCard, predictEntry, setAdminState, setBuilding, setOffice, setPeopleOpen, setPlaceChip, showDeskHint, updateArea, walkToMyDesk,
  noticeShown, officeSnapshot, onOfficeChange,
} from './office-ui';
import { initReach } from './reach';
import { initReachUi, offerCard } from './reach-ui';
import { SpeakingReport } from './speaking-report';
import { WalkTo, turnToward, turnsView, type WalkCancel, type WalkEndReason } from './walk-to';
import { Net } from './net';
import { createStatusDevices } from './status-devices';
import { RejoinQuiet } from './rejoin';
import { ConnectionNews } from './connection-news';
import { session } from './session';
import { Renderer2D, clearNameTagWidths, drawBubble, drawNameTag, drawWhyNot, whyNotText, type Arena2D } from './render2d';
import { Raycaster, type Fx3D } from './render3d';
import { defaultZoom, rescale, stepZoom } from './scale';
import { handleSocialNotify, initStatus, refreshStatusUi, statusPrefs } from './status';
import { applyVoiceVolumes } from './voice-volume';
import { MOVING_SPEED, SEND_GAP_MS, createMotion, pushSample, sampleAt, shownTime, steadyClock, type MotionOut } from './remote-motion';
import type { Player } from './types';
import { statusBadge } from './status-badge';
import { createPeopleList, faceKey } from './people-list';
import { updateCustomObjects } from './custom-objects';
import { deskCueText, deskPresenceNow, roomViewNow } from './desk-presence';
import { icon, type IconName } from './icons';
import { canJump } from '../shared/jump';
import { stepSeating } from './seating';
import { panelPlan } from '../shared/desk-presence';
import { syncItems, onItemsChanged } from './items-client';
import { Studio } from './studio/studio';
import { onHelperStatus, setHelperStatus } from './studio/helper-ui';
import { deskLooks, loadLayout, recompile, setDeskLooks } from './world-client';
import { CART_LOOK, easeIntoCart, mouseLook, readInvert, writeInvert } from './look';
import { ArenaClient, TEAM_COLOR } from './arena/client';
import { ArenaHud } from './arena/hud';
import { ArenaBoard } from './arena/board';
import { ArenaShop } from './arena/shop';
import { ArenaPanel } from './arena/panel';
import { playArenaSound } from './arena/sound';
import { MatchMouse, type MouseMove } from './arena/mouse';
import { QuakeAvailability } from './quake/files';
import { officeKeysQuiet } from './quake/keys';
import { QuakeView } from './quake/view';
import { JamCard } from './jam/card';
import { hudPanels } from './hudPanels';
import { barButtons, sideWithoutOpener, type BarButtonId } from './hudSlots';
import { HUD_GAP, MINIMAP_FRAME, MINIMAP_SCALE, cameraKey, canvasBoxes, createMeasureGate, jamCardSide } from './hudLayout';
import { initHudZones, scheduleHudLayout } from './hudZones';
import { keyTarget, viewSwitchKey, type HudFocus } from './hudKeys';
import { ReservationPanel } from './reservations/panel';
import { ReservationClient } from './reservations/client';
import { MAX_SHARES_NOTE,
  KEYS_SEEN_KEY, KEYS_SEEN_VALUE, chatBadgeDelta, chatBadgeText, chatButtonLabel, deviceBlockedReason, deviceButtonLabel, deviceHelpNeedsNotice, hintPriority, keysCardFirstShow, keysCardRows, firstFew, shareUnavailable, type ChatLineKind,
} from './hudText';
import { JamClient } from './jam/client';
import { Ducker, Mixer } from './jam/mixer';
import { JamPlayer } from './jam/player';
import { Station } from './jam/station';
import { PointingClient } from './pointing/client';
import { PointingBoard, PointingCue } from './pointing/board';
import { boardKey } from './pointing/keys';
import { boardEscapeStep } from './pointing/cover';
import { isGuestId } from './pointing/guest';
import { DeskLookPanel } from './desk-look/panel';
import { setSeason } from './surfaces';
import { extraLight } from './light';
import { markDevice, markOn } from './a11y';
import { PetsClient } from './pets';
import { PERF_KEY, createPerfHud, perfDecision } from './perf-hud';
import { takeAdminKey } from './admin-key';
import { openOidcSession, type OidcSession } from './oidc-client';
import { openPortalSession } from './portal-client';
import { showSignedOut, signedOutShown } from './signed-out';
import { askAgain, signInInNewTab, watchAnswers } from './signed-out-answers';
import { readLocal, writeLocal } from './storage';
import { PetsPanel } from './pets-panel';
import { drawMoodMark, drawPressX, drawReaction } from './pets-art';
import { deviceHelp, postDeviceHelp } from './deviceHelp';

// Art checks in tools/e2e read the avatar painter from the page.
if (location.search.includes('arthash')) (window as unknown as { __shyftArt: unknown }).__shyftArt = { makeAvatar, CATALOG };

// The UI sweep (tools/e2e/ui-sweep.mjs) reads what the canvas draws under the page: the top-down room label (the small map is a page element).
// Only with ?uicheck; without it nothing is published.
if (location.search.includes('uicheck')) {
  (window as unknown as { __shyftUi: { canvasBoxes: () => unknown } }).__shyftUi = {
    canvasBoxes: () => canvasBoxes(mode, renderer2d.mapLabelBox),
  };
}

const TURN_SPEED = 2.6; // radians per second
const MOUSE_SENS = 0.0028;
/** First person turns to face the way a Go to walk goes, but not for this long after the mouse was used. */
const AUTO_TURN_PAUSE_MS = 1500;
let lastMouseLookAt = -Infinity;
let lastPitchAt = 0; // the frame clock at the last first-person frame
let pitch = 0; // how far the view is tilted up (+) or down (-); only ever in this browser, level whenever first person opens
let invertLook = readInvert();
const NEARBY_RADIUS = 4;
const BUBBLE_MS = 6000;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('game');
const ctx = canvas.getContext('2d')!;
const chatInput = $<HTMLInputElement>('chatInput');
const chatLog = $('chatLog');
const chatBox = $('chat');
const chatBtn = $<HTMLButtonElement>('chatBtn');
/** The chat is open (the whole log and the input) or closed (the last two lines, clipped): it starts closed (ui-redesign Q6). */
let chatOpen = false;
/** How the open chat was opened: with the keyboard on the Chat button (Esc then gives the focus back to it) or any other way (Esc gives the keys to the game). */
let chatOpener: 'button-key' | 'other' = 'other';
/** When the chat last saw a new line, a key, a hover or a focus (src/chat-fade.ts decides what that means for it). */
let chatTouched = performance.now();
let chatHovered = false;
/** Lines from other people that came in while the chat was closed. */
let chatUnread = 0;
const chatBadgeEl = Object.assign(document.createElement('span'), { className: 'badge', hidden: true });
chatBadgeEl.setAttribute('aria-hidden', 'true'); // the count is in the button's name
const minimapEl = $<HTMLCanvasElement>('minimap');
const minimapCtx = minimapEl.getContext('2d')!;

const renderer2d = new Renderer2D();
const raycaster = new Raycaster();
// First person: the raycaster's small picture is its own canvas under #game, stretched by CSS with no smoothing (see style.css). #game
// then carries only what is drawn over it (name tags, minimap, effects) and the pointer events, so the picture is never redrawn into
// a device-pixel canvas. Hidden in the top-down view.
const view3d = raycaster.canvas;
view3d.id = 'view3d';
view3d.hidden = true;
view3d.setAttribute('aria-hidden', 'true');
canvas.before(view3d);
const buildBtn = $<HTMLButtonElement>('buildBtn');
const net = new Net();
const media = new MeshTransport();
const callPanel = new CallPanel($('callPanel'), (which) => toggleDevice(which), () => toggleShare(), (open) => setSelfLarge(open));
const shareButton = new ShareButton($<HTMLButtonElement>('shareBtn'), () => toggleShare());
const shareStage = new ShareStage($('shareStage'));
const studio = new Studio({
  notice: (text) => notice(text, { key: 'studio', ttlMs: 3000 }),
  onItemChanged: (id) => builder.itemSaved(id),
  isAdmin: () => session.isAdmin,
});
const builder = new Builder({
  openStudio: (seed) => void studio.open(seed),
  canvas,
  renderer: renderer2d,
  panel: $('builderPanel'),
  notice: (text, ttlMs = 3000) => notice(text, { key: 'builder', ttlMs }),
  here: () => ({ x: me.x, y: me.y }),
  claimedDesks: () => Object.keys(deskOwners()),
  looks: () => deskLooks,
  decoratedBy: (x, y) => {
    const desk = getWorld().desks.find((d) => d.tiles.some((t) => t.x === x && t.y === y));
    return desk && deskLooks[desk.id] ? (deskOwnerName(desk.id) ?? null) : null;
  },
  onClose: () => {
    renderer2d.setWorld(getWorld());
    buildBtn.classList.remove('on');
  },
});
onItemsChanged(() => { builder.refreshPanel(); studio.refreshBar(); });
onHelperStatus(() => studio.refresh());
// Jam Rooms: the card, the music and the shared player. All of it stays idle until the server says we are inside one.
const jamMixer = new Mixer();
const jamCard = new JamCard($('jamCard'), jamMixer, (m) => net.send(m));
const jamClient = new JamClient({ send: (m) => net.send(m), mixer: jamMixer, station: new Station(jamMixer), player: new JamPlayer(jamCard.playerHost) });
jamCard.bind(jamClient);
jamClient.onChange = () => jamCard.render();
// Pointing Rooms: the board and the cue stay hidden until the server says we are inside one. The server decides everything.
const pointingClient = new PointingClient({ send: (m) => net.send(m), now: () => officeNow() });
const pointingBoard: PointingBoard = new PointingBoard($('pointingBoard'), pointingClient, {
  guest: () => isGuestId(me.memberId), // same test as the server (not a UUID); the server still refuses a guest host; only this boolean reaches the board
  admin: () => session.isAdmin,
  avatarOf: (id) => (id === me.id ? me : others.get(id))?.avatar.frames.down[0], // the character the call panel draws
  callPanel: $('callPanel'),
  topLine: [$('placeChip'), document.querySelector<HTMLElement>('[data-hud-zone="pills"]')!], // the board starts under them (a zone of the page's own markup)
  viewSwitch: $('viewToggle'), // the view switch and the small map are never under the board
  minimap: $('minimap'),
  side: document.querySelector<HTMLElement>('[data-hud-zone="side"]')!, // a zone of the page's own markup: the board ends left of the open side panel
  share: shareStage, // a running share is docked beside the board (or folded to its chip): Show and Hide are the board's (src/pointing/board.ts)
  notice: (text) => notice(text, { key: 'pointing-import', ttlMs: 4000 }),
  // What the board may cover: whichever of these it really sits on gets no key or Tab while it is open. The bar, the view switch, the small map,
  // the call panel and the notices are never under it (src/pointing/layout.ts), so they stay usable.
  covered: () => ['people', 'chat', 'keysCard', 'game', 'jamCard', 'pointingCue'].map((id) => $(id)),
  raised: () => (chatOpen ? [chatBox] : []), // an opened chat lies over the board (src/style.css) and keeps its keys
  onOpenChange: (open) => {
    if (open) {
      keys.clear(); // held keys stop at once
      stopCart(); // rolling on could carry you out of the room, and out of its call
      document.exitPointerLock?.();
    }
    shareStage.setFolded(open); // a running share folds to one bar line in the call panel
    callPanel.setCompact(open); // and the call panel shrinks to one row of small tiles
    pointingCue.render();
    updateLockHint(); // closing in first person shows "Click to look around" again
  },
});
const pointingCue = new PointingCue($('pointingCue'), pointingBoard, pointingClient);
hudPanels.onSideChange(() => pointingBoard.place()); // the board narrows while a side panel is open and widens when it closes (src/pointing/layout.ts)
pointingClient.onChange = (kind) => {
  pointingBoard.onClientChange(kind);
  pointingCue.render();
};
// Pets and plants (feature 014): what exists, where each pet is, looking after them, and the 🐾 panel.
const officeNow = () => Date.now() + session.clockOffset;
// The Reservation board's bookings come from the server (welcome, then each change); the server judges every book and cancel.
const reservationClient = new ReservationClient({ send: (m) => net.send(m), now: officeNow });
const pets: PetsClient = new PetsClient({
  send: (m) => net.send(m),
  me: () => me,
  player: (id) => (id === me.id ? me : others.get(id)),
  players: () => [me, ...others.values()],
  now: officeNow,
  inMatch: () => arena.inMatch(),
  notice: (text) => (petsPanel.isOpen ? petsPanel.showError(text) : notice(text, { key: 'pets', ttlMs: 3000 })),
  changed: () => petsPanel.refresh(),
  onSummary: (entries) => {
    petsPanel.setSummary(entries);
    const people = [...new Set(entries.map((e) => e.by))];
    const who = people.length === 1 ? people[0] : `${people[0]} and ${people.length - 1} other${people.length > 2 ? 's' : ''}`;
    notice(`${who} looked after your pet and plants while you were away.`, { key: 'pets-away', ttlMs: 8000, buttons: [{ label: 'See', onClick: () => petsPanel.show() }] });
  },
}, $('careMenu'));
const petsPanel: PetsPanel = new PetsPanel($('petsPanel'), pets, {
  send: (m) => net.send(m),
  memberId: () => me.memberId,
  hasDesk: () => !!myDeskId(),
  now: officeNow,
});
const deskLookPanel = new DeskLookPanel($('deskLookPanel'), { send: (m) => net.send(m), deskId: () => myDeskId(), draft: (d) => (renderer2d.deskDraft = d) });
const jamDucker = new Ducker();
// Browsers keep sound off until the person has interacted with the page: the first click or key press starts it.
for (const ev of ['pointerdown', 'keydown'] as const) {
  window.addEventListener(ev, () => {
    if (jamClient.inRoom() && jamClient.needsClick) void jamClient.unlock();
  }, true);
}
const reach = initReach({
  myStatus: () => me.status,
  roomName: (areaId) => areaById(areaId)?.name,
  isOnline: (id) => others.has(id),
  nameOf: (id) => others.get(id)?.name,
  send: (m) => net.send(m),
  notice: (text, o) => notice(text, o),
  noticeShown,
  focusWindow: () => window.focus(),
});
initReachUi({ notice: (text, o) => notice(text, o), noticeShown, reach });
for (const ev of ['pointerdown', 'keydown'] as const) window.addEventListener(ev, () => reach.unlockAudio(), true);
/** The music dips under voices (yours and everyone you can hear) and under a shared screen with sound. */
window.setInterval(() => {
  if (!jamClient.inRoom() || !me) return;
  const screens = media.screens();
  const shareSound = (conversation?.shares ?? []).some((sh) => sh.audio && sh.sharer !== me.id && screens.has(sh.sharer));
  const speaking = media.selfTalking() || media.talking().size > 0 || shareSound;
  jamMixer.setDuck(jamDucker.update(speaking, performance.now()));
}, 50);
const micBtn = $<HTMLButtonElement>('micBtn');
const camBtn = $<HTMLButtonElement>('camBtn');
const chatScopeBtn = $<HTMLButtonElement>('chatScope');

let me: Player;

// Office Arena: the client keeps what the server tells us, and the HUD, board, shop and panel draw it.
const nameOfPlayer = (id: string) => (id === me?.id ? 'You' : others.get(id)?.name ?? 'Someone');
const arena = new ArenaClient({
  send: (m) => net.send(m),
  myId: () => me?.id ?? '',
  posOf: (id) => (id === me?.id ? me : others.get(id)),
  onChange: () => refreshArenaLocks(),
  onSound: (kind) => {
    if (arena.inMatch()) playArenaSound(kind);
  },
  // A match is played in first person; this waits for the server to list us as a player, so a refused click changes nothing.
  // Our own screen share ends through the server's shareState (reason 'arena'), which is handled where shares are.
  onJoined: () => {
    quakeView.close(); // a match takes the window
    if (mode !== '3d') setMode('3d');
  },
});
const arenaHud = new ArenaHud($('arenaHud'), arena, nameOfPlayer);
initHudZones({ view: () => mode, mapSize: () => ({ w: MAP_W, h: MAP_H }) });
const arenaBoard = new ArenaBoard($('arenaBoard'), arena, nameOfPlayer);
const arenaShop = new ArenaShop($('arenaShop'), arena, (m) => net.send(m), () => moveMouse(matchMouse.onShopClose()));
const arenaPanel = new ArenaPanel($('arenaPanel'), $('arenaBanner'), arena, {
  send: (m) => {
    // Remember how we were standing, so leaving puts us back the same way.
    if (m.t === 'arena' && (m.op === 'start' || m.op === 'join')) {
      arena.returnPose = { a: me.a, mode };
    }
    if (m.t === 'arena' && m.op === 'begin') matchMouse.onBegin();
    net.send(m);
  },
  nameOf: nameOfPlayer,
  confirm: (text) => window.confirm(text),
  quake: { installed: () => quakeAvail.installed, ask: () => void quakeAvail.ask(), play: () => quakeView.open() },
});
// Quake, played alone (src/quake): the Arena panel asks whether it is set up; opening it takes the window and the keys, and the office carries on underneath.
const quakeAvail = new QuakeAvailability(() => arenaPanel.update());
const quakeView = new QuakeView({
  host: $('quake'),
  availability: quakeAvail,
  mic: micBtn,
  cam: camBtn,
  toggleDevice: (which) => toggleDevice(which),
  confirm: (text) => window.confirm(text),
  prepare: () => {
    keys.clear();
    arenaBoard.setHeld(false);
    stopWalk('stop');
    cart.stop();
    document.exitPointerLock();
    arenaPanel.close();
  },
  afterClose: () => $('arenaBtn').focus(),
});
const BAR_BUTTON_IDS: readonly BarButtonId[] = [
  'statusBtn', 'micBtn', 'camBtn', 'shareBtn', 'chatBtn', 'leaveMatchBtn', 'deskBtn', 'characterBtn', 'petsBtn', 'arenaBtn', 'reserveBtn', 'buildBtn', 'adminBtn', 'keysBtn',
];
let barKey = '';
/**
 * Which buttons the bar shows (src/hudSlots.ts barButtons): the full bar, or in a match you play the slim one (mic, camera, Leave match, Keys, and Arena
 * for the host). A watcher is not in the match and keeps the full bar. Writes the page only when the answer changed: `hidden` on the buttons and on a group
 * with none showing, and body[data-match] for the style sheet.
 */
function applyBar(force = false) {
  const inMatch = arena.inMatch();
  const ctx = {
    inMatch, isHost: !!arena.match && arena.match.host === arena.me, isAdmin: session.isAdmin, canBuild: session.canBuild,
    reservations: reservationClient.enabled, // the server may have the board turned off (RESERVATION_APPS=off): no button then
  };
  const key = JSON.stringify(ctx);
  if (key === barKey && !force) return;
  barKey = key;
  const shown = new Set<string>(barButtons(ctx).flat());
  for (const id of BAR_BUTTON_IDS) {
    const el = $(id);
    const hide = !shown.has(id);
    if (el.hidden !== hide) el.hidden = hide;
  }
  for (const g of document.querySelectorAll<HTMLElement>('#bar .grp')) {
    const hide = !Array.from(g.children).some((c) => c instanceof HTMLElement && !c.hidden);
    if (g.hidden !== hide) g.hidden = hide;
  }
  document.body.toggleAttribute('data-match', inMatch);
  // A side panel whose button the slim bar took away would be left without its opener: close it (build mode and Customize desk have their own exits).
  const orphan = sideWithoutOpener(hudPanels.sideOwner(), (id) => $(id).hidden);
  if (orphan) hudPanels.close(orphan);
  updateHints();
  scheduleHudLayout();
}
/** Looks around with the mouse. The browser may say no (after Esc it wants a click first): then the "Click to look around" hint stays. */
function captureMouse() {
  canvas.requestPointerLock()?.catch(() => {}); // older browsers return nothing
}
const matchMouse = new MatchMouse();
/** Does what the match decided about the mouse. It is taken back only when nothing on the page is waiting for it; the Arena panel and the keys card may stay open. */
function moveMouse(move: MouseMove) {
  if (move === 'free') document.exitPointerLock?.();
  if (move !== 'take' || mode !== '3d' || document.pointerLockElement) return;
  const side = hudPanels.sideOwner();
  const busy = (side !== null && side !== 'arena' && side !== 'keys') || hudPanels.anyCentre() || isPeopleOpen() || chatOpen || selfLarge || shareStage.penOn || !!pets.menuFor || pointingBoard.isOpen;
  if (!busy) captureMouse();
}
/** What a match closes while you are in it: building, the studio, the character and sharing your screen. */
function refreshArenaLocks() {
  const locked = arena.inMatch();
  if (locked && builder.active) builder.exit(); // before the bar changes; the Build button's own handler refuses during a match, so build mode leaves through the builder's exit
  applyBar();
  const why = locked ? 'Not during a match' : '';
  buildBtn.disabled = locked;
  // The name (and the reason, while locked) is the button's tip; a bar button never has a title.
  buildBtn.setAttribute('aria-label', locked ? `Build: ${why}` : 'Build');
  const characterBtn = $<HTMLButtonElement>('characterBtn');
  characterBtn.disabled = locked;
  characterBtn.setAttribute('aria-label', locked ? `Change your character: ${why}` : 'Change your character');
  moveMouse(matchMouse.onPhase(locked ? arena.phase : null));
  arenaPanel.update();
  updateHints();
  refreshShare();
}
/** What is drawn for a shot: its team's colour. */
const tracerColor = (t: { team: 'blue' | 'orange' | null }) => (t.team ? TEAM_COLOR[t.team] : '#f5f5f7');
/** Packs a #rrggbb colour as the 0xAABBGGRR pixel the first-person framebuffer uses. */
const packColor = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return (0xff000000 | ((n & 0xff) << 16) | (n & 0xff00) | (n >> 16)) >>> 0;
};
/** What we send (and re-send on every reconnect) to enter the office. */
let joinMsg: Extract<ClientMsg, { t: 'join' }>;
const others = new Map<string, Player>();
let mode: ViewMode = '2d';
/** Device pixels per CSS pixel; the canvas is drawn at this density so the art stays sharp on 2x screens. */
let dpr = window.devicePixelRatio || 1;
/** Device pixels per art pixel: always a whole number (see scale.ts). */
let zoom = defaultZoom(dpr);
let online = false;
/** When the first `links` message of this connection came in (performance.now), or null until then; reset on every status change. */
let firstLinksAt: number | null = null;
/** What lets the place go out: this connection's welcome is handled and the first office is loaded. */
const sendGate = new SendGate();
const rejoinQuiet = new RejoinQuiet();
const connectionNews = new ConnectionNews({ notice, dropNotice, line: systemLine });
let links: Link[] = [];
let conversation: ConversationInfo | null = null;
let convFull = false;
let chatTo: ChatTo = 'nearby';
/** Who the line in the chat box is for (src/chat-target.ts). It outlives a lost connection, as the text does. */
let draft = NO_DRAFT;
const sentNearby = new SentNearby();
const chatPlace = (): ChatPlace => (!conversation ? null : conversation.context === 'open' ? 'open' : 'private');
/** The desk under the mouse in the top-down view. */
let hoverDesk: string | null = null;

function toPlayer(s: PlayerState): Player {
  const p: Player = { ...s, avatar: makeAvatar(s.look), avatarChoice: s.avatar, tx: s.x, ty: s.y, ta: s.a, animT: 0 };
  void applyAvatar(p, s.avatar);
  return p;
}

/**
 * Shows the built-in character right away, then swaps in the chosen sheet once its image has
 * loaded. Both views draw `avatar`, so nothing else needs to know about custom characters.
 */
async function applyAvatar(p: Player, choice: AvatarChoice) {
  p.avatarChoice = choice;
  const avatar = await loadAvatar(choice, session.sprites, p.look);
  if (p.avatarChoice !== choice) return; // a slow load that a newer choice has overtaken
  p.avatar = avatar;
  if (p === me) refreshStatusUi(); // the bar's Status button shows your picture
  refreshCallPanel(); // a conversation tile shows this picture too
}

// ----------------------------------------------------------------- input

const keys = new Set<string>();
const held = (...codes: string[]) => codes.some((c) => keys.has(c));

/** True while the user is typing into some field, so single-letter shortcuts (M, C, G, WASD…) must not fire. */
function typingInField(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
}

/** Which part of the overlay has focus: a bar button, the place chip, the view switch, the small map or the people list (src/hudKeys.ts). */
function hudFocusKind(): HudFocus {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || el === document.body) return 'none';
  if (el.closest('#bar')) return 'bar';
  if (el.closest('#placeChip')) return 'chip';
  if (el.closest('#viewToggle')) return 'switch';
  if (el.closest('#minimap')) return 'minimap';
  if (el.closest('#people')) return 'people';
  return 'none';
}
/** A control this code focused on a key press (the Map button after the small map's Enter or Space): it counts as keyboard focus even where focus() leaves no :focus-visible. */
let keyboardFocused: HTMLElement | null = null;
window.addEventListener('pointerdown', () => {
  keyboardFocused = null; // a click puts focus where the mouse is: that is no keyboard focus
}, true);
/** The focus got there by the keyboard (Tab...): the browser calls that :focus-visible; a click that left focus on a button does not. */
function hudFocusFromKeyboard(): boolean {
  const el = document.activeElement;
  if (keyboardFocused && el !== keyboardFocused) keyboardFocused = null; // focus moved on
  return el instanceof HTMLElement && (el === keyboardFocused || el.matches(':focus-visible'));
}
/** Takes the focus off an overlay control, so the keys are the game's again. */
function dropHudFocus() {
  if (hudFocusKind() !== 'none') (document.activeElement as HTMLElement).blur(); // an HTMLElement: hudFocusKind checked it
}
/** A panel, card, list or large view is open, so Esc closes that first (the game's own Esc order). */
function hudOverlayOpen(): boolean {
  return hudPanels.sideOwner() !== null || hudPanels.anyCentre() || deskCardOpen() || isPeopleOpen() || chatOpen || selfLarge || shareStage.penOn || !!pets.menuFor || pointingBoard.isOpen;
}

/** Closes the open side panel (Status, Admin, Pets, Arena, Keys; never build mode or Customize desk): it lies over the board, so it goes first. */
function closeTopRightPanel(): boolean {
  return hudPanels.closeOwner();
}

window.addEventListener('keydown', (e) => {
  if (officeKeysQuiet({ quakeOpen: quakeView.isOpen, studioOpen: studio.isOpen })) return; // the studio and the Quake layer handle their own keys
  if (!me || !$('join').hidden || officeCover.up) return; // still joining, or choosing a character
  if (document.activeElement === chatInput) {
    if (e.key === 'Escape') closeChat();
    return;
  }
  if (typingInField(e.target)) {
    if (e.key === 'Escape') {
      // In a field of an open board dialog (a comment, a new tag), Esc closes the dialog; elsewhere it only leaves the field.
      if (pointingBoard.isOpen && pointingBoard.hasDialog) pointingBoard.escape();
      else (e.target as HTMLElement).blur();
    }
    return;
  }
  if (pointingBoard.isOpen) {
    // While the board is open: Esc and P close it, M, C and V work as usual, and every other key is the board's (no walking, Tab moves focus inside it).
    const action = boardKey(e);
    if (action === 'close') {
      // Esc closes the top-most thing first: an opened chat, then a side panel (Status, Admin, Pets, Arena, Keys), both above the board.
      if (!e.repeat) {
        const step = e.key === 'Escape' ? boardEscapeStep({ chatOpen, sidePanel: hudPanels.sideOwner() !== null, penOn: shareStage.penOn }) : 'board';
        if (step === 'pen') shareStage.setPen(false);
        else if (step === 'chat') closeChat();
        else if (step !== 'panel' || !closeTopRightPanel()) pointingBoard.escape();
      }
      e.preventDefault();
      return;
    }
    if (action === 'board') return;
  } else if (e.code === 'KeyP' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && pointingClient.inRoom && !builder.active) {
    e.preventDefault();
    reservations.close(); // the board of tickets takes the middle of the page
    pointingBoard.open();
    return;
  }
  // Who gets this key: a bar button, the chip or the view switch that has keyboard focus (Space and Enter press it), or the game (rule F1, src/hudKeys.ts).
  const pointerLocked = document.pointerLockElement === canvas;
  if (pointerLocked && e.code === 'Tab') e.preventDefault(); // the mouse is locked: nothing visible takes keys, so Tab moves nothing
  const who = keyTarget({
    key: e.code,
    focus: hudFocusKind(),
    focusFromKeyboard: hudFocusFromKeyboard(),
    pointerLocked,
    typing: false, // typing in a field returned above
    builderActive: builder.active,
    overlayOpen: hudOverlayOpen(),
  });
  if (who === 'control') return;
  if (who === 'blur') {
    dropHudFocus();
    e.preventDefault();
    return;
  }
  if (e.key === 'Escape') {
    // Esc backs out of drawing first, then out of the larger view of your own share.
    if (shareStage.penOn) {
      shareStage.setPen(false);
      return;
    }
    // The chat lies over the Reservation board: its Esc comes first, the next one closes the board.
    if (chatOpen && reservations.isOpen) {
      closeChat();
      return;
    }
    // An open centre dialog (desk card, shop) is on top of the large share, so it closes first.
    if (!pets.menuFor && hudPanels.escapeCentre()) return;
    if (selfLarge) {
      setSelfLarge(false);
      return;
    }
  }
  if (pets.menuKey(e)) {
    e.preventDefault();
    return;
  }
  if (e.code === 'KeyX' && !e.repeat && !builder.active && pets.pressX()) {
    e.preventDefault();
    if (pets.menuFor && mode === '3d') document.exitPointerLock(); // the menu has buttons, so free the mouse
    return;
  }
  if (arena.inMatch()) {
    // In a match, B is the shop (Build is closed) and K shows the scoreboard.
    if (e.code === 'KeyB' && !e.repeat) {
      e.preventDefault();
      arenaShop.toggle();
      if (arenaShop.isOpen) moveMouse(matchMouse.onShopOpen(document.pointerLockElement === canvas)); // the shop has buttons
      return;
    }
    if (e.code === 'KeyK') {
      arenaBoard.setHeld(true);
      return;
    }
    if (e.key === 'Escape' && arenaShop.isOpen) {
      arenaShop.close();
      return;
    }
  }
  if (e.code === 'KeyB' && !e.repeat && session.canBuild) {
    e.preventDefault();
    toggleBuild();
    return;
  }
  if (builder.active && builder.handleKey(e)) return;
  // R opens the Reservation board and closes it again (not in build mode, where R turns what you place, nor in a match).
  if (e.code === 'KeyR' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !builder.active && !arena.inMatch() && reservationClient.enabled) {
    e.preventDefault();
    reservations.toggle(true);
    return;
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    setChatOpen(true);
    return;
  }
  if (e.key === '?' && !e.repeat) {
    e.preventDefault();
    hudPanels.toggle('keys');
    return;
  }
  if ((e.code === 'KeyM' || e.code === 'KeyC') && !e.repeat) {
    toggleDevice(e.code === 'KeyM' ? 'mic' : 'cam');
    return;
  }
  if (e.code === 'Space' && !e.repeat) {
    // Jump: only for show. You rise and land where you took off; it moves you nowhere and changes no rule.
    e.preventDefault();
    const now = Date.now();
    if (canJump(me.jumpAt, now)) {
      me.jumpAt = now;
      net.send({ t: 'jump' });
    }
    return;
  }
  if (e.code === 'KeyG' && !e.repeat) {
    walkToMyDesk();
    return;
  }
  if (e.code === 'KeyF' && mode === '3d' && !e.repeat) {
    const desk = facedDesk();
    if (desk) {
      document.exitPointerLock(); // the card has buttons, so free the mouse
      openDeskCard(desk);
    }
    return;
  }
  if (e.key === 'Escape' && deskCardOpen()) {
    closeDeskCard();
    return;
  }
  // A Go to walk stops first: the people list it was started from is often still open, and stays so.
  if (e.key === 'Escape' && walker.active) {
    stopWalk('esc');
    return;
  }
  // The people list closes with Esc, and the focus goes back to the place chip.
  if (e.key === 'Escape' && isPeopleOpen()) {
    setPeopleOpen(false);
    $('placeChip').focus({ preventScroll: true });
    return;
  }
  // The open panel at the top right, the Keys card too (never build mode or Customize desk); focus goes back to its button.
  if (e.key === 'Escape' && hudPanels.escape()) return;
  // An open chat closes with Esc (with the focus in its input the branch at the top of this handler does it).
  if (e.key === 'Escape' && chatOpen) {
    closeChat();
    return;
  }
  // V switches the view. Tab no longer does: it moves focus along the bar (rule F1).
  if (viewSwitchKey(e.code)) {
    e.preventDefault();
    setMode(mode === '2d' ? '3d' : '2d');
    return;
  }
  if (mode === '2d' && (e.key === '+' || e.key === '=')) zoom = stepZoom(zoom, 1, dpr);
  if (mode === '2d' && (e.key === '-' || e.key === '_')) zoom = stepZoom(zoom, -1, dpr);
  // A key pressed with ⌘, Ctrl or Alt is a shortcut (⌘+D, Ctrl+S…), not a step: on a Mac its keyup never comes, so it would stick.
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  // While the pen is on the keys do not walk you around the office.
  if (shareStage.penOn && /^(Key[WASD]|Arrow(Up|Down|Left|Right))$/.test(e.code)) return;
  if (walker.active && isMoveKey(e.code)) stopWalk('key'); // Go to: any movement key hands the walking back
  // Shift on its own is for the go-cart (src/cart-drive.ts): nothing happens until it is let go or held for a moment.
  if (/^Shift/.test(e.code) && !e.repeat && cartKeyFree()) shiftTap.press(performance.now());
  keys.add(e.code);
});
// First of all listeners: any other key in between means Shift was for that key, whoever handles it (a field, a panel, the browser).
window.addEventListener('keydown', (e) => shiftTap.key(e.code), true);
window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
  if (/^Shift/.test(e.code) && shiftTap.release() && cartKeyFree()) toggleCart();
  if (e.code === 'KeyK') arenaBoard.setHeld(false);
  // macOS sends no keyup for other keys released while ⌘ is down, so anything held then may never be let go of.
  if (e.key === 'Meta') keys.clear();
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Meta') keys.clear(); // the same: stop walking rather than walk on forever
});
window.addEventListener('blur', () => {
  keys.clear();
  shiftTap.cancel();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    keys.clear();
    shiftTap.cancel();
    // No frame runs to let the cart roll out: it stands still, and the others hear so.
    if (me?.cart) {
      stopCart();
      sendState(true);
    }
  } else {
    try {
      reach.onFront();
    } catch {
      /* the in-page notices do not depend on it */
    }
  }
});
window.addEventListener('focus', () => {
  try {
    reach.onFront();
  } catch {
    /* the in-page notices do not depend on it */
  }
});

canvas.addEventListener('wheel', (e) => {
  if (mode !== '2d') return;
  e.preventDefault();
  zoom = stepZoom(zoom, e.deltaY < 0 ? 1 : -1, dpr);
}, { passive: false });

canvas.addEventListener('click', (e) => {
  if (builder.active) return;
  if (mode === '3d') {
    if (document.pointerLockElement !== canvas) {
      captureMouse();
      arena.fire(me.a); // in a round this click is a shot too; anywhere else it does nothing more
    } else if (arena.spectating()) arena.nextSpectate();
    else if (!arena.inMatch() && clickCompanion3d()) return;
    else if (!arena.inMatch() && clickPlayerCard3d()) return;
    else arena.fire(me.a);
    return;
  }
  // Top-down: a pet or plant first (its care menu), then a desk opens its card, and clicking elsewhere closes it.
  const at = renderer2d.pointUnder(e.clientX, e.clientY);
  if (pets.clickAt(at.x, at.y)) return;
  const t = renderer2d.tileUnder(e.clientX, e.clientY);
  const desk = deskAt(t.x + 0.5, t.y + 0.5);
  if (desk) openDeskCard(desk.id);
  else closeDeskCard();
});
canvas.addEventListener('mousemove', (e) => {
  if (mode !== '2d' || builder.active) return;
  const t = renderer2d.tileUnder(e.clientX, e.clientY);
  hoverDesk = deskAt(t.x + 0.5, t.y + 0.5)?.id ?? null;
  const at = renderer2d.pointUnder(e.clientX, e.clientY);
  const companion = pets.hitAt(at.x, at.y);
  canvas.style.cursor = hoverDesk || companion ? 'pointer' : '';
  if (companion && pets.fillCard($('playerCard'), companion.target)) {
    const card = $('playerCard');
    card.style.left = `${Math.min(e.clientX + 14, window.innerWidth - 220)}px`;
    card.style.top = `${e.clientY + 14}px`;
    card.hidden = false;
  } else {
    showPlayerCard(e.clientX, e.clientY);
  }
});
canvas.addEventListener('mouseleave', () => showPlayerCard(null, null));

/** Fills the person card: name, status icon and label, note and time left. */
function fillPlayerCard(card: HTMLElement, who: Player) {
  const st = who.status;
  const note = [st.text, timeLeftText(st, Date.now())].filter(Boolean).join(' · ');
  card.replaceChildren(
    Object.assign(document.createElement('b'), { textContent: who.name }),
    Object.assign(document.createElement('div'), { textContent: `${statusIcon(st)} ${statusLabel(st)}`.trim() }),
    ...(note ? [Object.assign(document.createElement('div'), { className: 'sys', textContent: note })] : []),
  );
}

/** First person: the pet or plant nearest the crosshair, from the last frame. */
let lastCompanions3d: { x: number; d: number; c: import('./pets').Companion }[] = [];
/** First person: a click with a pet or plant under the crosshair opens its care menu (or says to walk closer, with its card). */
function clickCompanion3d(): boolean {
  const cx = canvas.clientWidth / 2;
  const hit = lastCompanions3d.filter((l) => Math.abs(l.x - cx) < canvas.clientWidth * 0.08).sort((a, b) => a.d - b.d)[0];
  if (!hit) return false;
  pets.clicked(hit.c);
  if (pets.menuFor) {
    document.exitPointerLock();
    return true;
  }
  const card = $('playerCard');
  if (!pets.fillCard(card, hit.c.target)) return true;
  card.style.left = `${Math.min(cx + 14, window.innerWidth - 220)}px`;
  card.style.top = `${canvas.clientHeight / 2 + 14}px`;
  card.hidden = false;
  card3dAngle = me.a;
  window.clearTimeout(card3dTimer);
  card3dTimer = window.setTimeout(() => (card.hidden = true), 4000);
  return true;
}

let card3dTimer = 0;
/** Where we faced when the first-person card appeared; turning away from it hides the card. */
let card3dAngle = 0;
/** First person: a click (outside a match) shows the card of the person nearest the crosshair. Returns whether it handled the click. */
function clickPlayerCard3d(): boolean {
  const card = $('playerCard');
  window.clearTimeout(card3dTimer);
  if (!card.hidden) {
    card.hidden = true;
    return true;
  }
  const cx = canvas.clientWidth / 2;
  let best: { p: Player; d: number } | undefined;
  for (const l of lastLabels3d) {
    const d = Math.abs(l.x - cx);
    if (l.player !== me && d < canvas.clientWidth * 0.12 && (!best || d < best.d)) best = { p: l.player, d };
  }
  if (!best) return false;
  fillPlayerCard(card, best.p);
  card.style.left = `${Math.min(cx + 14, window.innerWidth - 220)}px`;
  card.style.top = `${canvas.clientHeight / 2 + 14}px`;
  card.hidden = false;
  card3dAngle = me.a;
  card3dTimer = window.setTimeout(() => (card.hidden = true), 4000);
  return true;
}
let lastLabels3d: { x: number; player: Player }[] = [];

/** The card shown when the pointer is over another person: their name, status, note and time left. */
function showPlayerCard(clientX: number | null, clientY: number | null) {
  const card = $('playerCard');
  let who: Player | undefined;
  if (clientX !== null && clientY !== null) {
    const at = renderer2d.tileUnder(clientX, clientY);
    const [px, py] = [at.x + 0.5, at.y + 0.5];
    // The pointer is on a person when it is within about 0.6 tile of their feet (a bit more above them, where the body is).
    const hit = (p: Player) => Math.abs(p.x - px) < 0.6 && p.y - py > -0.6 && p.y - py < 1.2;
    who = [...others.values()].find(hit);
  }
  if (!who || clientX === null || clientY === null) {
    card.hidden = true;
    return;
  }
  fillPlayerCard(card, who);
  card.style.left = `${Math.min(clientX + 14, window.innerWidth - 220)}px`;
  card.style.top = `${clientY + 14}px`;
  card.hidden = false;
}
document.addEventListener('mousemove', (e) => {
  if (mode === '3d' && document.pointerLockElement === canvas) {
    me.a += e.movementX * MOUSE_SENS;
    if (turnsView(e.movementX, e.movementY)) lastMouseLookAt = performance.now();
    pitch = mouseLook(pitch, e.movementY, invertLook, MOUSE_SENS, me.cart ? CART_LOOK : undefined);
    const card = $('playerCard');
    if (!card.hidden && Math.abs(Math.atan2(Math.sin(me.a - card3dAngle), Math.cos(me.a - card3dAngle))) > (5 * Math.PI) / 180) {
      card.hidden = true;
      window.clearTimeout(card3dTimer);
    }
  }
});
const invertBox = $('invertLook') as HTMLInputElement;
invertBox.checked = invertLook;
invertBox.addEventListener('change', () => {
  invertLook = invertBox.checked;
  writeInvert(invertLook);
  invertBox.blur(); // otherwise the keys keep going to the checkbox
});
$('invertLookLabel').addEventListener('click', (e) => e.stopPropagation()); // ticking it must not capture the mouse
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement === canvas) {
    matchMouse.onHeld();
    dropHudFocus(); // a locked mouse: nothing visible takes keys
  }
  document.body.toggleAttribute('data-locked', document.pointerLockElement === canvas); // and the bar shows no tip
  updateHints();
});

chatInput.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.stopPropagation(); // otherwise the window handler re-focuses the input
  if (e.repeat) return; // a held key sends nothing: the press may have been for the switch, or for opening the chat
  const text = chatInput.value.trim();
  const action = chatEnter(linkState({ online, firstLinksAt, now: performance.now() }), text);
  // Right after a connection the server has not told us who is nearby: the line stays here, nothing goes out by itself.
  if (action.kind === 'hold') return holdLine(action.notice);
  if (action.kind === 'send') {
    const openFloor = !areaAt(me.x, me.y)?.private && !deskAt(me.x, me.y);
    const target = chatTarget({ draft, conversation: chatPlace(), chatTo, openFloor });
    if (target.kind === 'hold') return holdLine(target.notice);
    net.send({ t: 'chat', text, to: target.to });
    if (target.to === 'nearby') sentNearby.add(text);
  } else if (action.kind === 'local') onChat(me.id, me.name, text, areaAt(me.x, me.y)?.id ?? null, 'office');
  dropNotice(CHAT_HOLD_KEY);
  chatInput.value = '';
  draft = NO_DRAFT;
  updateChatScope();
  chatInput.blur();
});
chatInput.addEventListener('input', () => {
  if (!chatInput.value.trim()) dropNotice(CHAT_HOLD_KEY); // the held-line notice goes when the box is emptied
  draft = draftTyped(draft, { text: chatInput.value, conversation: chatPlace(), chatTo });
  updateChatScope();
});

/** Says why the line in the chat box was not sent. It stays until the line is sent or emptied, or the reason is gone. */
let holdNotice = '';
function holdLine(text: string) {
  holdNotice = text;
  notice(text, { key: CHAT_HOLD_KEY, ttlMs: 24 * 3600 * 1000 });
}
function dropNobodyNear() {
  if (holdNotice === NOBODY_NEAR_TEXT) dropNotice(CHAT_HOLD_KEY);
}

/** The server refused a line because the others left in that moment: it comes back into the box, unless something new is typed there. */
function nearbyRefused() {
  const text = sentNearby.refused();
  if (text && !chatInput.value.trim()) {
    chatInput.value = text;
    draft = { nearby: true, office: false };
    updateChatScope();
    setChatOpen(true);
  }
  holdLine(NOBODY_NEAR_TEXT);
}

/** Opens or closes build mode. Build mode is a top-down view, so first person switches back first. */
function toggleBuild() {
  if (arena.inMatch()) {
    notice('Not during a match', { key: 'arena-build', ttlMs: 2000 });
    return;
  }
  // The board is not closed for the person: a ticket or an import may be open in it.
  if (!builder.active && pointingBoard.isOpen) {
    notice('Close the Pointing board first', { key: 'hud-hold', ttlMs: 3000 });
    return;
  }
  if (!builder.active && !hudPanels.canOpen('builder')) return; // Customize desk is open: it says so
  keys.clear();
  pitch = 0;
  stopWalk('build');
  stopCart();
  if (!builder.active && mode === '3d') setMode('2d');
  builder.toggle();
  buildBtn.classList.toggle('on', builder.active);
}
/** A click with the mouse leaves no focus on the button (the keys go back to the game); a press with the keyboard (Enter, Space) keeps it (rule F1). */
function blurAfterMouse(e: MouseEvent) {
  if (e.detail > 0 && e.currentTarget instanceof HTMLElement) e.currentTarget.blur();
}
buildBtn.onclick = (e) => {
  toggleBuild();
  blurAfterMouse(e);
};

document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => {
  b.onclick = (e) => {
    setMode(b.dataset.mode as ViewMode);
    blurAfterMouse(e);
  };
});

$<HTMLButtonElement>('petsBtn').onclick = (e) => {
  petsPanel.toggle();
  blurAfterMouse(e);
};

// The Reservation board (shared through the server): R or the calendar button; it is a centre dialog, so it works in both views and in a call.
const reserveBtn = $<HTMLButtonElement>('reserveBtn');
const reservations = new ReservationPanel($('reservePanel'), {
  client: reservationClient,
  memberId: () => me.memberId,
  opener: reserveBtn,
  onOpen: () => {
    keys.clear(); // held keys stop at once
    dropHudFocus();
    document.exitPointerLock(); // the board has buttons, so free the mouse (as the desk card does)
  },
});
reservationClient.onChange = () => {
  applyBar(); // the bar's button and the Keys card follow the welcome (the board may be off)
  reservations.refresh();
};
reserveBtn.onclick = (e) => {
  reservations.toggle(e.detail === 0); // a press with the keyboard puts the focus in the board; a click leaves the keys to the game
  if (e.detail > 0) reserveBtn.blur();
};

$<HTMLButtonElement>('arenaBtn').onclick = (e) => {
  arenaPanel.toggle();
  arenaPanel.update();
  blurAfterMouse(e);
};

$<HTMLButtonElement>('characterBtn').onclick = async (e) => {
  blurAfterMouse(e);
  if (arena.inMatch()) return;
  keys.clear();
  document.exitPointerLock();
  const signing = oidcSession; // Sign out is only on the screen where people sign in at a provider
  const next = await changeCharacter({ name: me.name, look: me.look, avatar: me.avatarChoice }, signing ? () => signing.signOut() : undefined);
  if (!next) return;
  me.look = next.look;
  void applyAvatar(me, next.avatar); // show it at once; the server's echo confirms or corrects it
  net.send({ t: 'avatar', avatar: next.avatar });
  // A reconnect re-sends the join message, so it must describe the character we have now.
  joinMsg.look = next.look;
  joinMsg.avatar = next.avatar;
};

// The place chip's pictures (its text is written by src/office-ui.ts setPlaceChip).
$('placeChip').querySelector('.chipIcon')!.innerHTML = icon('place');
$('placeChip').querySelector('.chipLock')!.innerHTML = `${icon('lock')}<span class="chipLockText">Private</span>`;
// The pictures of the bar's buttons (the Status button gets your own picture from src/status.ts).
const BAR_ICONS: Record<string, IconName> = {
  micBtn: 'mic', camBtn: 'cam', shareBtn: 'screen', chatBtn: 'chat', leaveMatchBtn: 'leave', deskBtn: 'desk', characterBtn: 'face',
  petsBtn: 'paw', arenaBtn: 'flag', reserveBtn: 'calendar', buildBtn: 'build', adminBtn: 'admin', keysBtn: 'keys',
};
for (const [id, name] of Object.entries(BAR_ICONS)) $(id).innerHTML = icon(name);
// The view switch: a picture and a word each; the small map under it opens the map view (click, Enter or Space).
for (const b of document.querySelectorAll<HTMLButtonElement>('#viewToggle [data-mode]')) {
  b.querySelector('.vsIcon')!.innerHTML = icon(b.dataset.mode === '3d' ? 'eye' : 'map');
}
minimapEl.addEventListener('click', () => setMode('2d'));
minimapEl.addEventListener('keydown', (e) => {
  if (e.code !== 'Enter' && e.code !== 'Space' && e.code !== 'NumpadEnter') return;
  e.preventDefault();
  e.stopPropagation(); // used up here, not the game's (chat, jump)
  setMode('2d');
  focusMapButton();
});
/** The small map has gone: keyboard focus goes to the Map button of the view switch, so a held key or the next Tab goes on from there. */
function focusMapButton() {
  const btn = document.querySelector<HTMLButtonElement>('#viewToggle [data-mode="2d"]');
  if (!btn) return;
  btn.focus();
  keyboardFocused = btn; // counted as keyboard focus: Enter and Space stay the button's
}
micBtn.onclick = (e) => {
  toggleDevice('mic');
  blurAfterMouse(e);
};
camBtn.onclick = (e) => {
  toggleDevice('cam');
  blurAfterMouse(e);
};
// The Keys button (or ?) opens the keys card above the bar: the keys for the view you are in, shown by itself once per browser.
const keysBtn = $<HTMLButtonElement>('keysBtn');
const keysCard = $('keysCard');
// It is a side panel (src/hudSlots.ts `keys`): one at a time under the view switch, scrolling inside the slot; build mode refuses it with the usual note.
hudPanels.registerSide('keys', {
  open: () => {
    keysCard.hidden = false;
  },
  close: () => {
    keysCard.hidden = true;
  },
});
function setKeysCard(open: boolean) {
  if (open) hudPanels.open('keys');
  else hudPanels.close('keys');
}
// Leave match: the slim bar's one filled button, a picture and its words; it takes the same path as Leave in the Arena panel.
$('leaveMatchBtn').append(Object.assign(document.createElement('span'), { className: 'lbl', textContent: 'Leave match' }));
$('leaveMatchBtn').onclick = (e) => {
  arenaPanel.leave();
  blurAfterMouse(e);
};
keysBtn.onclick = (e) => {
  hudPanels.toggle('keys');
  blurAfterMouse(e);
};
$('keysClose').onclick = () => {
  setKeysCard(false);
  keysBtn.focus({ preventScroll: true }); // the card is gone, so the button that opens it is where focus belongs
};
/** The card opens by itself the first time this browser joins (Q9); the flag is written once it has been shown, so a reload does not show it again. */
let keysAutoShown = false;
function showKeysCardFirstTime() {
  if (keysAutoShown) return;
  keysAutoShown = true;
  // In build mode (which holds the side slot) it is skipped without a note and without the flag: it shows on the next load outside build mode.
  if (keysCardFirstShow(readLocal(KEYS_SEEN_KEY), builder.active) !== 'show') return;
  setKeysCard(true);
  writeLocal(KEYS_SEEN_KEY, KEYS_SEEN_VALUE); // storage blocked: nothing is kept, so it shows on each load until closed
}
// Shift+Tab goes from the chat box to the switch, in both views. Its Enter, Space and Tab stay its own: the window handler
// would open the chat, jump, or swallow the Tab while the mouse is locked.
chatScopeBtn.addEventListener('keydown', (e) => {
  if (['Enter', 'NumpadEnter', 'Space'].includes(e.code) || (e.code === 'Tab' && !e.shiftKey)) e.stopPropagation();
});
chatScopeBtn.onclick = (e) => {
  ({ draft, chatTo } = switchPressed({ draft, conversation: chatPlace(), chatTo, text: chatInput.value }));
  updateChatScope();
  dropNobodyNear();
  // Back to the line in the box; a click with the mouse and nothing typed gives the keys back to the game.
  if (e.detail === 0 || chatInput.value.trim()) chatInput.focus();
  else chatScopeBtn.blur();
};

// The Chat button opens and closes the chat; a number on it counts lines from others that came in while it was closed.
chatBtn.append(chatBadgeEl);
chatBtn.onclick = (e) => {
  const byKey = e.detail === 0; // a click with the mouse has a detail of 1 or more; Enter or Space on the focused button has 0
  if (chatOpen) {
    chatOpener = byKey ? 'button-key' : 'other';
    closeChat();
    blurAfterMouse(e);
  } else {
    setChatOpen(true, byKey ? 'button-key' : 'other');
  }
};

/** The chat was used or got a line: it shows (and stays open) for a while longer. */
function touchChat() {
  chatTouched = performance.now();
  chatBox.dataset.faded = 'false';
}
chatBox.addEventListener('pointerenter', () => { chatHovered = true; touchChat(); });
chatBox.addEventListener('pointerleave', () => { chatHovered = false; touchChat(); });
chatBox.addEventListener('focusin', touchChat);
chatBox.addEventListener('keydown', touchChat);
window.setInterval(() => {
  const held = chatHovered || (!chatOpen && chatBox.contains(document.activeElement));
  const { close, faded } = chatIdle({ open: chatOpen, idleMs: performance.now() - chatTouched, held, typed: chatInput.value.length > 0 });
  if (close) {
    closeChat(); // the same as the Chat button or Esc: it then shows as the preview and fades by the rule above
    return;
  }
  chatBox.dataset.faded = String(faded);
}, 1000);

/** Opens the chat (and puts the cursor in its input) or, when it is open, just puts the cursor there. Opening clears the unread count. */
function setChatOpen(open: boolean, by: 'button-key' | 'other' = 'other') {
  if (open !== chatOpen) {
    chatOpen = open;
    chatBox.dataset.open = String(open);
    touchChat(); // opened, the clock for closing starts; closed, the preview shows for a while
    chatBtn.setAttribute('aria-expanded', String(open));
    chatBtn.classList.toggle('on', open);
    if (open) {
      chatOpener = by;
      setUnread(0);
    }
    chatLog.scrollTop = chatLog.scrollHeight; // the newest lines stay in view, closed (two lines) or open
    scheduleHudLayout(); // the bottom-left column's height is the notices' and the music card's floor
    pointingBoard.coverChanged(); // an opened chat lies over an open board and takes keys; closed, the board covers it again
  }
  if (open) {
    keys.clear();
    chatInput.focus();
  }
}

/** Closes the chat: the keys go back to the game, or to the Chat button when it was opened with the keyboard there. */
function closeChat() {
  const back = chatOpener === 'button-key';
  setChatOpen(false);
  chatInput.blur();
  if (reservations.isOpen) reservations.focusBack(); // the board was under the chat: the focus goes back to it
  else if (back) chatBtn.focus({ preventScroll: true });
}

/** Writes the unread count on the Chat button (its badge and its name), only when it changed. */
function setUnread(n: number) {
  if (n === chatUnread) return;
  chatUnread = n;
  const text = chatBadgeText(n);
  chatBadgeEl.textContent = text;
  chatBadgeEl.hidden = !text;
  chatBtn.setAttribute('aria-label', chatButtonLabel(n));
}

/** The scope switch only matters on the open floor (in a conversation, or for a line that waits); private areas keep chat inside the room. */
function updateChatScope() {
  const { shown, scope } = switchView({ draft, conversation: chatPlace(), chatTo });
  chatScopeBtn.hidden = !shown;
  chatScopeBtn.textContent = scope === 'nearby' ? 'Nearby' : 'Office';
}

let wantMic = false;
let wantCam = false;
let devicesQueue: Promise<void> = Promise.resolve();

/** The status we chose (not an automatic In a meeting): what a reconnect says again. */
let myChosen: PlayerStatus = { kind: 'available' };
const statusDevices = createStatusDevices({
  wanted: () => ({ mic: wantMic, cam: wantCam }),
  setWanted: (mic, cam) => {
    wantMic = mic;
    wantCam = cam;
    devicesQueue = devicesQueue.then(applyDevices);
  },
  status: () => me.status,
  reallyOn: () => media.local(),
  announce: () => {
    devicesQueue = devicesQueue.then(publishDevices); // after the status message, which the server needs first
  },
  closeAsk: () => dropNotice('status-devices'),
  ask: (restore) =>
    notice('Your status ended. Turn your mic and camera back on?', {
      key: 'status-devices',
      ttlMs: 15_000,
      buttons: [{ label: 'Turn back on', onClick: restore }, { label: 'Dismiss', onClick: () => {} }],
    }),
  awayNotice: () => notice("Your mic and camera are off while you're away.", { key: 'status-devices', ttlMs: 4500 }),
});

/**
 * Takes a new status of ours into effect. A status that turns devices off (Do Not Disturb, the away ones) switches the mic and
 * camera off and locks their buttons. When it ends, devices come back only if we picked the new status ourselves (`byMe`);
 * if it ran out or changed elsewhere they stay off and we are asked (Constitution III).
 */
function setMyStatus(status: PlayerStatus, opts: { byMe?: boolean } = {}) {
  const wasOff = devicesOff(me.status);
  const isOff = devicesOff(status);
  me.status = status;
  if (!status.auto) myChosen = status;
  micBtn.disabled = camBtn.disabled = isOff;
  statusDevices(wasOff, status, opts);
  refreshStatusUi();
  lastPeopleKey = ''; // redraw the list with the new dot
  renderPeople();
  refreshShare(); // the Share screen button greys (or comes back) with the status
}

const speakingReport = new SpeakingReport({
  send: (speaking) => net.send({ t: 'media', mic: me.mic, cam: me.cam, speaking }),
  now: () => performance.now(),
  setTimer: (fn, ms) => window.setTimeout(fn, ms),
  clearTimer: (id) => window.clearTimeout(id),
});

/** Flips the wanted state right away, then applies changes one at a time so quick toggles never act on stale state. */
function toggleDevice(which: 'mic' | 'cam') {
  if (devicesOff(me.status)) {
    notice(me.status.kind === 'dnd' ? 'You are in Do Not Disturb, so your mic and camera stay off.' : "You're away, so your mic and camera stay off.", { key: 'dnd-devices', ttlMs: 2500 });
    return;
  }
  if (which === 'mic') wantMic = !wantMic;
  else wantCam = !wantCam;
  devicesQueue = devicesQueue.then(applyDevices);
}

/** The sign-in ended (the card is about to show): held keys let go, microphone, camera and screen share off by the buttons' own functions, no "Reconnecting…". */
function switchEverythingOff() {
  keys.clear();
  if (wantMic) toggleDevice('mic');
  if (wantCam) toggleDevice('cam');
  if (shareStatus === 'sharing') toggleShare();
  connectionNews.signInEnded(); // "Reconnecting…" and "Connection lost" are not true any more: the page no longer reconnects
}

/** Why each device could not start (null while nothing is wrong): the bar's button is greyed and its name says why, until the device works. */
const deviceBlock: Record<'mic' | 'cam', string | null> = { mic: null, cam: null };
function setDeviceBlocked(which: 'mic' | 'cam', reason: string | null) {
  if (deviceBlock[which] === reason) return;
  deviceBlock[which] = reason;
  const btn = which === 'mic' ? micBtn : camBtn;
  btn.classList.toggle('blocked', !!reason); // greyed, still clickable: the person may allow the device and try again
  btn.setAttribute('aria-label', deviceButtonLabel(which, reason));
}

/** Turns devices on or off, and tells everyone so their panels show the right icons. */
let lastDeviceLine: DeviceLineShown | undefined;

async function applyDevices() {
  const r = await media.setLocal({ mic: wantMic, cam: wantCam });
  const on = media.local();
  // A device that could not start goes back to off; one the user flipped meanwhile keeps its new wish.
  if (wantMic && !on.mic && !r.ok) {
    wantMic = false;
    setDeviceBlocked('mic', deviceBlockedReason(r.error));
  }
  if (wantCam && !on.cam && !r.ok) {
    wantCam = false;
    setDeviceBlocked('cam', deviceBlockedReason(r.error));
  }
  if (on.mic) setDeviceBlocked('mic', null);
  if (on.cam) setDeviceBlocked('cam', null);
  publishDevices();
  if (!r.ok) {
    const last = chatLog.lastElementChild;
    const lastText = last?.classList.contains('sys') ? (last.textContent ?? undefined) : undefined;
    // The same help within the quiet time (mic, then camera), or already on the last line: a short notice instead of a second identical row.
    const added = shouldShowDeviceLine(lastDeviceLine, r.error, Date.now()) && postDeviceHelp(r.error, lastText, systemLine);
    if (added) lastDeviceLine = { text: deviceHelp(r.error), at: Date.now() };
    // With the chat closed only its last two lines show, so the help is also a notice there; open, the new line is the help.
    if (deviceHelpNeedsNotice(added, chatOpen)) notice(deviceHelp(r.error), { key: 'devices-help', ttlMs: 6000 });
  }
}

/** Shows and announces which devices are really on right now. */
function publishDevices() {
  const on = media.local();
  me.mic = on.mic;
  me.cam = on.cam;
  markDevice(micBtn, on.mic);
  markDevice(camBtn, on.cam);
  net.send({ t: 'media', mic: on.mic, cam: on.cam });
  refreshCallPanel();
}

/** A device went away mid-call (unplugged, or taken by another app). The call and the other device carry on. */
function onDeviceLost(device: 'mic' | 'cam') {
  if (device === 'mic') wantMic = false;
  else wantCam = false;
  publishDevices();
  const left = device === 'mic' ? (me.cam ? ' Your camera is still on.' : '') : me.mic ? ' Your microphone is still on.' : '';
  notice(`Your ${device === 'mic' ? 'microphone' : 'camera'} was disconnected.${left}`, { key: `lost-${device}`, ttlMs: 6000 });
}

let blockedHintShown = false;

/**
 * Someone whose browser blocks the camera or microphone still joins conversations and can chat, but others
 * will neither see nor hear them. Say so once, when a conversation opens, instead of waiting for them to press Mic.
 */
async function warnIfDevicesBlocked() {
  if (blockedHintShown) return;
  const states = await Promise.all(
    (['microphone', 'camera'] as const).map((name) =>
      // Not every browser knows these names; treat that as "no news".
      navigator.permissions?.query({ name: name as PermissionName }).then((r) => r.state, () => 'prompt') ?? 'prompt',
    ),
  );
  if (!states.includes('denied')) return;
  blockedHintShown = true;
  notice(
    'Your browser is blocking the camera or microphone, so others cannot see or hear you. Allow it in the site settings (the icon by the address bar). You can still chat here.',
    { key: 'devices-blocked', ttlMs: 12_000 },
  );
}

/** Your own desk's id while its video view is due (you have stayed on it), otherwise null. Set from desk presence each frame. */
let deskView: string | null = null; // (any desk space, yours or not)
/** The name of the meeting room you are in on your own, while its one-tile view is due, otherwise null. */
let roomView: string | null = null;

/** Your own tile: the same in the conversation and at your desk. */
function selfTile(): TileInfo {
  return { id: me.id, name: me.name, mic: me.mic, cam: me.cam, avatar: me.avatar.frames.down[0], status: me.status, stream: media.localVideo(), self: true, talking: media.selfTalking() };
}

function refreshCallPanel() {
  refreshShare();
  const plan = panelPlan({ conversation: conversation ? conversation.label : null, deskConversation: !!conversation?.context.startsWith('desk:'), desk: deskView ? deskTitle(deskView) : null, room: roomView });
  if (plan.kind === 'none') {
    callPanel.render(null, [], false);
    return;
  }
  if (plan.kind === 'desk') {
    // At a desk (or a room) with nobody linked: just you, with the mic and camera buttons. Nothing is turned on or sent.
    callPanel.render(plan.heading, [selfTile()], false, 'desk');
    return;
  }
  if (!conversation) return;
  const streams = media.streams();
  const talking = media.outlined();
  const tiles: TileInfo[] = [];
  for (const id of conversation.members) {
    const p = id === me.id ? me : others.get(id);
    if (!p) continue;
    const self = p === me;
    // In big meetings only some people send video, so everyone else shows as an avatar.
    const sendsVideo = !conversation.video || conversation.video.includes(p.id);
    tiles.push({
      id: p.id, name: p.name, mic: p.mic, cam: p.cam && sendsVideo, status: p.status,
      avatar: p.avatar.frames.down[0],
      stream: self ? media.localVideo() : streams.get(p.id) ?? null,
      self,
      talking: self ? media.selfTalking() : talking.has(p.id),
      sharing: conversation.shares?.some((sh) => sh.sharer === p.id),
      connecting: !self && !!media.tileState(p.id, p.mic, performance.now())?.showText,
    });
  }
  callPanel.render(plan.heading, tiles, convFull, 'conversation');
}

// ------------------------------------------------------------------ screen sharing

type ShareStatus = 'idle' | 'picking' | 'sharing';
let shareStatus: ShareStatus = 'idle';
/** Stop messages sent whose `shareState` reply has not come yet. */
let stopsAwaited = 0;
/** The share this viewer clicked to watch large (in memory only). */
let pickedShare: string | null = null;
/** Your own share is open large in the app, so you can draw on it. In memory only. */
let selfLarge = false;
/** Everyone's pen strokes on the shares you can see. Nothing is kept once they fade or the share ends. */
const inkStore = new InkStore();
const lastDrawing = new Map<string, boolean>();
const inkColorOf = (id: string) => conversation?.ink?.[id] ?? 0;

function setSelfLarge(on: boolean) {
  selfLarge = on;
  if (!on && shareStage.penOn) shareStage.setPen(false);
  refreshCallPanel();
}

/** Drops ink for shares that ended or were switched off, and ends the lines of people who left the conversation. */
function syncInk() {
  const shares = conversation?.shares ?? [];
  const live = new Set(shares.map((sh) => sh.shareId));
  for (const id of inkStore.shareIds()) if (!live.has(id)) inkStore.dropShare(id);
  for (const id of [...lastDrawing.keys()]) if (!live.has(id)) lastDrawing.delete(id);
  for (const sh of shares) {
    if (lastDrawing.get(sh.shareId) === true && !sh.drawing) inkStore.dropShare(sh.shareId);
    lastDrawing.set(sh.shareId, sh.drawing);
  }
  const members = new Set(conversation?.members ?? []);
  const now = performance.now();
  for (const d of inkStore.drawers()) if (d !== me.id && !members.has(d)) inkStore.endFrom(d, now);
  shareStage.wakeInk();
}
let seenShares: string[] = [];
let sizeTimer = 0;

function toggleShare() {
  if (shareStatus === 'sharing') endShare();
  else if (shareStatus === 'idle') void startShare();
}

async function startShare() {
  shareStatus = 'picking';
  refreshCallPanel();
  // getDisplayMedia is called inside the click's own turn: the browser wants a user gesture.
  const r = await shareScreen();
  if (r.ok && signedOutShown()) {
    // The sign-in ended while the picker was open: take what was chosen straight back.
    r.video.stop();
    r.audio?.stop();
    shareStatus = 'idle';
    return;
  }
  if (!r.ok) {
    shareStatus = 'idle';
    if (r.error === 'os') {
      notice('Your computer is blocking screen sharing. Allow screen recording for your browser in your system settings, then try again.', { key: 'share', ttlMs: 12_000 });
    }
    refreshCallPanel();
    return;
  }
  r.video.onended = () => endShare(); // the browser's own Stop sharing bar
  media.setScreen(r.video, r.audio);
  net.send({ t: 'share', on: true, audio: !!r.audio, w: r.w, h: r.h });
  let sent = { w: r.w, h: r.h };
  clearInterval(sizeTimer);
  sizeTimer = window.setInterval(() => {
    const { width, height } = r.video.getSettings();
    if (!width || !height || (width === sent.w && height === sent.h)) return;
    sent = { w: width, h: height };
    net.send({ t: 'share', on: true, audio: !!r.audio, w: width, h: height });
  }, 1000);
  // The button turns into Stop sharing when the server confirms (shareState).
}

function endShare() {
  net.send({ t: 'share', on: false });
  stopsAwaited++;
  stopShareLocally();
}

/** Stops the capture and clears the screen slots. Safe to call more than once. */
function stopShareLocally() {
  clearInterval(sizeTimer);
  sizeTimer = 0;
  media.setScreen(null, null);
  shareStatus = 'idle';
  refreshCallPanel();
}

const SHARE_ENDED: Record<string, string> = {
  left: 'Screen sharing stopped because you left the conversation.',
  dnd: 'Screen sharing stopped: Do Not Disturb is on.',
  full: '3 people are already sharing here.',
  arena: 'Screen sharing is closed during a match.',
  status: "Screen sharing stopped because you're away.",
};

/** The Share screen button, the banner and the viewers' stage, as of now. */
function refreshShare() {
  const shares = conversation?.shares ?? [];
  let control: ShareControl = shareStatus;
  if (shareStatus === 'idle') {
    const why = shareUnavailable({
      secure: window.isSecureContext,
      canCapture: !!navigator.mediaDevices?.getDisplayMedia,
      inConversation: !!conversation,
      atDeskOrRoom: !!deskView || !!roomView,
      shares: shares.length,
      inMatch: arena.inMatch(),
      statusOff: devicesOff(me.status) ? (me.status.kind === 'dnd' ? 'dnd' : 'away') : null,
    });
    if (why) control = { unavailable: why };
  }
  shareButton.set(control);
  // With three shares running, the call panel also says it in plain sight (the button's tip needs a hover).
  callPanel.setShareNote((typeof control === 'object' && control.unavailable === MAX_SHARES_NOTE && shareFullControl(shares.length)) || control);
  const sharing = shareStatus === 'sharing' && shares.some((sh) => sh.sharer === me.id);
  if (!sharing) selfLarge = false;
  callPanel.setSharingBanner(shareStatus === 'sharing' ? media.localScreen() : null, !conversation || conversation.members.length < 2, selfLarge);

  const plan = stagePlan({ shares, selfId: me.id, picked: pickedShare, selfLarge }, seenShares);
  pickedShare = plan.picked;
  seenShares = shares.map((sh) => sh.shareId);
  const screens = media.screens();
  const item = (id: string | null): StageItem | null => {
    const sh = shares.find((x) => x.shareId === id);
    if (!sh) return null;
    const self = sh.sharer === me.id;
    return {
      shareId: sh.shareId, sharer: sh.sharer, name: self ? 'You' : others.get(sh.sharer)?.name ?? 'Someone',
      stream: self ? media.localScreen() : screens.get(sh.sharer) ?? null,
      audio: sh.audio && !self, w: sh.w, h: sh.h, drawing: sh.drawing, self, tooFar: shareTooFar(sh.sharer, me.id, links),
    };
  };
  shareStage.render({
    large: item(plan.large),
    thumbs: plan.thumbs.map(item).filter((x): x is StageItem => !!x),
    started: plan.started.filter((id) => id !== plan.large).map((id) => item(id)?.name ?? 'Someone'),
  });
}

function setMode(next: ViewMode) {
  mode = next;
  if (mode === '3d') pitch = 0;
  if (mode === '2d' && document.pointerLockElement) document.exitPointerLock();
  document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => markOn(b, b.dataset.mode === mode));
  minimapEl.hidden = mode !== '3d'; // the small map is under the view switch in first person only
  pointingBoard.place(); // the board's room changes with the view (first person has the small map column); it stays open and the call goes on
  updateHints();
  scheduleHudLayout(); // the side slot starts under the map in first person
  sendState(true);
}

/** What the keys card shows now (view and match); the card is rewritten only when this changes. */
let keysKey = '';

function updateHints() {
  const inMatch = arena.inMatch();
  const key = `${mode}|${inMatch}|${reservationClient.enabled}`;
  if (key !== keysKey) {
    keysKey = key;
    $('keysRows').replaceChildren(...keysCardRows(mode, inMatch, reservationClient.enabled).flatMap((r) => {
      const dt = document.createElement('dt');
      r.keys.forEach((k, i) => {
        if (i) dt.append(document.createTextNode(' '));
        dt.append(Object.assign(document.createElement('kbd'), { textContent: k }));
      });
      return [dt, Object.assign(document.createElement('dd'), { textContent: r.what })];
    }));
  }
  updateLockHint();
}

// The hint line holds one hint at a time (src/hudText.ts hintPriority): the desk hint, the cue for your own desk, or "Click to look around".
// Each caller says whether its hint wants to show; applyHints shows the winner and hides the others (each write only when it changed).
let wantDeskId: string | null = null;
let wantCue: { text: string | null; customize: (() => void) | null } = { text: null, customize: null };
let wantLook = false;
function applyHints() {
  const winner = hintPriority({ deskHint: !!wantDeskId, deskCue: !!wantCue.text, lockHint: wantLook });
  showDeskHint(winner === 'deskHint' ? wantDeskId : null);
  if (winner === 'deskCue') showDeskCue(wantCue.text, wantCue.customize);
  else showDeskCue(null);
  const lock = $('lockHint');
  const hide = winner !== 'lockHint';
  if (lock.hidden !== hide) lock.hidden = hide;
}

/** "Click to look around" wants to show in first person until the mouse is captured, but never under a centre dialog. */
function updateLockHint() {
  wantLook = mode === '3d' && document.pointerLockElement !== canvas && !hudPanels.anyCentre() && !pointingBoard.isOpen;
  applyHints();
}
hudPanels.notify = (text) => notice(text, { key: 'hud-hold', ttlMs: 3000 });
hudPanels.onCentreChange = () => updateLockHint();

// ---------------------------------------------------------------- network

let lastSent = { x: 0, y: 0, a: 0, mode: '2d' as ViewMode, moving: false, at: 0 };

function sendState(force = false) {
  if (!sendGate.open) return; // before this connection's welcome (and the first office) nothing goes out, and lastSent stays
  const now = performance.now();
  const changed =
    Math.abs(me.x - lastSent.x) > 0.01 || Math.abs(me.y - lastSent.y) > 0.01 ||
    Math.abs(me.a - lastSent.a) > 0.02 || me.mode !== lastSent.mode || me.moving !== lastSent.moving;
  if (!force && (now - lastSent.at < SEND_GAP_MS || (!changed && now - lastSent.at < 2000))) return;
  me.mode = mode;
  net.send({ t: 'state', x: me.x, y: me.y, a: me.a, mode, moving: me.moving });
  lastSent = { x: me.x, y: me.y, a: me.a, mode, moving: me.moving, at: now };
}

function onMessage(msg: ServerMsg) {
  if (pets.onMessage(msg)) return;
  switch (msg.t) {
    case 'welcome':
      me.id = msg.id;
      session.isAdmin = !!msg.isAdmin;
      session.token = msg.session ?? '';
      session.canBuild = !!msg.canBuild;
      session.season = msg.season ?? session.season;
      session.tzOffsetMin = msg.tzOffsetMin ?? 0;
      session.clockOffset = msg.now === undefined ? 0 : msg.now - Date.now();
      reservationClient.fromWelcome(msg.reservations);
      session.ice = msg.ice ?? [];
      session.sprites = msg.sprites ?? [];
      welcomeFlow(sendGate, {
        first: () => {
          // After a reconnect the server has forgotten our status: say it again, unless it has run out.
          const mine = expireStatus(myChosen, Date.now());
          setMyStatus(mine);
          if (mine.kind !== 'available' || mine.text) net.send({ t: 'status', ...mine, resume: true });
          net.send({ t: 'statusPrefs', autoMeeting: statusPrefs().autoMeeting });
          speakingReport.reconnected(me.mic);
          if (me.mic || me.cam) net.send({ t: 'media', mic: me.mic, cam: me.cam });
          if (me.cart) net.send({ t: 'cart', on: true }); // the server has forgotten the go-cart too
        },
        rest: () => {
          setSeason(session.season);
          setDeskLooks(msg.deskLooks ?? {}, false); // the office loads right after, with these
          updateCustomObjects(msg.objects ?? [], () => builder.refreshPanel()); // before the office loads: it may place them
          media.setIceServers(session.ice);
          if (msg.office) setOffice(msg.office);
          onWelcome();
          applyBar(true); // your rights are known now: Build and Admin show for those who have them
          showKeysCardFirstTime();
          dropRings();
          others.clear();
          for (const p of msg.players) {
            others.set(p.id, toPlayer(p));
            rejoinQuiet.forget(p.memberId); // already here, not coming back
          }
          pets.reset(msg.companions);
          renderPeople();
          setHelperStatus(msg.helper, msg.helperCooling);
        },
        sendPlace: () => sendState(true),
        load: (token) => void afterWelcome(token, msg.layoutRev, msg.items ?? []),
      });
      try {
        offerCard();
      } catch {
        /* the card is optional */
      }
      break;
    case 'join':
      others.set(msg.player.id, toPlayer(msg.player));
      {
        const line = presenceLine({ t: 'join', name: msg.player.name, returning: rejoinQuiet.isReturning(msg.player.memberId, Date.now()) });
        if (line) systemLine(line);
      }
      renderPeople();
      break;
    case 'leave': {
      const p = others.get(msg.id);
      others.delete(msg.id);
      if (p) {
        rejoinQuiet.forget(p.memberId); // after leaving, their next join is news
      }
      const left = presenceLine({ t: 'leave', name: p?.name });
      if (left) systemLine(left);
      // Same rule as the server: the knock lasts until the person's last tab goes.
      senderLeft(msg.id, p && ![...others.values()].some((o) => o.memberId === p.memberId) ? p.memberId : undefined, p?.name ?? 'They');
      if (walker.targetId === msg.id) {
        stopWalk('stop');
        onWalkEnded('left', false);
      }
      refreshCallPanel();
      renderPeople();
      break;
    }
    case 'jump': {
      const p = others.get(msg.id);
      if (p) p.jumpAt = Date.now();
      break;
    }
    case 'cart': {
      // About me only when the server decided otherwise: a match began, or too many changes.
      const p = msg.id === me.id ? me : others.get(msg.id);
      if (p) p.cart = msg.on || undefined;
      if (p === me) stopCart();
      break;
    }
    case 'state': {
      const p = others.get(msg.id);
      if (!p) return;
      p.tx = msg.x;
      p.ty = msg.y;
      p.ta = msg.a;
      pushSample((p.samples ??= createMotion()), performance.now(), msg.x, msg.y, msg.a, msg.moving);
      if (links.some((l) => l.peer === msg.id)) updateVoiceVolumes();
      if (p.mode !== msg.mode) {
        p.mode = msg.mode;
        renderPeople();
      }
      break;
    }
    case 'chat':
      if (msg.id === me.id && msg.scope !== 'office') sentNearby.heard(msg.text);
      onChat(msg.id, msg.name, msg.text, msg.zone, msg.scope ?? 'office');
      break;
    case 'ice':
      session.ice = msg.ice;
      media.setIceServers(msg.ice);
      break;
    case 'links': {
      firstLinksAt ??= performance.now(); // the server sends one after it accepted our place, also an empty one
      const wasTalking = !!conversation;
      links = msg.links;
      renderer2d.hearingLinks = new Set(links.filter((l) => l.kind === 'conversation' && l.context === 'open').map((l) => l.peer));
      conversation = msg.conversation;
      if (conversation && !wasTalking) {
        void warnIfDevicesBlocked();
        draft = conversationStarted(draft);
        dropNobodyNear();
      }
      convFull = !!msg.full;
      media.setLinks(links, me.id);
      updateVoiceVolumes();
      media.setVideoAllowed(!conversation?.video || conversation.video.includes(me.id));
      updateChatScope();
      syncInk();
      refreshCallPanel();
      break;
    }
    case 'ink':
      inkStore.add(msg, inkColorOf(msg.from), performance.now());
      shareStage.wakeInk();
      break;
    case 'inkClear':
      inkStore.clear(msg.shareId, msg.scope, msg.from);
      shareStage.wakeInk();
      break;
    case 'inkSlow':
      shareStage.pausePen(1000);
      break;
    case 'rtc':
      void media.onSignal(msg.from, msg.data);
      break;
    case 'shareState':
      if (msg.on) {
        // A late reply, after you pressed Stop, must not bring the banner back.
        if (shareStatus !== 'idle') shareStatus = 'sharing';
        refreshCallPanel();
      } else if (msg.reason === 'stopped' && stopsAwaited > 0) {
        // The answer to our own Stop. If Share screen was pressed again before it came, that newer capture must survive.
        stopsAwaited--;
        if (shareStatus === 'idle') refreshCallPanel();
      } else {
        stopShareLocally();
        const text = msg.reason && SHARE_ENDED[msg.reason];
        if (text) notice(text, { key: 'share', ttlMs: 6000 });
      }
      break;
    case 'notify':
      if (msg.kind === 'error' && msg.text === NEARBY_REFUSED) {
        nearbyRefused(); // says it in the page's own words, with the line back in the box
        break;
      }
      try {
        void reach.onNotify(msg).catch(() => {});
      } catch {
        /* a fault there must not cost the in-page notice */
      }
      if (msg.kind === 'error' && msg.text && jamCard.refusal(msg.text)) break; // a refused song shows under the add field
      if (!handleSocialNotify(msg)) onNotify(msg);
      break;
    case 'jam':
      jamClient.onMessage(msg);
      break;
    case 'jamNote':
      notice(msg.text.replace(/\*/g, '"'), { key: 'jam-note', ttlMs: 4000 });
      break;
    case 'reservation':
      reservationClient.onBooking(msg.booking);
      break;
    case 'reservationsGone':
      reservationClient.onGone(msg.ids);
      break;
    case 'reserveResult':
      reservationClient.onResult(msg);
      break;
    case 'pointing':
    case 'pointingPast':
    case 'pointingPatch':
    case 'pointingDetail':
    case 'pointingComment':
    case 'pointingReport':
    case 'pointingRefused':
      pointingClient.onMessage(msg);
      break;
    case 'pointingNote':
      pointingClient.onMessage(msg);
      notice(msg.text, { key: 'pointing-note', ttlMs: 5000 });
      break;
    case 'office':
      setOffice(msg);
      break;
    case 'adminState':
      setAdminState(msg.areaAllowed, msg.buildingEnabled, msg.helperEnabled, msg.arenaEnabled);
      break;
    case 'arena':
      arena.onArena(msg);
      if (!arena.inMatch()) arenaShop.close();
      break;
    case 'arenaShot':
      arena.onShot(msg);
      break;
    case 'arenaYou':
      arena.onYou(msg);
      break;
    case 'arenaBoard':
      arena.onBoard(msg);
      break;
    case 'deskLooks':
      setDeskLooks(msg.looks);
      deskLookPanel.onLooks();
      break;
    case 'deskLookError':
      deskLookPanel.onError(msg.message);
      break;
    case 'season':
      session.season = msg.season;
      setSeason(msg.season);
      repaintOffice();
      break;
    case 'objects':
      updateCustomObjects(msg.objects, () => builder.refreshPanel());
      recompile();
      break;
    case 'items':
      void syncItems(msg.items);
      break;
    case 'helper':
      setHelperStatus(msg.status, msg.cooling);
      break;
    case 'layout':
      void onLayoutPublished(msg.rev, msg.by.name);
      break;
    case 'building':
      session.canBuild = msg.canBuild;
      if (!msg.canBuild) builder.buildingOff(); // before the bar changes: it says why build mode ended
      applyBar();
      setBuilding(msg.enabled);
      break;
    case 'correct':
      stopWalk('correct');
      stopCart();
      me.x = msg.x;
      me.y = msg.y;
      updateVoiceVolumes();
      blocked(msg.reason, msg.areaId, msg.deskId);
      sendState(true);
      break;
    case 'teleport':
      // The server asked us to move (to our desk, or to an invitation); the move itself is ours to make.
      stopWalk('teleport');
      stopCart(); // rolling on would carry you out of the room or desk you were just put in
      me.x = msg.x;
      me.y = msg.y;
      updateVoiceVolumes();
      if (msg.reason === 'arena') {
        if (msg.back) {
          // Back from a match: the way we stood before, in the view we were in.
          const pose = arena.returnPose;
          arena.returnPose = null;
          me.a = pose?.a ?? msg.a ?? me.a;
          pitch = 0;
          setMode(pose?.mode ?? mode);
        } else {
          // A round starts: to the team's spot, in first person, facing the other team.
          if (msg.a !== undefined) me.a = msg.a;
          pitch = 0;
          if (mode !== '3d') setMode('3d');
          arenaShop.close();
        }
      }
      sendState(true);
      break;
    case 'sprites':
      session.sprites = msg.sprites;
      onSprites(msg);
      // Sheets may have changed: redraw everyone who wears one.
      for (const p of [me, ...others.values()]) if (p.avatarChoice.kind !== 'built-in') void applyAvatar(p, p.avatarChoice);
      break;
    case 'presence': {
      if (msg.avatar) {
        // The server may have corrected our own choice, so our own presence counts too.
        const who = msg.id === me.id ? me : others.get(msg.id);
        if (who) void applyAvatar(who, msg.avatar);
      }
      if (msg.id === me.id && msg.status) setMyStatus(msg.status); // e.g. a time-limited status ran out
      const p = others.get(msg.id);
      if (!p) break;
      if (msg.mic !== undefined) p.mic = msg.mic;
      if (msg.cam !== undefined) p.cam = msg.cam;
      if (msg.status) p.status = msg.status;
      refreshCallPanel();
      break;
    }
  }
}

let spawned = false;

/** The notice about a first office that is late or did not load. */
const OFFICE_LOAD_KEY = 'office-load';
const officeCover = new OfficeCover(
  (up) => {
    $('officeCover').hidden = !up;
    $('hud').inert = up;
  },
  () => notice('The office is taking long to load. Until it is here you see a basic one.', { key: OFFICE_LOAD_KEY, ttlMs: 60_000 }),
);

/** Loads the published office before our first position goes out, so we start at its spawn point, not an old one. */
async function afterWelcome(token: number, rev: number | undefined, items: ItemInfo[]) {
  // The place goes out in a `finally` (see send-gate.ts): a load that throws must not leave a hidden tab, where no frame
  // runs, without calls. On a failed first load we carry on from the built-in spawn point.
  let loaded = false;
  await afterWelcomeFlow(sendGate, token, {
    load: async () => {
      await syncItems(items); // before the office loads: it may place them
      loaded = rev === undefined || rev === session.layoutRev || !!(await loadLayout());
    },
    settle: () => {
      if (spawned) return;
      if (!loaded && !sendGate.isCurrent(token)) return false; // the connection went with the load: the next one brings the office
      me.x = SPAWN.x;
      me.y = SPAWN.y;
      spawned = true;
      if (loaded) dropNotice(OFFICE_LOAD_KEY);
      else notice('The office could not be loaded, so you see a basic one. Reload the page to try again.', { key: OFFICE_LOAD_KEY, ttlMs: 60_000 });
      try {
        if (officeCover.up) render(performance.now()); // painted before the cover goes; a hidden tab has no frames to wait for
      } catch (err) {
        console.error('first picture of the office failed', err);
      } finally {
        officeCover.lift();
      }
    },
    sendPlace: () => sendState(true),
    onError: (err) => console.error('office load failed', err),
  });
}

/** Someone published a new layout: fetch it, and say who changed the office. */
async function onLayoutPublished(rev: number, by: string) {
  if (rev <= session.layoutRev) return;
  await loadLayout(rev);
  builder.publishedChanged();
  if (!builder.ownRev(rev)) notice(`${by} updated the office`, { key: 'layout', ttlMs: 4000 });
}

function onChat(id: string, name: string, text: string, zone: string | null, scope: ChatScope) {
  const p = id === me.id ? me : others.get(id);
  if (p) p.bubble = { text, until: performance.now() + BUBBLE_MS };
  const line = document.createElement('div');
  const who = document.createElement('b');
  who.textContent = name;
  who.style.color = p?.look.shirt ?? '#fff';
  if (p && statusId(p.status) !== 'available') line.append(statusBadge(p.status));
  line.append(who, document.createTextNode(` ${text}`));
  if (zone) line.prepend(Object.assign(document.createElement('span'), { className: 'tag', textContent: '🔒' }));
  else if (scope === 'nearby') line.prepend(Object.assign(document.createElement('span'), { className: 'tag', textContent: '👥' }));
  appendLine(line, id === me.id ? 'own' : 'person');
}

function systemLine(text: string): HTMLElement {
  return appendLine(Object.assign(document.createElement('div'), { className: 'sys', textContent: text }), 'system');
}

function appendLine(el: HTMLElement, kind: ChatLineKind): HTMLElement {
  chatLog.append(el);
  touchChat();
  const more = chatBadgeDelta(kind, chatOpen);
  if (more) setUnread(chatUnread + more);
  while (chatLog.childElementCount > 80) chatLog.firstElementChild!.remove();
  chatLog.scrollTop = chatLog.scrollHeight;
  return el;
}

// -------------------------------------------------------------------- HUD

let lastPeopleKey = '';

const peopleList = createPeopleList($('people'), {
  wave: (id) => {
    const p = others.get(id);
    if (!p) return;
    net.send({ t: 'wave', to: id });
    notice(`Waved at ${p.name}`, { key: `waved:${id}`, ttlMs: 1800 });
  },
  ring: (id) => {
    const p = others.get(id);
    if (!p) return;
    net.send({ t: 'ring', to: id });
    notice(`Ringing ${p.name}…`, { key: `ringing:${id}`, ttlMs: 2500 });
  },
  goTo: (id) => {
    const p = others.get(id);
    if (p) startWalk(p);
  },
  stop: () => {
    const p = walker.targetId ? others.get(walker.targetId) : undefined;
    stopWalk('stop');
    notice(`Stopped walking to ${p?.name ?? 'them'}`, { key: 'walk', ttlMs: 2000 });
  },
});

function renderPeople() {
  const list = [me, ...others.values()];
  const near = new Set(
    list.filter((p) => p !== me && Math.hypot(p.x - me.x, p.y - me.y) < NEARBY_RADIUS).map((p) => p.id),
  );
  const key = list.map((p) => `${p.id}${p.name}${p.mode}${near.has(p.id)}${faceKey(p.avatar.frames.down[0])}${p.status.kind}${p.status.preset ?? ''}${p.status.emoji ?? ''}${p.status.until === undefined ? '' : Math.ceil((p.status.until - Date.now()) / 60_000)}${p.status.text ?? ''}${arena.teamOf(p.id) ? 'm' : ''}`).join('|') + online + (walker.targetId ?? '') + arena.inMatch() + builder.active;
  if (key === lastPeopleKey) return;
  lastPeopleKey = key;
  peopleList.render(
    list.map((p) => ({ id: p.id, name: p.name, isMe: p === me, mode: p.mode, near: near.has(p.id), status: p.status, face: p.avatar.frames.down[0] })),
    {
      online,
      now: Date.now(),
      walkingTo: walker.targetId ?? null,
      // Not in a match (nobody can walk then), not to someone in one, and not while building.
      canGoTo: (id) => !arena.inMatch() && !arena.teamOf(id) && !builder.active,
    },
  );
}

// Measuring the overlay forces a layout, so it runs only when what it depends on changed (see createMeasureGate): the area name,
// what is shown, the window size, the mode, the map camera, or a box that changed size (the observer below).
const measureGate = createMeasureGate();
if (typeof ResizeObserver !== 'undefined') {
  const observer = new ResizeObserver(() => measureGate.invalidate());
  for (const id of ['callPanel', 'jamCard', 'placeChip', 'people', 'bar', 'viewToggle', 'minimap', 'chat']) observer.observe($(id));
  // The overlay's zones (src/hudZones.ts) move the pills and the call panel: a zone that changes size changes the map label's room.
  for (const zone of document.querySelectorAll<HTMLElement>('[data-hud-zone]')) observer.observe(zone);
}
window.addEventListener('resize', () => measureGate.invalidate());

/** What the overlay layout depends on that can be read without a layout. */
function layoutKey(): string {
  const cam = mode === '2d' ? renderer2d.screenOf(0, 0) : null;
  const zoom = mode === '2d' ? renderer2d.screenOf(1, 0).x - (cam?.x ?? 0) : 0;
  const jam = $('jamCard');
  return [
    mode, window.innerWidth, window.innerHeight, chipPlace,
    $('callPanel').hidden, jam.hidden, jam.hidden ? '' : jam.matches(':hover, :focus-within'),
    ['statusPanel', 'adminPanel', 'deskLookPanel'].map((id) => $(id).hidden).join(),
    cameraKey(mode, jam.hidden, cam, zoom), // only the music card's desk check reads the camera
    // What the zones pass last wrote to place the pills and the call panel (inline values, read without a layout): a move that changes no size.
    ['--hud-call-left', '--hud-call-max-w', '--hud-call-max-h', '--hud-row2-top', '--hud-call-top', '--hud-pills-left', '--hud-pills-w']
      .map((k) => document.documentElement.style.getPropertyValue(k)).join(),
  ].join('|');
}

/** The place chip's name and private mark as last written: what the layout key follows (the chip's width changes with them). */
let chipPlace = '';

function renderZone() {
  const z = areaAt(me.x, me.y);
  const priv = z?.private ? z : null;
  // The place chip (top left) names where you are in both views, with a lock and "Private" for a private room. A private room also shows its
  // occupancy label on the map in top-down.
  const here = priv ? areaOccupants(priv) : undefined;
  chipPlace = `${z?.name ?? ''}|${priv ? 'p' : ''}|${here ?? ''}`; // the chip's width follows the count too
  setPlaceChip(
    { place: z?.name, isPrivate: !!priv, others: others.size, talking: conversation?.members.length ?? 0, occupants: here },
    firstFew(others.values(), 3, (p) => p.avatar.frames.down[0]),
  );
  renderer2d.areaLabel = priv ? areaLabel(priv) : null;
  const measure = measureGate.shouldMeasure(layoutKey());
  if (measure) {
    // The map's room label keeps clear of the pills zone (area name, arena banner, desk cue) and of the call panel.
    const boxes = (els: readonly (HTMLElement | null)[]) => {
      const out: { x: number; y: number; w: number; h: number }[] = [];
      for (const el of els) {
        const b = el && !el.hidden ? el.getBoundingClientRect() : null;
        if (b && b.width > 0 && b.height > 0) out.push({ x: b.left, y: b.top, w: b.width, h: b.height });
      }
      return out;
    };
    renderer2d.labelAvoid = boxes([document.querySelector<HTMLElement>('[data-hud-zone="pills"]'), $('callPanel'), $('placeChip'), $('people')]);
    // The side panels' slot and the open chat: the label steps sideways around these instead of moving up or down.
    renderer2d.labelAside = boxes([document.querySelector<HTMLElement>('[data-hud-zone="side"]'), document.getElementById('chat')]);
  }
  updateArea(priv);
  wantDeskId = mode === '3d' && !deskCardOpen() ? facedDesk() : null;
  updateLockHint();
  if (!measure) return;
  placeJamCard();
}

/** How many desks a box of the page (CSS pixels) hides on the top-down map. */
function desksUnder(left: number, top: number, width: number, height: number): number {
  const seen = new Set<string>();
  for (let x = left; x <= left + width; x += 12) {
    for (let y = top; y <= top + height; y += 12) {
      const t = renderer2d.tileUnder(x, y);
      if (deskAt(t.x + 0.5, t.y + 0.5)) seen.add(`${t.x},${t.y}`);
    }
  }
  return seen.size;
}

/** The music card sits at the bottom left, and moves to the bottom right when that is the side that would hide desks you could click. */
function placeJamCard() {
  const card = $('jamCard');
  if (card.hidden) return;
  if (mode !== '2d') {
    // First person has no desks to click on a map: the card is always on the left there.
    card.classList.remove('right');
    return;
  }
  const box = card.getBoundingClientRect();
  if (box.width <= 0) return;
  const current = card.classList.contains('right') ? 'right' : 'left';
  const side = jamCardSide(
    current,
    desksUnder(HUD_GAP * 2, box.top, box.width, box.height),
    desksUnder(window.innerWidth - HUD_GAP * 2 - box.width, box.top, box.width, box.height),
    {
      rightBlocked: hudPanels.sideOwner() !== null,
      held: card.matches(':hover, :focus-within'),
    },
  );
  card.classList.toggle('right', side === 'right');
}

/** Paints the office again from the same world, for a change that is not in the world itself (the season). */
function repaintOffice() {
  if (!builder.active) renderer2d.repaint();
  raycaster.rebuild();
}

// A new office arrived: repaint the map, rebuild the first-person view, and drop anything that pointed at the old one.
onWorldChange((w) => {
  if (!builder.active) renderer2d.setWorld(w);
  measureGate.invalidate(); // the desks under the music card may have moved
  raycaster.rebuild();
  hoverDesk = null;
  refreshDeskCard();
  lastPeopleKey = '';
  scheduleHudLayout(); // the office may have a new size: the minimap's room follows it
  walker.replan();
});
onOfficeChange(() => walker.replan());

// ------------------------------------------------------------- Go to (walk to a person)

const walker = new WalkTo();

/** The keys that hand the walking back to the person: movement, and in first person the turn keys too. */
const isMoveKey = (code: string) => /^(Key[WASD]|Arrow(Up|Down|Left|Right))$/.test(code) || (mode === '3d' && (code === 'KeyQ' || code === 'KeyE'));

function stopWalk(reason: WalkCancel) {
  if (!walker.active) return;
  walker.cancel(reason);
  lastPeopleKey = '';
  renderPeople();
}

/** Id and name of the person being walked to (kept for the notice when they are gone). */
let walkId = '';
let walkName = '';

/**
 * Starts walking to someone, or re-aims a walk already going. `goIn` names the room or desk the person said Go in for:
 * the walk enters it only while they are still there (elsewhere private → the door again); the server
 * still decides (Knock, locked). Anything that would end the walk at once is told right away instead.
 */
function startWalk(p: Player, goIn: WalkContext | null = null) {
  if (arena.inMatch() || arena.teamOf(p.id) || builder.active) return;
  if (me.cart) setCart(false); // you go there on foot
  walkId = p.id;
  walkName = p.name;
  const target = { x: p.tx, y: p.ty };
  const rules = walkRules({ me, target, meMemberId: me.memberId, office: officeSnapshot(), goIn });
  if (rules.isGoal(me.x, me.y)) {
    stopWalk('stop');
    onWalkEnded(rules.endReason, false);
    return;
  }
  walker.start(p.id, performance.now(), { goIn, memberId: me.memberId });
  lastPeopleKey = '';
  renderPeople();
  notice(`${goIn ? 'Going in to' : 'Walking to'} ${p.name} · any move key stops`, { key: 'walk', ttlMs: 3000 });
  const away = awayText(p.name, p.status, Date.now());
  if (away) notice(away, { key: 'walk-away', ttlMs: 6000 });
}

/** What the walker says to do this frame (a direction and the most to move), or null when there is none. */
function walkFrame(): { dir: { x: number; y: number }; maxDist: number } | null {
  const id = walker.targetId;
  if (!id) return null;
  const p = others.get(id);
  const r = walker.step({ me, target: p ? { x: p.tx, y: p.ty } : undefined, now: performance.now(), office: officeSnapshot() });
  if (!r) return null;
  if ('end' in r) {
    onWalkEnded(r.end, r.moved);
    return null;
  }
  return r;
}

/** A walk is over by itself (not cancelled): redraw the list and say how it ended. */
function onWalkEnded(reason: WalkEndReason, moved: boolean) {
  lastPeopleKey = '';
  renderPeople();
  const name = walkName;
  const p = others.get(walkId);
  switch (reason) {
    case 'arrived': {
      if (!moved) notice(`You're next to ${name}`, { key: 'walk', ttlMs: 2500 });
      // Their status again, so a call that does not open is not taken for a failure.
      const away = p ? awayText(p.name, p.status, Date.now()) : null;
      if (away) notice(away, { key: 'walk-away', ttlMs: 6000 });
      break;
    }
    case 'door': {
      const rules = p ? walkRules({ me, target: { x: p.tx, y: p.ty }, meMemberId: me.memberId, office: officeSnapshot() }) : null;
      const goInCtx = rules?.targetContext ?? null;
      const ctx = goInCtx ?? '';
      let where = 'in a private space';
      if (ctx.startsWith('area:')) where = `in ${areaById(ctx.slice(5))?.name ?? 'a private room'}`;
      else if (ctx.startsWith('desk:')) {
        const owner = officeSnapshot()?.desks.find((d) => d.id === ctx.slice(5))?.owner;
        where = owner && owner.memberId === p?.memberId ? 'at their desk' : 'at a private desk';
      }
      const id = walkId;
      notice(`${name} is ${where} — Go in`, {
        key: 'walk',
        ttlMs: 8000,
        buttons: [{ label: 'Go in', onClick: () => { const q = others.get(id); if (q && goInCtx) startWalk(q, goInCtx); } }],
      });
      break;
    }
    case 'noPath':
      notice(`Can't find a way to ${name}`, { key: 'walk', ttlMs: 4000 });
      break;
    case 'left':
      notice(`${name} left`, { key: 'walk', ttlMs: 3000 });
      break;
    case 'gone':
      // The list was cleared by a lost connection: "Connection lost" already says it, and they did not leave.
      break;
    case 'stuck':
      notice(`Can't get through to ${name}`, { key: 'walk', ttlMs: 4000 });
      break;
    case 'timeout':
      notice(`Stopped walking to ${name}`, { key: 'walk', ttlMs: 3000 });
      break;
  }
}

// ------------------------------------------------------------- game loop

/**
 * Sets how loud each linked person is. Also called when links, their places or mine change, because a hidden tab or
 * build mode draws no frames and a call must not stay silent (or too loud) until the next one.
 */
function updateVoiceVolumes() {
  applyVoiceVolumes(links, me, others, (peer, gain) => media.setGain(peer, gain));
}

// ------------------------------------------------------------- go-cart

const cart = new CartDriver();
const shiftTap = new ShiftTap();

/** Whether Shift is for the go-cart now: the keys are the game's, and nothing open or in focus wants them. */
function cartKeyFree(): boolean {
  if (!me || !$('join').hidden || officeCover.up || builder.active || arena.inMatch() || pointingBoard.isOpen || shareStage.penOn || pets.menuFor || hudPanels.anyCentre()) return false;
  if (officeKeysQuiet({ quakeOpen: quakeView.isOpen, studioOpen: studio.isOpen })) return false;
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || el === document.body || el === canvas) return true;
  if (typingInField(el)) return false;
  // A focused button of the bar leaves Shift to the game, like the walking keys (closing the keys card puts the focus on its button).
  return shiftFocusFree({
    inBar: hudFocusKind() === 'bar',
    inPanel: !!el.closest('.panel'),
    inCallPanel: !!el.closest('#callPanel'),
    focusVisible: el.matches(':focus-visible'),
  });
}
/** Someone moving through the bar's buttons with Tab may hold Shift a moment before the next Tab: only letting it go counts then. */
const cartWaitsForRelease = () => hudFocusKind() === 'bar' && !!document.activeElement?.matches(':focus-visible');

/** The cart stands still, at once. */
function stopCart() {
  cart.stop();
  if (me?.cart) me.moving = false;
}

/** Gets you into a go-cart, or puts it away. */
function toggleCart() {
  if (cart.mayChange(performance.now())) setCart(!me.cart);
}

function setCart(on: boolean) {
  if (on) stopWalk('key');
  stopCart();
  me.cart = on || undefined;
  net.send({ t: 'cart', on });
}

/** What the cart asks before each small step: walls and furniture, and the doors we expect to be turned away from (the server still decides). */
const cartWorld = {
  blocked: bodyBlocked,
  refused: (x: number, y: number, nx: number, ny: number) => predictEntry(x, y, nx, ny) !== null,
};

function driveCart(dt: number) {
  const { refusedAt } = cart.step(me, cartKeys(mode, held), dt, cartWorld, performance.now());
  const why = refusedAt && predictEntry(me.x, me.y, refusedAt.x, refusedAt.y);
  if (!refusedAt || !why) return;
  if (why === 'locked') blocked(why, undefined, deskAt(refusedAt.x, refusedAt.y)?.id);
  else blocked(why, areaAt(refusedAt.x, refusedAt.y)?.id);
}

function update(dt: number) {
  if (!cartWaitsForRelease() && shiftTap.heldLongEnough(performance.now()) && cartKeyFree() && holdTogglesCart(!!me.cart)) toggleCart();
  if (me.cart && arena.inMatch()) { // the server has put it away as well
    stopCart();
    me.cart = undefined;
  }
  if (builder.active) {
    stopCart();
    builder.update(dt, keys);
    updateOthers(dt);
    updateVoiceVolumes();
    return;
  }
  if (me.cart) {
    driveCart(dt);
    updateOthers(dt);
    updateVoiceVolumes();
    sendState();
    return;
  }
  const run = arena.inMatch() && held('ShiftLeft', 'ShiftRight') ? RUN_MULT : 1; // in the office Shift gets you a go-cart
  let vx = 0, vy = 0;
  if (mode === '2d') {
    vx = +held('KeyD', 'ArrowRight') - +held('KeyA', 'ArrowLeft');
    vy = +held('KeyS', 'ArrowDown') - +held('KeyW', 'ArrowUp');
    if (vx || vy) me.a = Math.atan2(vy, vx);
  } else {
    me.a += (+held('ArrowRight', 'KeyE') - +held('ArrowLeft', 'KeyQ')) * TURN_SPEED * dt;
    const fwd = +held('KeyW', 'ArrowUp') - +held('KeyS', 'ArrowDown');
    const strafe = +held('KeyD') - +held('KeyA');
    const c = Math.cos(me.a), s = Math.sin(me.a);
    vx = c * fwd - s * strafe;
    vy = s * fwd + c * strafe;
  }
  // Go to: with no movement key held, the walker gives the direction. A key always wins.
  let walkMax = Infinity;
  let walkingTo = false;
  if (walker.active) {
    if (held('KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight') || (mode === '3d' && held('KeyQ', 'KeyE')) || arena.inMatch()) {
      stopWalk('key');
    } else {
      const w = walkFrame();
      if (w) {
        vx = w.dir.x;
        vy = w.dir.y;
        walkMax = w.maxDist;
        walkingTo = true;
        if (mode === '2d') me.a = Math.atan2(vy, vx);
        else if (performance.now() - lastMouseLookAt > AUTO_TURN_PAUSE_MS) me.a = turnToward(me.a, Math.atan2(vy, vx), TURN_SPEED * dt);
      }
    }
  }
  const len = Math.hypot(vx, vy);
  // A match holds you still in the buy phase, while tagged out, and in the top-down overview (the server holds you too).
  const walking = len > 0 && !arena.frozen(mode);
  me.moving = walking;
  if (walking) {
    const step = Math.min(WALK_SPEED * run * dt, walkMax) / len;
    const next = moveWithCollision(me.x, me.y, vx * step, vy * step);
    // Go to: the step guard. A step onto a room or desk I may not enter is not taken; the walker plans again.
    const guarded = walkingTo && !walker.allows(me, next, officeSnapshot());
    // Do not walk into a room we expect to be turned away from; the server still decides.
    const refused = guarded ? null : predictEntry(me.x, me.y, next.x, next.y);
    if (guarded) {
      me.moving = false;
    } else if (refused) {
      if (walkingTo) stopWalk('refused');
      if (refused === 'locked') blocked(refused, undefined, deskAt(next.x, next.y)?.id);
      else blocked(refused, areaAt(next.x, next.y)?.id);
      me.moving = false;
    } else {
      Object.assign(me, next);
      me.animT += dt * run;
    }
  }

  updateOthers(dt);

  updateVoiceVolumes();

  sendState();
}

/** Where `sampleAt` put the person being updated; reused, so a frame allocates nothing. */
const shownOther: MotionOut = { x: 0, y: 0, a: 0, speed: 0 };
let othersClock = 0;

/**
 * Other people are shown a moment in the past (`shownTime`), interpolated between the places the server reported, so
 * they glide evenly. Their legs follow their speed. Someone with no place yet is drawn at the last one known (`tx`, `ty`, `ta`).
 */
function updateOthers(dt: number) {
  othersClock = steadyClock(othersClock, dt * 1000, performance.now());
  for (const p of others.values()) {
    if (p.samples && sampleAt(p.samples, shownTime(p.samples, othersClock, dt * 1000), shownOther)) {
      p.x = shownOther.x;
      p.y = shownOther.y;
      p.a = shownOther.a;
    } else {
      p.x = p.tx;
      p.y = p.ty;
      p.a = p.ta;
      shownOther.speed = 0;
    }
    p.moving = shownOther.speed > MOVING_SPEED;
    if (p.moving) p.animT += (dt * shownOther.speed) / WALK_SPEED;
  }
}

/** The small map under the view switch (first person only): its own canvas, sized from the world, drawn at the device's pixel density. */
let minimapSize = '';

function drawMinimap() {
  const s = MINIMAP_SCALE, frame = MINIMAP_FRAME;
  const mw = MAP_W * s, mh = MAP_H * s;
  const w = mw + 2 * frame, h = mh + 2 * frame; // CSS pixels
  const size = `${w}x${h}@${dpr}`;
  if (size !== minimapSize) {
    // The world or the pixel density changed: size the element (its CSS box is what the layout stacks) and its pixels.
    minimapSize = size;
    minimapEl.style.width = `${w}px`;
    minimapEl.style.height = `${h}px`;
    minimapEl.width = Math.round(w * dpr);
    minimapEl.height = Math.round(h * dpr);
  }
  const g = minimapCtx;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#141414'; // the panel colour (--panel): the frame around the map
  g.fillRect(0, 0, w, h);
  g.imageSmoothingEnabled = true;
  g.drawImage(renderer2d.map, frame, frame, mw, mh);
  g.imageSmoothingEnabled = false;
  for (const p of others.values()) {
    g.fillStyle = p.look.shirt;
    g.fillRect(frame + p.x * s - 2, frame + p.y * s - 2, 4, 4);
  }
  const cx = frame + me.x * s, cy = frame + me.y * s;
  g.fillStyle = 'rgba(255, 240, 150, 0.35)';
  g.beginPath();
  g.moveTo(cx, cy);
  g.arc(cx, cy, 22, me.a - 0.58, me.a + 0.58);
  g.fill();
  g.fillStyle = '#fff';
  g.fillRect(cx - 2, cy - 2, 4, 4);
}

/** What Office Arena draws this frame: team rings, tracers and puffs, for the top-down view. */
function arenaFx2d(): Arena2D | null {
  if (!arena.match) return null;
  const t = performance.now();
  return {
    ring: (id) => {
      const team = arena.teamOf(id);
      return team && (arena.isAlive(id) || arena.phase === 'lobby') ? TEAM_COLOR[team] : null;
    },
    tracers: arena.tracers.map((tr) => ({ x0: tr.x0, y0: tr.y0, x1: tr.x1, y1: tr.y1, color: tracerColor(tr), alpha: Math.max(0, (tr.until - t) / 150) })),
    puffs: arena.puffs.map((p) => ({ x: p.x, y: p.y, t: 1 - Math.max(0, (p.until - t) / 600) })),
  };
}

function arenaFx3d(): Fx3D | null {
  if (!arena.match || (!arena.tracers.length && !arena.puffs.length)) return null;
  const t = performance.now();
  return {
    tracers: arena.tracers.map((tr) => ({ x0: tr.x0, y0: tr.y0, x1: tr.x1, y1: tr.y1, color: packColor(tracerColor(tr)) })),
    puffs: arena.puffs.map((p) => ({ x: p.x, y: p.y, t: 1 - Math.max(0, (p.until - t) / 600) })),
  };
}

const openDeskLook = () => deskLookPanel.show();

const lessMotion = matchMedia('(prefers-reduced-motion: reduce)');

function render(now: number) {
  const w = canvas.width, h = canvas.height;
  const people = [me, ...others.values()];
  // Not the lobby and the match-over screen: they can stay open for hours, and only the players stand then.
  const match = arena.phase === 'buy' || arena.phase === 'play' || arena.phase === 'roundEnd';
  stepSeating(people, getWorld(), now, { match, playing: (id) => arena.teamOf(id) !== null, still: lessMotion.matches });
  stepCarts(people, now, lessMotion.matches);
  arena.prune();
  arenaHud.update(now);
  arenaBoard.update(now);
  arenaShop.update();
  // Which desk space you are in: a strong highlight top-down, and the "Your desk" cue in both views.
  const { highlight, view } = deskPresenceNow(me, now);
  // Members decorate their own desk, also while building is off; guests have no desk to decorate.
  // A stable handler (not a new closure per frame), so the cue and the heading button are written only when something changed.
  const cueText = view ? null : deskCueText(highlight); // once the desk view is open its heading says "Your desk"
  const cueCustomize = highlight?.mine && !me.memberId.startsWith('eph-') ? openDeskLook : null;
  if (cueText !== wantCue.text || cueCustomize !== wantCue.customize) {
    wantCue = { text: cueText, customize: cueCustomize };
    applyHints();
  }
  callPanel.setCustomize(view && view === myDeskId() && !me.memberId.startsWith('eph-') ? openDeskLook : null);
  const room = roomViewNow(me, now);
  if (view !== deskView || room !== roomView) {
    deskView = view;
    roomView = room;
    refreshCallPanel(); // the desk or room view opens or closes
    refreshShare(); // alone at your desk or in a meeting room the Share button works; alone on the open floor it does not
  }
  pets.frame();
  if (view3d.hidden !== (mode === '2d')) view3d.hidden = mode === '2d';
  if (mode === '2d') {
    renderer2d.companions = pets.list;
    renderer2d.deskTags = deskTags(hoverDesk);
    renderer2d.arena = arenaFx2d();
    renderer2d.deskPresence = highlight && { tiles: highlight.tiles, mine: highlight.mine };
    renderer2d.render(ctx, w, h, zoom, dpr, me, people, now);
    const menuKey = pets.menuFor && JSON.stringify(pets.menuFor);
    const open = menuKey && pets.list.find((c) => JSON.stringify(c.target) === menuKey);
    if (open) {
      const at = renderer2d.screenOf(open.x, open.y);
      pets.placeMenu(at.x, at.y + 18);
    }
  } else {
    raycaster.companions = pets.list;
    raycaster.resize(w, h);
    raycaster.extraLight = extraLight(getWorld(), me.x, me.y, session.season, Date.now(), session.clockOffset, session.tzOffsetMin);
    // Jam Rooms carry a note mark on their label, Pointing Rooms a diamond, whether or not you are inside.
    raycaster.markers = [
      ...deskMarkers(),
      ...getWorld().areas.filter((a) => a.jam).map((a) => {
        const [x0, y0, x1, y1] = a.rects[0];
        return { x: (x0 + x1 + 1) / 2, y: (y0 + y1 + 1) / 2, text: `\u266A ${a.name}` };
      }),
      ...getWorld().areas.filter((a) => a.pointing).map((a) => {
        const [x0, y0, x1, y1] = a.rects[0];
        return { x: (x0 + x1 + 1) / 2, y: (y0 + y1 + 1) / 2, text: `\u25C6 ${a.name}` };
      }),
    ];
    raycaster.fx = arenaFx3d();
    raycaster.still = lessMotion.matches;
    if (me.cart) pitch = easeIntoCart(pitch, now - lastPitchAt, lessMotion.matches); // a steeper view eases into the cart's range
    lastPitchAt = now;
    // Tagged out, you watch through a teammate's eyes: their place and facing, with you as one of the people in view.
    const watched = arena.spectateTarget();
    const eyes = (watched && others.get(watched)) || me;
    const labels = raycaster.render(eyes, eyes === me ? [...others.values()] : [me, ...[...others.values()].filter((o) => o !== eyes)], Date.now(), eyes === me ? pitch + (lessMotion.matches ? 0 : cart.shake(performance.now())) : 0, now);
    ctx.clearRect(0, 0, w, h); // the picture is in #view3d underneath; this canvas holds only the overlay
    // Labels are laid out in CSS pixels.
    ctx.save();
    ctx.scale(dpr, dpr);
    const sx = w / dpr / raycaster.w, sy = h / dpr / raycaster.h;
    for (const m of raycaster.markerLabels) drawNameTag(ctx, m.text, m.x * sx, m.y * sy, 16, m.dot);
    lastLabels3d = labels.map((l) => ({ x: l.x * sx, player: l.player }));
    lastCompanions3d = raycaster.companionLabels.map((l) => ({ x: l.x * sx, d: l.d, c: l.companion }));
    // Pets' names, mood marks and reactions, and the "Press X" chip, over the first-person picture.
    for (const l of raycaster.companionLabels) {
      const c = l.companion, x = l.x * sx, bottom = l.bottom * sy, art = (l.unit * sy * c.size) / 32;
      if (c.label && l.d < 8) drawNameTag(ctx, c.label, x, bottom + 14, 13);
      if (c.mood) drawMoodMark(ctx, c.mood, now, x, bottom - 16 * art, art, c.seed);
      if (c.reaction) drawReaction(ctx, c.reaction.action, c.reaction.t, x, bottom, art, c.reaction.grew);
      if (c.chip || c.far) drawPressX(ctx, x, bottom - 20 * art, c.far ? 'Walk closer' : 'Press X');
    }
    if (pets.menuFor) pets.placeMenu(w / dpr / 2, h / dpr / 2 + 30);
    for (const l of labels) {
      const top = drawNameTag(ctx, l.player.name, l.x * sx, l.y * sy - 4, 18, l.player.status);
      const why = l.player === me ? null : whyNotText(me, l.player);
      if (why) drawWhyNot(ctx, why, l.x * sx, top + Math.max(14, Math.round(18 * 0.78)) + 8);
      if (l.player.bubble && l.player.bubble.until > now) drawBubble(ctx, l.player.bubble.text, l.x * sx, top);
      // A small marker in the team's colour over the heads of match players.
      const team = arena.teamOf(l.player.id);
      if (team) {
        const mx = l.x * sx, my = top - 12;
        ctx.fillStyle = TEAM_COLOR[team];
        ctx.beginPath();
        ctx.moveTo(mx - 7, my - 8);
        ctx.lineTo(mx + 7, my - 8);
        ctx.lineTo(mx, my + 4);
        ctx.closePath();
        ctx.fill();
      }
    }
    drawMinimap();
    ctx.restore();
  }
}

function resize() {
  const next = window.devicePixelRatio || 1;
  if (next !== dpr) {
    zoom = rescale(zoom, dpr, next);
    dpr = next;
  }
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  ctx.imageSmoothingEnabled = false;
}

/** Moving the window to another screen (or browser zoom) changes the pixel ratio without a resize event on some browsers. */
function watchPixelRatio() {
  const query = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
  query.addEventListener('change', () => {
    resize();
    watchPixelRatio();
  }, { once: true });
}

/** Waits (briefly) for the interface font, so the first name tags are measured with it. */
async function loadUiFont() {
  const loaded = Promise.all([document.fonts.load('500 14px Inter'), document.fonts.ready]).catch(() => {});
  await Promise.race([loaded, new Promise((resolve) => setTimeout(resolve, 2000))]);
  // Name widths measured before Inter was there are wrong: drop them now, and again whenever a font file finishes loading later
  // (the Latin-extended file loads only when a name needs it).
  clearNameTagWidths();
  document.fonts.addEventListener('loadingdone', clearNameTagWidths);
}

/** This visit's sign-in at a provider; null when people do not sign in that way. Set once, when the page starts. */
let oidcSession: OidcSession | null = null;

/**
 * Where people sign in at a provider: when the sign-in runs out during a visit (the cookie is gone, or a day has passed) the call
 * goes on, but pictures stop loading and what goes through the builder's address does not save. One notice says so, with a button
 * that signs in again in a new tab; it goes when the office answers well again (or the tab is shown and the answer is good).
 */
function watchSignInRunningOut() {
  const KEY = 'sign-in-again';
  watchAnswers({
    ended: () => notice(
      "Your sign-in has run out. Your call goes on. Until you sign in again, new pictures don't load, and building, the studio and uploads don't save.",
      { key: KEY, ttlMs: 24 * 3_600_000, buttons: [{ label: 'Sign in (new tab)', onClick: () => signInInNewTab() }] },
    ),
    renewed: () => dropNotice(KEY),
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') askAgain();
  });
  // The sign-in tab may be its own window or on another screen, so this tab is never "shown" again: coming back to it is a focus.
  window.addEventListener('focus', askAgain);
}

async function start() {
  // `?perf` or `#perf` (then remembered on this device until `?perf=0`): a frame-time readout from page load, so it also shows on
  // the join card. Without either, nothing is created and the frame costs one boolean check.
  const perfChoice = perfDecision(location.search, location.hash, readLocal(PERF_KEY));
  if (perfChoice.store !== 'keep') writeLocal(PERF_KEY, perfChoice.store === 'on' ? '1' : null);
  const perf = perfChoice.on ? createPerfHud() : null;
  // Before the join card: the admin key is out of the address (and its history entry) from page load.
  const admin = takeAdminKey();
  await loadUiFont();
  resize();
  window.addEventListener('resize', resize);
  watchPixelRatio();

  // Behind a company portal the account says who this is, before the join card (nothing is asked without a portal).
  // Where people sign in at a provider, the same question comes first, and a signed-out person meets one small card, never the join card.
  const portalSession = openPortalSession({ notice: (text, opts) => notice(text, opts), card: showSignedOut });
  oidcSession = portalSession ? null : openOidcSession({ notice: (text, opts) => notice(text, opts), card: showSignedOut });
  const who = portalSession ? await portalSession.start() : oidcSession ? await oidcSession.start() : undefined;
  if (who) useMemberId(who.memberId);
  if (oidcSession) document.documentElement.dataset.signedIn = ''; // the join card may show now (src/style.css)
  const profile = await showJoinScreen(oidcSession ? { accountName: who?.name } : { fixedName: who?.name });
  me = {
    id: 'local', memberId: getMemberId(), name: profile.name, look: profile.look, avatar: makeAvatar(profile.look),
    avatarChoice: profile.avatar,
    x: SPAWN.x, y: SPAWN.y, a: -Math.PI / 2, tx: SPAWN.x, ty: SPAWN.y, ta: 0, mode: '2d', moving: false, animT: 0,
    mic: false, cam: false, status: { kind: 'available' },
  };
  $('hud').hidden = false;
  officeCover.raise();
  setMode('2d');
  systemLine(`Welcome, ${me.name}! Walk up to someone to start a conversation, or into a meeting room for a private one.`);

  net.onMessage = onMessage;
  net.onStatus = (isOnline) => {
    online = isOnline;
    sendGate.lose(); // a new socket or a lost one: no place goes out until its welcome has been handled
    stopCart();
    firstLinksAt = null;
    sentNearby.clear(); // no answer comes on a new connection
    if (isOnline) {
      if (connectionNews.up()) rejoinQuiet.back(Date.now());
    } else {
      connectionNews.down();
      rejoinQuiet.lost([...others.values()].map((p) => p.memberId), Date.now()); // ids change per connection; member ids do not
      others.clear();
      arena.onArena({ t: 'arena', match: null });
      jamClient.onMessage({ t: 'jam', room: null });
      reservationClient.onDisconnect(); // what was asked will never be answered
      pointingClient.reset(); // closes the board and the cue; the server sends a fresh snapshot after reconnecting
      links = [];
      conversation = null;
      convFull = false;
      stopsAwaited = 0;
      selfLarge = false;
      if (shareStatus !== 'idle') stopShareLocally(); // the server dropped the share with the connection
      media.setLinks([], me.id);
      updateChatScope();
      refreshCallPanel();
    }
    renderPeople();
  };
  if (callDebugOn(location.search)) startCallDebug(media, (id) => others.get(id)?.name ?? id);
  media.onSignalOut = (to, data) => net.send({ t: 'rtc', to, data });
  media.onChange = refreshCallPanel;
  shareStage.onPick = (id) => {
    pickedShare = id;
    refreshCallPanel();
  };
  shareStage.onScreenVolume = (sharer, value) => media.setScreenGain(sharer, value);
  shareStage.bindInk({
    store: inkStore,
    selfId: () => me.id,
    colorOf: inkColorOf,
    nameOf: (id) => others.get(id)?.name ?? 'Someone',
  });
  shareStage.onInk = (m) => net.send(m);
  shareStage.onInkClear = (shareId, scope) => net.send({ t: 'inkClear', shareId, scope });
  shareStage.onInkAllow = (shareId, on) => net.send({ t: 'inkAllow', shareId, on });
  shareStage.onPenChange = (on) => {
    if (on) keys.clear();
  };
  // Clicking the call panel frees the mouse in first person, so the buttons and the stage can be used.
  $('callPanel').addEventListener('pointerdown', () => document.exitPointerLock());
  media.onDeviceLost = onDeviceLost;
  media.onSpeaking = (speaking) => {
    speakingReport.want(speaking);
  };
  initStatus({
    send: (m) => net.send(m), current: () => me.status, apply: setMyStatus, statusOf: (id) => others.get(id)?.status,
    name: () => me.name, avatar: () => me.avatar.frames.down[0], keysQuiet: () => quakeView.isOpen,
  });
  initOfficeUi({
    send: (m) => net.send(m),
    people: () => [me, ...others.values()].map((p) => ({ memberId: p.memberId, name: p.name })),
    me: () => ({ memberId: me.memberId, x: me.x, y: me.y, a: me.a }),
  });
  void applyAvatar(me, profile.avatar);
  // `page` is this load's own key, kept in memory only: session storage would be copied by "Duplicate tab", and the
  // duplicate must count as another page, not as this one coming back.
  joinMsg = { t: 'join', name: me.name, look: me.look, memberId: getMemberId(), avatar: profile.avatar, admin, page: newMemberUuid() };
  portalSession?.attach(net, switchEverythingOff);
  oidcSession?.attach(net, switchEverythingOff);
  if (oidcSession) watchSignInRunningOut();
  net.connect(joinMsg);
  renderPeople();
  // The browser knows before the socket does: network gone, network back, the page waking from sleep.
  window.addEventListener('offline', () => net.drop());
  window.addEventListener('online', () => net.checkNow());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') net.checkNow();
  });

  let last = performance.now();
  let hudTimer = 0;
  const frame = (now: number) => {
    const sinceLast = now - last;
    const dt = Math.min(0.05, sinceLast / 1000);
    last = now;
    if (officeCover.up) {
      requestAnimationFrame(frame); // nothing moves or is drawn in an office that is not the one being entered
      return;
    }
    const t0 = perf ? performance.now() : 0;
    update(dt);
    if (!quakeView.isOpen) render(now); // under the Quake layer nothing shows; update() goes on, so the call, hearing and people do too
    if (perf && sinceLast < 1000) perf.frame(sinceLast, performance.now() - t0, links.length > 0, now);
    if ((hudTimer += dt) > 0.25) {
      hudTimer = 0;
      renderZone();
      renderPeople();
      arenaPanel.update();
      pointingClient.tick();
      pointingBoard.tickClock();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

start();
