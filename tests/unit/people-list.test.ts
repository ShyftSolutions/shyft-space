import { describe, expect, it } from 'vitest';
import type { PlayerStatus } from '../../shared/protocol';
import { ICON_NAMES } from '../../src/icons';
import { faceKey, personActions, personRowText, releaseAfterMouse, type PersonInput } from '../../src/people-list';

const NOW = 1_000_000;
const person = (over: Partial<PersonInput> = {}): PersonInput => ({
  id: 'p1', name: 'Luke Irwin', isMe: false, mode: '2d', near: false, status: { kind: 'available' }, ...over,
});
const rules = (over: Partial<Parameters<typeof personActions>[1]> = {}) => ({ online: true, canGoTo: () => true, walkingTo: null, ...over });

describe('personRowText', () => {
  it('says nothing under an available person who is far away and in the map', () => {
    const t = personRowText(person(), NOW);
    expect(t).toMatchObject({ name: 'Luke Irwin', you: false, sub: '' });
    expect(t.label).toBe('Luke Irwin, Available');
  });
  it('marks you with a "You" tag, not "(you)" in the name', () => {
    const t = personRowText(person({ name: 'Sanjay Gupta', isMe: true }), NOW);
    expect(t.name).toBe('Sanjay Gupta');
    expect(t.you).toBe(true);
    expect(t.label).toContain('you');
  });
  it('tells the status in words (never colour alone), with its note and the time left', () => {
    const status: PlayerStatus = { kind: 'busy', preset: 'focus', text: 'writing report', until: NOW + 42 * 60_000 };
    const t = personRowText(person({ status }), NOW);
    expect(t.sub).toBe('Focusing · writing report · 42 min left');
    expect(t.label).toBe('Luke Irwin, Focusing, writing report, 42 min left');
  });
  it('says "In first person" and "Nearby" on the same line', () => {
    expect(personRowText(person({ mode: '3d' }), NOW).sub).toBe('In first person');
    expect(personRowText(person({ near: true }), NOW).sub).toBe('Nearby');
    expect(personRowText(person({ mode: '3d', near: true, status: { kind: 'dnd' } }), NOW).sub).toBe('Do Not Disturb · In first person · Nearby');
  });
  it('never says "Nearby" about you', () => {
    expect(personRowText(person({ isMe: true, near: true }), NOW).sub).toBe('');
  });
});

describe('personActions', () => {
  it('gives Wave, Ring and Go to, in that order, with full names', () => {
    expect(personActions(person(), rules())).toEqual([
      { kind: 'wave', label: 'Wave at Luke Irwin', icon: 'wave' },
      { kind: 'ring', label: 'Ring Luke Irwin: they can come to you', icon: 'bell' },
      { kind: 'go', label: 'Go to Luke Irwin', icon: 'walk' },
    ]);
  });
  it('turns Go to into Stop while walking to that person only', () => {
    expect(personActions(person(), rules({ walkingTo: 'p1' })).map((a) => a.kind)).toEqual(['wave', 'ring', 'stop']);
    expect(personActions(person(), rules({ walkingTo: 'p1' }))[2].label).toBe('Stop walking to Luke Irwin');
    expect(personActions(person(), rules({ walkingTo: 'other' })).map((a) => a.kind)).toEqual(['wave', 'ring', 'go']);
  });
  it('hides Go to where walking is not allowed (a match, a person in one, building), but keeps Wave and Ring', () => {
    expect(personActions(person(), rules({ canGoTo: () => false })).map((a) => a.kind)).toEqual(['wave', 'ring']);
    expect(personActions(person({ id: 'x' }), rules({ canGoTo: (id) => id !== 'x' })).map((a) => a.kind)).toEqual(['wave', 'ring']);
  });
  it('gives no buttons for yourself or when offline', () => {
    expect(personActions(person({ isMe: true }), rules())).toEqual([]);
    expect(personActions(person(), rules({ online: false }))).toEqual([]);
  });
  it('every button has a picture in the app icon set', () => {
    for (const a of personActions(person(), rules({ walkingTo: null })).concat(personActions(person(), rules({ walkingTo: 'p1' })))) expect(ICON_NAMES).toContain(a.icon);
  });
});

describe('faceKey', () => {
  it('is the same for the same frame, differs between frames, and is 0 without one', () => {
    const a = {} as HTMLCanvasElement; // only used as a WeakMap key, never drawn
    const b = {} as HTMLCanvasElement; // same
    expect(faceKey(a)).toBe(faceKey(a));
    expect(faceKey(a)).not.toBe(faceKey(b));
    expect(faceKey(undefined)).toBe(0);
  });
});

describe('releaseAfterMouse', () => {
  it('lets go of the focus after a mouse click, so Enter goes back to the chat and a redraw gives nothing back', () => {
    let blurred = 0;
    releaseAfterMouse({ detail: 1 }, { blur: () => blurred++ });
    expect(blurred).toBe(1);
  });
  it('keeps the focus after a key press (Enter or Space on the button has detail 0)', () => {
    let blurred = 0;
    releaseAfterMouse({ detail: 0 }, { blur: () => blurred++ });
    expect(blurred).toBe(0);
  });
});
