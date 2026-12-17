import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { apply, ana, ben, started, view, withTickets } from './pointing-board-fixture';
import { cardState, signature } from '../../src/pointing/task-card';
import { ICON_NAMES, icon } from '../../src/icons';
import { contrast, cssRule, cssVars } from './pointing-css';

const task = (v: ReturnType<typeof view>, key: string) => v.tasks.find((t) => t.key === key)!;
const on = { enabled: true, pending: false };

describe('cardState', () => {
  it('the top of the queue in stack mode is "top"; the others are dimmed and cannot be dragged', () => {
    const v = view(withTickets());
    const a = cardState(v, 'p1', task(v, 'A-1'), on);
    expect(a.top).toBe(true);
    expect(a.dimmed).toBe(false);
    const b = cardState(v, 'p1', task(v, 'A-2'), on);
    expect(b.top).toBe(false);
    expect(b.dimmed).toBe(true);
    expect(b.draggable).toBe(false);
  });

  it('with stack mode off nothing is top or dimmed', () => {
    const v = view(apply(withTickets(), ana, { op: 'stack', on: false }));
    for (const k of ['A-1', 'A-2', 'A-3']) {
      const c = cardState(v, 'p1', task(v, k), on);
      expect(c.top).toBe(false);
      expect(c.dimmed).toBe(false);
    }
  });

  it('only the turn holder can pick a card up, and only while the board is live', () => {
    const v = view(started());
    expect(v.head.turn).toBe('p2');
    const a2 = task(v, 'A-2');
    expect(cardState(v, 'p2', a2, on).draggable).toBe(true); // A-2 is the top of the queue now
    expect(cardState(v, 'p3', a2, on).draggable).toBe(false);
    expect(cardState(v, 'p2', a2, { enabled: false, pending: false }).draggable).toBe(false);
  });

  it('a card whose drop is still being placed shows it and cannot be picked up again', () => {
    const v = view(started());
    const c = cardState(v, 'p2', task(v, 'A-2'), { enabled: true, pending: true });
    expect(c.pending).toBe(true);
    expect(c.draggable).toBe(false);
  });

  it('only the last placed ticket carries the last-placed mark; it is never the top', () => {
    const v = view(started());
    const placed = cardState(v, 'p2', task(v, 'A-1'), on);
    expect(placed.lastPlaced).toBe(true);
    expect(placed.top).toBe(false);
    expect(cardState(v, 'p2', task(v, 'A-2'), on).lastPlaced).toBe(false);
  });

  it('carries the tag and the comment count', () => {
    const v = view(withTickets());
    const c = cardState(v, 'p1', task(v, 'A-1'), on);
    expect(c.tag?.id).toBe('ready-for-dev');
    expect(c.comments).toBe(0);
  });

  it('a person who is not listed sees every card read-only', () => {
    const v = view(started());
    for (const t of v.tasks) expect(cardState(v, null, t, on).draggable).toBe(false);
  });
});

describe('signature', () => {
  it('changes with the ticket and with what the person may do, not with other tickets', () => {
    const v = view(started());
    const a2 = task(v, 'A-2');
    const mine = signature(a2, cardState(v, 'p2', a2, on));
    const theirs = signature(a2, cardState(v, 'p3', a2, on));
    expect(mine).not.toBe(theirs);
    const moved = view(apply(started(), ben, { op: 'tag', task: a2.id, tag: 'blocked' }));
    const a2b = task(moved, 'A-2');
    expect(signature(a2b, cardState(moved, 'p2', a2b, on))).not.toBe(mine);
    expect(signature(a2, cardState(v, 'p2', a2, on))).toBe(mine);
  });
});

describe('the info button of a ticket (a quiet icon, not an italic letter in a dark disc)', () => {
  const src = readFileSync('src/pointing/task-card.ts', 'utf8');
  const vars = cssVars();
  const info = cssRule('#pointingBoard .pbInfo');
  const onTop = cssRule('#pointingBoard .pbCard.top .pbInfo');

  it('draws the bar\'s stroke icon "info" (a circle and an i), set from the fixed icon string', () => {
    expect(ICON_NAMES).toContain('info');
    expect(icon('info')).toMatch(/<circle/);
    expect(src).toMatch(/icon\('info'\)/);
    expect(src).not.toMatch(/el\('button', 'pbInfo', 'i'\)/);
  });

  it('keeps its name and tip: "Details of <key>" and "Details"', () => {
    expect(src).toContain('`Details of ${task.key}`');
    expect(src).toContain("info.title = 'Details'");
  });

  it('is at least 24 x 24 px to hit, round, with no italic letter and no disc at rest', () => {
    expect(info).toMatch(/width:\s*24px/);
    expect(info).toMatch(/height:\s*24px/);
    expect(info).toMatch(/border-radius:\s*50%/);
    expect(info).not.toMatch(/italic/);
    expect(info).toMatch(/background:\s*transparent/);
  });

  it('on a dimmed queue card the i takes the full text colour: at the card\'s 0.5 opacity it is still at least 3:1', () => {
    const dimmed = cssRule('#pointingBoard .pbCard.dimmed .pbInfo');
    expect(dimmed).toMatch(/color:\s*var\(--text\)/);
    expect(cssRule('#pointingBoard .pbCard.dimmed')).toMatch(/opacity:\s*0\.5/);
    const hex = (c: number[]) => '#' + c.map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');
    const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const mix = (top: string, under: number[], a: number) => rgb(top).map((v, i) => v * a + under[i] * (1 - a));
    const queue = mix('#ffffff', rgb(vars['--panel']), 0.04); // the queue box: 4% white over the board's --panel
    const icon = hex(mix(vars['--text'], queue, 0.5));
    const card = hex(mix(vars['--raise2'], queue, 0.5));
    expect(contrast(icon, card)).toBeGreaterThanOrEqual(3);
  });

  it('gets a soft round background on hover and a visible focus ring, on the blue top card too', () => {
    expect(cssRule('#pointingBoard .pbInfo:hover')).toMatch(/background:/);
    expect(onTop).toMatch(/color:/);
    expect(cssRule('#pointingBoard .pbCard.top .pbInfo:hover')).toMatch(/background:/);
    expect(cssRule('#pointingBoard .pbCard.top:focus-visible, #pointingBoard .pbCard.top .pbInfo:focus-visible')).toMatch(/outline-color/);
  });

  it('is readable (4.5:1 for the icon, which carries the meaning) on a card and on the blue top card', () => {
    expect(contrast(vars['--muted'], vars['--raise2'])).toBeGreaterThanOrEqual(4.5);
    expect(info).toMatch(/color:\s*var\(--muted\)/);
    expect(onTop).toMatch(/color:\s*#fff/);
    expect(contrast('#ffffff', vars['--accent'])).toBeGreaterThanOrEqual(4.5);
  });

  it('lines up with the "Top" mark: the head row centres both and holds the button\'s height', () => {
    const head = cssRule('#pointingBoard .pbCardHead');
    expect(head).toMatch(/align-items:\s*center/);
    expect(head).toMatch(/min-height:\s*24px/);
    expect(cssRule('#pointingBoard .pbTop')).toMatch(/display:\s*inline-flex/);
  });
});
