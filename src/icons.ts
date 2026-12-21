// Small line icons for the bar, the top row and the call and share buttons. Fixed strings (never built from user text), drawn in the button's color; the
// slash shows only on a button with the `off` class.
const ATTRS = 'viewBox="0 0 24 24" aria-hidden="true" focusable="false"';

const ICONS = {
  mic: `<svg ${ATTRS}><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/><line class="slash" x1="4" y1="4" x2="20" y2="20"/></svg>`,
  cam: `<svg ${ATTRS}><rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3z"/><line class="slash" x1="4" y1="4" x2="20" y2="20"/></svg>`,
  screen: `<svg ${ATTRS}><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>`,
  screenOff: `<svg ${ATTRS}><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/><line class="slash" x1="4" y1="4" x2="20" y2="20"/></svg>`,
  speaker: `<svg ${ATTRS}><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/></svg>`,
  speakerOff: `<svg ${ATTRS}><path d="M4 9v6h4l5 4V5L8 9z"/><line class="slash" x1="4" y1="4" x2="20" y2="20"/></svg>`,
  pen: `<svg ${ATTRS}><path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="M14 7l3 3"/></svg>`,
  pin: `<svg ${ATTRS}><path d="M9 4h6l-1 6 3 3H7l3-3z"/><path d="M12 13v7"/></svg>`,
  clear: `<svg ${ATTRS}><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/></svg>`,
  build: `<svg ${ATTRS}><path d="M14 6l4 4M4 20l9-9M13 4l7 7-3 3-7-7z"/></svg>`,
  // The bar and the top row (ui-redesign): the same 24 px grid, round caps and joins; the button's CSS sets the stroke.
  chat: `<svg ${ATTRS}><path d="M4 5h16v11H9l-5 4z"/></svg>`,
  desk: `<svg ${ATTRS}><path d="M3 10h18M5 10v9M19 10v9M9 10V6h6v4"/></svg>`,
  face: `<svg ${ATTRS}><circle cx="12" cy="12" r="8"/><path d="M9 10v1M15 10v1M9 15c2 1.5 4 1.5 6 0"/></svg>`,
  paw: `<svg ${ATTRS}><circle cx="7" cy="9" r="1.6"/><circle cx="12" cy="6.5" r="1.6"/><circle cx="17" cy="9" r="1.6"/><path d="M8 17c0-3 2-5 4-5s4 2 4 5c0 2-8 2-8 0z"/></svg>`,
  calendar: `<svg ${ATTRS}><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01"/></svg>`,
  flag: `<svg ${ATTRS}><path d="M5 21V4h11l-2 4 2 4H5"/></svg>`,
  keys: `<svg ${ATTRS}><rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10"/></svg>`,
  map: `<svg ${ATTRS}><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14"/></svg>`,
  eye: `<svg ${ATTRS}><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>`,
  place: `<svg ${ATTRS}><path d="M12 21s-6.5-5.6-6.5-10.5a6.5 6.5 0 0 1 13 0C18.5 15.4 12 21 12 21z"/><circle cx="12" cy="10.5" r="2.3"/></svg>`,
  people: `<svg ${ATTRS}><circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0M16 5a3 3 0 0 1 0 6M18 14a5 5 0 0 1 3 6"/></svg>`,
  admin: `<svg ${ATTRS}><path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/></svg>`,
  leave: `<svg ${ATTRS}><path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9"/></svg>`,
  info: `<svg ${ATTRS}><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>`,
  // The people list's row buttons.
  wave: `<svg ${ATTRS}><path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V11M11 11V4.5a1.5 1.5 0 0 1 3 0V11M14 11V6a1.5 1.5 0 0 1 3 0v7.5c0 4-2.5 6.5-6 6.5-2.6 0-4.2-1.2-5.5-3.5l-1.6-2.8a1.5 1.5 0 0 1 2.5-1.6L8 14"/></svg>`,
  bell: `<svg ${ATTRS}><path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4"/></svg>`,
  walk: `<svg ${ATTRS}><path d="M4 12h14M13 6l6 6-6 6"/></svg>`,
  stop: `<svg ${ATTRS}><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`,
  lock: `<svg ${ATTRS}><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`,
} as const;

export type IconName = keyof typeof ICONS;

/** The icon's markup, to be set as a button's `innerHTML`. */
export const icon = (name: IconName): string => ICONS[name];

/** Every picture's name, once (the accessibility test walks them). */
// `Object.keys` lists strings; the keys of ICONS are exactly IconName, so the narrowing is safe.
export const ICON_NAMES: readonly IconName[] = Object.keys(ICONS) as IconName[];
