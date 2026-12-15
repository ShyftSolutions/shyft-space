import { describe, expect, it } from 'vitest';
import { apply, ana, ben, idOf, started, view, withTickets } from './pointing-board-fixture';
import { NOT_SENT_TEXT, modalStanding, moveChoices } from '../../src/pointing/task-modal';
import { wrapFocusIndex } from '../../src/pointing/dom';
import { tagChoices, nextColor } from '../../src/pointing/tags';
import { TAG_COLORS } from '../../shared/pointing';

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
