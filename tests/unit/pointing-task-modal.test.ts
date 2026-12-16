import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { apply, ana, ben, idOf, started, view, withTickets } from './pointing-board-fixture';
import { NOT_SENT_TEXT, modalStanding, moveChoices } from '../../src/pointing/task-modal';
import { wrapFocusIndex } from '../../src/pointing/dom';
import { tagChoices, nextColor } from '../../src/pointing/tags';
import { TAG_COLORS } from '../../shared/pointing';
import { contrast, cssRule, cssVars } from './pointing-css';

describe('tagChoices', () => {
  it('lists the built-in tags first, then the custom ones, and marks the picked one', () => {
    let s = withTickets();
    s = apply(s, ana, { op: 'newTag', name: 'Spike', color: 'purple' });
    const v = view(s);
    const task = v.tasks[0];
    const c = tagChoices(v, task, true);
    expect(c.map((x) => x.tag.name)).toEqual(['Ready for Dev', 'Needs Updates', 'Blocked', 'Spike']);
    expect(c.filter((x) => x.picked).map((x) => x.tag.id)).toEqual(['ready-for-dev']);
  });

  it('only the host may delete a custom tag, and never a built-in one', () => {
    const s = apply(withTickets(), ana, { op: 'newTag', name: 'Spike', color: 'purple' });
    const v = view(s);
    expect(tagChoices(v, v.tasks[0], true).map((x) => x.deletable)).toEqual([false, false, false, true]);
    expect(tagChoices(v, v.tasks[0], false).every((x) => !x.deletable)).toBe(true);
  });

  it('a ticket with no tag has none picked', () => {
    const s = withTickets();
    const v = view(apply(s, ana, { op: 'tag', task: idOf(s, 'A-1'), tag: null }));
    expect(tagChoices(v, v.tasks[0], false).some((x) => x.picked)).toBe(false);
  });
});

describe('nextColor', () => {
  it('starts at the first colour and wraps', () => {
    expect(nextColor(null)).toBe(TAG_COLORS[0]);
    expect(nextColor(TAG_COLORS[TAG_COLORS.length - 1])).toBe(TAG_COLORS[0]);
  });
});

describe('moveChoices', () => {
  const v = view(started());
  const queued = v.tasks.find((t) => t.key === 'A-2')!; // the top of the queue
  const placed = v.tasks.find((t) => t.key === 'A-1')!;

  it('offers every column, a new column on either side and, for a placed ticket, the queue', () => {
    const m = moveChoices(v, 'p2', placed);
    expect(m.refusal).toBeNull();
    expect(m.choices.map((c) => c.label)).toEqual(['1', 'New column left', 'New column right', 'Back to the queue']);
    expect(m.choices[0]).toMatchObject({ disabled: true, current: true }); // already there
    expect(m.choices[1].to).toEqual({ gap: 0 });
    expect(m.choices[2].to).toEqual({ gap: 1 });
    expect(m.choices[3].to).toEqual({ queue: true });
    expect(m.choices.slice(1).every((c) => !c.disabled)).toBe(true);
  });

  it('a queued ticket cannot go "back to the queue"', () => {
    const m = moveChoices(v, 'p2', queued);
    expect(m.choices.map((c) => c.label)).toEqual(['1', 'New column left', 'New column right']);
    expect(m.choices.every((c) => !c.disabled || c.current)).toBe(true);
  });

  it('is off, with the reason, for someone who may not move it now', () => {
    const m = moveChoices(v, 'p3', queued);
    expect(m.refusal).toBe('not-your-turn');
    expect(m.choices.every((c) => c.disabled)).toBe(true);
    const guest = moveChoices(v, null, queued);
    expect(guest.refusal).toBe('not-listed');
    void ben;
  });
});

describe('wrapFocusIndex (Tab stays inside the details)', () => {
  it('Tab on the last control goes to the first', () => {
    expect(wrapFocusIndex(5, 4, false)).toBe(0);
  });
  it('Shift+Tab on the first control, or on the dialog itself, goes to the last', () => {
    expect(wrapFocusIndex(5, 0, true)).toBe(4);
    expect(wrapFocusIndex(5, -1, true)).toBe(4);
  });
  it('anywhere else the browser steps on by itself', () => {
    expect(wrapFocusIndex(5, 2, false)).toBeNull();
    expect(wrapFocusIndex(5, 2, true)).toBeNull();
    expect(wrapFocusIndex(5, -1, false)).toBeNull();
  });
  it('one control wraps to itself both ways; none gives nothing to jump to', () => {
    expect(wrapFocusIndex(1, 0, false)).toBe(0);
    expect(wrapFocusIndex(1, 0, true)).toBe(0);
    expect(wrapFocusIndex(0, -1, false)).toBeNull();
  });
});

describe('modalStanding', () => {
  const live = { live: true, taskThere: true, ended: false, endedHere: null, typed: '' } as const;

  it('stays while the session is live and the ticket is on the board, typed text or not', () => {
    expect(modalStanding(live)).toBe('live');
    expect(modalStanding({ ...live, typed: 'half a thought' })).toBe('live');
  });

  it('closes when the host deletes the ticket, even with text typed', () => {
    expect(modalStanding({ ...live, taskThere: false, typed: 'hello' })).toBe('close');
  });

  it('keeps the details open with the typed text when the session ends', () => {
    expect(modalStanding({ live: false, taskThere: false, ended: false, endedHere: 'in-room', typed: 'Needs a spike first' })).toBe('ended');
    expect(modalStanding({ live: false, taskThere: false, ended: false, endedHere: 'left', typed: 'Needs a spike first' })).toBe('ended');
  });

  it('closes at the end when nothing was typed, or only spaces', () => {
    expect(modalStanding({ live: false, taskThere: false, ended: false, endedHere: 'in-room', typed: '' })).toBe('close');
    expect(modalStanding({ live: false, taskThere: false, ended: false, endedHere: 'in-room', typed: '  \n ' })).toBe('close');
  });

  it('closes when the session was discarded, not ended', () => {
    expect(modalStanding({ live: false, taskThere: false, ended: false, endedHere: null, typed: 'hello' })).toBe('close');
  });

  it('once shown it stays until Close, even if a new session begins', () => {
    expect(modalStanding({ live: true, taskThere: false, ended: true, endedHere: null, typed: 'hello' })).toBe('ended');
    expect(modalStanding({ live: false, taskThere: false, ended: true, endedHere: null, typed: '' })).toBe('ended');
  });

  it('says why the text was not sent in plain words', () => {
    expect(NOT_SENT_TEXT).toBe('Not sent: the session ended');
  });
});

describe('the ticket details: how they look', () => {
  const modal = readFileSync('src/pointing/task-modal.ts', 'utf8');
  const vars = cssVars();
  const box = cssRule('#pointingBoard .pbDetails');

  it('the head stays in view: the box does not scroll, its body does', () => {
    expect(box).toMatch(/overflow:\s*hidden/);
    expect(cssRule('#pointingBoard .pbModalBody')).toMatch(/overflow-y:\s*auto/);
    expect(cssRule('#pointingBoard .pbModalBody')).toMatch(/min-height:\s*0/);
    expect(cssRule('#pointingBoard .pbDetails .pbModalHead')).toMatch(/flex:\s*none/);
    expect(modal).toMatch(/this\.box\.append\(head, this\.msg, this\.body\)/);
  });

  it('the key is small and muted over a larger title, and the close button is round', () => {
    expect(modal).toMatch(/el\('span', 'pbModalKey'\)/);
    expect(cssRule('#pointingBoard .pbModalKey')).toMatch(/color:\s*var\(--muted\)/);
    expect(cssRule('#pointingBoard .pbDetails .pbModalTitle')).toMatch(/font:\s*800 18px/);
    const close = cssRule('#pointingBoard .pbDetails .pbModalHead .pbClose');
    expect(close).toMatch(/width:\s*32px/);
    expect(close).toMatch(/border-radius:\s*50%/);
  });

  it('the head shows the key in its own span and the title without it', () => {
    expect(modal).toMatch(/setText\(this\.key, task\.key\)/);
    expect(modal).toMatch(/setText\(this\.heading, task\.title\)/);
    expect(modal).toMatch(/headText\.append\(this\.key, this\.heading\)/);
  });

  it('"Add tag" is a button with its class pbTagAdd', () => {
    expect(readFileSync('src/pointing/tags.ts', 'utf8')).toMatch(/el\('button', 'pbTagAdd', 'Add tag'\)/);
  });

  it('the sections are about 16 px apart, and the tag row and the New tag row are apart too', () => {
    expect(cssRule('#pointingBoard .pbModalBody')).toMatch(/gap:\s*16px/);
    expect(cssRule('#pointingBoard .pbTags')).toMatch(/flex-direction:\s*column/);
    expect(cssRule('#pointingBoard .pbTags')).toMatch(/gap:\s*(1[2-9]|2\d)px/);
  });

  it('every button has a shape at rest, disabled or not: a fill that differs from the box and a border', () => {
    const rest = cssRule(':where(#pointingBoard .pbModalBox) button');
    expect(rest).toMatch(/border:\s*1px solid/);
    const fill = /background:\s*var\((--[\w-]+)\)/.exec(rest)?.[1] ?? '';
    expect(fill).not.toBe('');
    expect(vars[fill]).not.toBe(vars['--raise']); // the box is --raise
    const off = cssRule('#pointingBoard .pbModalBox button:disabled');
    expect(off).toMatch(/opacity:\s*1/); // no see-through: the border and fill stay
    expect(off).toMatch(/color:\s*var\(--muted\)/);
    expect(contrast(vars['--muted'], vars['--raise2'])).toBeGreaterThanOrEqual(4.5);
  });

  it('the column the ticket is in is marked for everyone, not by colour alone', () => {
    expect(modal).toMatch(/aria-current/);
    expect(cssRule('#pointingBoard .pbMoveRow button.on')).toMatch(/box-shadow:/);
    expect(cssRule('#pointingBoard .pbMoveRow button.on:disabled')).toMatch(/opacity:\s*1/);
  });

  it('"Add comment" is the main button under the box, at the right', () => {
    expect(modal).toMatch(/el\('button', 'pbPrimary', 'Add comment'\)/);
    expect(cssRule('#pointingBoard .pbModalSection > .pbPrimary')).toMatch(/align-self:\s*flex-end/);
  });

  it('"Delete ticket" is the last thing in the body, apart from the rest, in a quiet red that reads at 4.5:1', () => {
    const append = /this\.body\.append\(([^)]*)\)/.exec(modal)?.[1] ?? '';
    expect(append.trim().endsWith('this.del.root')).toBe(true);
    expect(append.indexOf('this.commentSection')).toBeGreaterThan(-1);
    expect(append.indexOf('this.commentSection')).toBeLessThan(append.indexOf('this.del.root'));
    expect(modal).toMatch(/className: 'pbDelete'/);
    const del = cssRule('#pointingBoard .pbDelete');
    expect(del).toMatch(/color:\s*var\(--red-soft\)/);
    expect(contrast(vars['--red-soft'], vars['--raise'])).toBeGreaterThanOrEqual(4.5);
    expect(cssRule('#pointingBoard .pbModalBody > .pbConfirm')).toMatch(/border-top:/);
  });

  it('the Confirm step of Delete is kept (a question, the red confirm, Cancel)', () => {
    expect(modal).toContain("'Delete this ticket and its comments for everyone?'");
    expect(modal).toContain("'Delete ticket'");
  });

  it('the empty lines stay quiet one-liners, and a long description or 20 comments scroll inside', () => {
    expect(modal).toContain("'No comments yet.'");
    expect(modal).toContain("'No description.'");
    expect(cssRule('#pointingBoard .pbDescription.muted')).toMatch(/color:\s*var\(--muted\)/);
    expect(cssRule('#pointingBoard .pbComments')).toMatch(/overflow-y:\s*auto/);
  });
});
