// Reads the sizes of the page overlay's pieces and writes the layout values the style sheet uses (--hud-* on the root element, the
// minimap room's height, the bar's More menu). The rules themselves are pure and live in src/hudLayout.ts (hudReserves, barOverflow);
// this file only measures, calls them and writes the answers.
//
// What this file never does: set `hidden` on a panel, or move a piece in the page. A panel is open or not because the panel manager
// (src/hudPanels.ts) says so, and the music card changes side only by a class (moving it would reload its player). The More menu's
// own element changes live in src/hudMore.ts.
//
// No resize loop (review E8, N2). Everything here runs in ONE animation frame that is requested, never run, by an observer callback
// or an event, so nothing is written inside a callback. In that frame the pass reads everything first, computes, then writes, and
// each value is written only when it differs from the last one written. The numbers read are widths and heights that the written
// values do not change (a person list's width, a pill's own size, a card's height), so the pass that a write provokes finds the same
// numbers, writes nothing and the chain stops. Watched, and why:
//   #people          its width (the names) sets the bar's room
//   #modes           its buttons change width with the Status label and when Admin shows (Mutation observer on the same bar)
//   #chat            its height is the bottom-left reserve
//   #jamCard         its height is a reserve; its class (the side) and `hidden` are watched as attributes
//   bottom-centre    the desk hint and the health box set the bottom reserve
//   bottom-right     the Build button and the help set the notices' floor
//   #notices         its content height pushes the side panels up
// Not watched, because its size follows what this file writes: #minimapRoom (its height is computed, not measured), #topright and
// the side slot. The window's size, the view (2D or first person) and a change of the open side panel also schedule a pass.
import { HUD_GAP, barMaxWidth, barOverflow, hudReserves, jamMaxH } from './hudLayout';
import { hudPanels } from './hudPanels';
import { MoreMenu } from './hudMore';

export interface HudZonesDeps {
  view(): '2d' | '3d';
  /** The world's size in tiles (the minimap's room is sized from it). */
  mapSize(): { w: number; h: number };
}

/** The values that changed since `last`, in `next`'s order; `last` is updated to match. Pure: this is what keeps a pass from writing twice. */
export function changedEntries(last: Map<string, string>, next: Record<string, string>): [string, string][] {
  const out: [string, string][] = [];
  for (const [k, v] of Object.entries(next)) {
    if (last.get(k) === v) continue;
    last.set(k, v);
    out.push([k, v]);
  }
  return out;
}

const more = new MoreMenu();
const written = new Map<string, string>();
let deps: HudZonesDeps | null = null;
let frame = 0;

/** Ask for one layout pass in the next animation frame (any number of asks before it share it). */
export function scheduleHudLayout() {
  if (!deps || frame) return;
  frame = requestAnimationFrame(pass);
}

const byId = (id: string) => document.getElementById(id);
const zone = (name: string) => document.querySelector<HTMLElement>(`[data-hud-zone="${name}"]`);
const px = (n: number) => `${Math.ceil(n)}px`;

function pass() {
  frame = 0;
  const hud = byId('hud');
  if (!deps || !hud || hud.hidden) return;
  const root = document.documentElement;
  const size = (e: HTMLElement | null) => (e ? e.getBoundingClientRect() : { width: 0, height: 0 });

  // 1. Read. Nothing below changes the page until the writes.
  const viewW = root.clientWidth, viewH = root.clientHeight;
  const peopleW = size(byId('people')).width;
  const modes = size(byId('modes'));
  const toggle = size(byId('viewToggle'));
  const bar = more.measure();
  const jam = byId('jamCard');
  const card = jam && !jam.hidden ? { side: jam.classList.contains('right') ? ('right' as const) : ('left' as const), h: size(jam).height } : null;
  const notices = byId('notices');
  const map = deps.mapSize();
  const measured = {
    chatH: size(byId('chat')).height,
    bottomRightH: size(zone('bottom-right')).height,
    bottomCentreH: size(zone('bottom-centre')).height,
    noticesH: notices ? notices.scrollHeight : 0,
  };

  // 2. Compute (pure).
  const barMaxW = barMaxWidth(viewW, peopleW);
  const over = bar ? barOverflow({ ...bar, viewW, barMaxW }) : { moved: [], pillW: modes.width };
  const r = hudReserves({
    viewW, viewH, view: deps.view(), mapW: map.w, mapH: map.h, peopleW,
    pillW: over.pillW, viewToggleW: toggle.width, barRowH: Math.max(modes.height, toggle.height),
    card, sideOpen: hudPanels.sideOwner() !== null, ...measured,
  });

  // 3. Write, each value only when it changed.
  more.apply(over.moved);
  const props = changedEntries(written, {
    '--hud-bar-max-w': px(r.barMaxW),
    '--hud-bl-reserve': px(r.blReserve),
    '--hud-br-reserve': px(r.brReserve),
    '--hud-notice-bottom': px(r.noticeBottom),
    '--hud-bottom-reserve': px(r.bottomReserve),
    '--hud-notices-max-h': px(r.noticesMaxH),
    '--hud-minimap-h': px(r.minimapRoomH),
    '--hud-minimap-gap': px(r.minimapRoomH > 0 ? HUD_GAP : 0),
    '--hud-jam-max-h': px(jamMaxH(viewH, measured.chatH)),
  });
  for (const [k, v] of props) root.style.setProperty(k, v);
  // Newest notice stays in view when the box is capped and scrolls.
  if (notices && notices.scrollHeight > notices.clientHeight && notices.scrollTop + notices.clientHeight < notices.scrollHeight) {
    notices.scrollTop = notices.scrollHeight;
  }
}

/** Starts watching the page. Call once, as soon as the overlay's markup exists. */
export function initHudZones(d: HudZonesDeps) {
  deps = d;
  more.init();
  const ro = new ResizeObserver(() => scheduleHudLayout());
  for (const e of [byId('people'), byId('modes'), byId('chat'), byId('jamCard'), zone('bottom-centre'), zone('bottom-right'), byId('notices')]) {
    if (e) ro.observe(e);
  }
  const modes = byId('modes');
  if (modes) new MutationObserver(() => scheduleHudLayout()).observe(modes, { childList: true, characterData: true, subtree: true, attributeFilter: ['hidden'] });
  const box = byId('notices');
  // A capped notices box keeps its size when a notice arrives (it scrolls), so its content is watched as well.
  if (box) new MutationObserver(() => scheduleHudLayout()).observe(box, { childList: true });
  const jam = byId('jamCard');
  if (jam) new MutationObserver(() => scheduleHudLayout()).observe(jam, { attributes: true, attributeFilter: ['class', 'hidden'] });
  window.addEventListener('resize', scheduleHudLayout);
  hudPanels.onSideChange(() => {
    more.syncLit();
    scheduleHudLayout();
  });
  document.fonts?.addEventListener('loadingdone', () => {
    more.invalidate();
    scheduleHudLayout();
  });
  scheduleHudLayout();
}
