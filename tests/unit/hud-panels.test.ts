import { describe, expect, it } from 'vitest';
import { HudPanels } from '../../src/hudPanels';

class FakeEl {
  hidden = true;
  focused = false;
  attrs: Record<string, string> = {};
  classes = new Set<string>();
  listeners: Record<string, ((e: { key: string }) => void)[]> = {};
  classList = { toggle: (c: string, on: boolean) => (on ? this.classes.add(c) : this.classes.delete(c)) };
  setAttribute(n: string, v: string) { this.attrs[n] = v; }
  focus() { this.focused = true; }
  blur() { this.focused = false; for (const f of this.listeners.blur ?? []) f({ key: '' }); }
  addEventListener(t: string, f: (e: { key: string }) => void) { (this.listeners[t] ??= []).push(f); }
  removeEventListener(t: string, f: (e: { key: string }) => void) { this.listeners[t] = (this.listeners[t] ?? []).filter((x) => x !== f); }
}

function setup() {
  const els = new Map<string, FakeEl>();
  const byId = (id: string) => {
    if (!els.has(id)) els.set(id, Object.assign(new FakeEl(), { hidden: id.endsWith('Btn') ? false : true }));
    return els.get(id)! as unknown as HTMLElement;
  };
  const p = new HudPanels(byId);
  const log: string[] = [];
  for (const id of ['status', 'arena', 'pets', 'admin', 'deskLook', 'builder'] as const) {
    p.registerSide(id, { open: () => log.push(`open ${id}`), close: () => log.push(`close ${id}`) });
  }
  const notes: string[] = [];
  p.notify = (t) => notes.push(t);
  return { p, els, byId, log, notes };
}

describe('the panel manager on the page', () => {
  it('Status then Arena: Status is closed, only the Arena button is lit', () => {
    const { p, byId, log } = setup();
    p.toggle('status');
    p.toggle('arena');
    expect(log).toEqual(['open status', 'close status', 'open arena']);
    const btn = (id: string) => byId(id) as unknown as FakeEl;
    expect(btn('arenaBtn').classes.has('on')).toBe(true);
    expect(btn('arenaBtn').attrs['aria-pressed']).toBe('true');
    expect(btn('statusBtn').classes.has('on')).toBe(false);
    expect(btn('statusBtn').attrs['aria-pressed']).toBe('false');
  });

  it('a held Customize desk refuses another panel and a match, with a note', () => {
    const { p, log, notes } = setup();
    p.open('deskLook');
    expect(p.open('pets')).toBe(false);
    expect(p.canEnterMatch()).toBe(false);
    expect(log).toEqual(['open deskLook']);
    expect(notes).toEqual(['Close Customize desk first', 'Close Customize desk first']);
  });

  it('Esc closes the side panel and puts focus on its button; Space then leaves the button', () => {
    const { p, byId, log } = setup();
    p.open('pets');
    expect(p.escape()).toBe(true);
    expect(log).toEqual(['open pets', 'close pets']);
    const btn = byId('petsBtn') as unknown as FakeEl;
    expect(btn.focused).toBe(true);
    for (const f of btn.listeners.keydown ?? []) f({ key: ' ' });
    expect(btn.focused).toBe(false);
    expect(p.escape()).toBe(false);
  });

  it('the centre slot shows only the newest dialog and the older one comes back', () => {
    const { p, byId } = setup();
    const closed: string[] = [];
    p.registerCentre('shop', 'arenaShop', () => closed.push('shop'));
    p.registerCentre('board', 'arenaBoard', () => closed.push('board'));
    const el = (id: string) => byId(id) as unknown as FakeEl;
    p.setCentre('shop', true);
    p.setCentre('board', true);
    expect([el('arenaShop').hidden, el('arenaBoard').hidden]).toEqual([true, false]);
    expect(p.anyCentre()).toBe(true);
    p.escape(); // the held board is skipped: the shop closes
    expect(closed).toEqual(['shop']);
    p.setCentre('board', false);
    p.setCentre('shop', true);
    expect([el('arenaShop').hidden, el('arenaBoard').hidden]).toEqual([false, true]);
  });
});
