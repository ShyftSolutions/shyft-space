import { describe, expect, it } from 'vitest';
import { HudPanels } from '../../src/hudPanels';

class FakeEl {
  hidden = true;
  focused = false;
  attrs: Record<string, string> = {};
  classes = new Set<string>();
  listeners: Record<string, ((e: { key: string }) => void)[]> = {};
  classList = {
    toggle: (c: string, on: boolean) => (on ? this.classes.add(c) : this.classes.delete(c)),
    contains: (c: string) => this.classes.has(c),
  };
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
  const body = { dataset: {} as Record<string, string | undefined> };
  const p = new HudPanels(byId, body);
  const log: string[] = [];
  for (const id of ['status', 'arena', 'pets', 'admin', 'keys', 'deskLook', 'builder'] as const) {
    p.registerSide(id, { open: () => log.push(`open ${id}`), close: () => log.push(`close ${id}`) });
  }
  const notes: string[] = [];
  p.notify = (t) => notes.push(t);
  return { p, els, byId, log, notes, body };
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

  it('opening Keys closes Status, Pets, Arena and Admin, and each of them closes Keys back', () => {
    for (const other of ['status', 'pets', 'arena', 'admin'] as const) {
      const { p, log, byId } = setup();
      p.open(other);
      p.open('keys');
      expect(log, other).toEqual([`open ${other}`, `close ${other}`, 'open keys']);
      expect(p.sideOwner()).toBe('keys');
      const keysBtn = byId('keysBtn') as unknown as FakeEl;
      expect(keysBtn.classes.has('on')).toBe(true);
      expect(keysBtn.attrs['aria-expanded']).toBe('true');
      p.open(other);
      expect(log.slice(-2), other).toEqual(['close keys', `open ${other}`]);
      expect(keysBtn.classes.has('on')).toBe(false);
      expect(keysBtn.attrs['aria-expanded']).toBe('false');
    }
  });

  it('Keys in build mode (or with Customize desk open) is refused with the note; the toggle opens and closes it, and Esc closes it with focus on the Keys button', () => {
    const { p, log, notes, byId } = setup();
    p.open('builder');
    p.toggle('keys');
    expect(p.sideOwner()).toBe('builder');
    expect(notes).toEqual(['Leave build mode first (B)']);
    p.close('builder');
    p.toggle('keys');
    expect(p.isOpen('keys')).toBe(true);
    expect(p.escape()).toBe(true);
    expect(p.isOpen('keys')).toBe(false);
    expect((byId('keysBtn') as unknown as FakeEl).focused).toBe(true);
    expect(log).toEqual(['open builder', 'close builder', 'open keys', 'close keys']);
  });

  it('FC1.4: Esc with the board open closes the open side panel first (Pets, Arena, Keys, Status, Admin) and only the panel; the next Esc finds none left', () => {
    for (const id of ['pets', 'arena', 'keys', 'status', 'admin'] as const) {
      const { p, log } = setup();
      p.open(id);
      expect(p.closeOwner(), id).toBe(true); // the first Esc: the panel closes, the caller leaves the board alone
      expect(p.sideOwner(), id).toBeNull();
      expect(log, id).toEqual([`open ${id}`, `close ${id}`]);
      expect(p.closeOwner(), id).toBe(false); // the second Esc: nothing at the side, the board closes
    }
  });

  it('FC1.4: build mode and Customize desk are never closed by that Esc (they hold the slot with unsaved changes)', () => {
    for (const id of ['builder', 'deskLook'] as const) {
      const { p, log } = setup();
      p.open(id);
      expect(p.closeOwner(), id).toBe(false);
      expect(p.sideOwner(), id).toBe(id);
      expect(log).toEqual([`open ${id}`]);
    }
  });

  it('a held Customize desk refuses another panel and a match, with a note', () => {
    const { p, log, notes } = setup();
    p.open('deskLook');
    expect(p.open('pets')).toBe(false);
    expect(p.canEnterMatch()).toBe(false);
    expect(log).toEqual(['open deskLook']);
    expect(notes).toEqual(['Close Customize desk first', 'Close Customize desk first']);
  });

  it('each opener button says whether its panel is open (aria-expanded): open, replace, Esc', () => {
    const { p, byId } = setup();
    const open = () => ['statusBtn', 'petsBtn', 'arenaBtn', 'adminBtn', 'buildBtn'].map((id) => (byId(id) as unknown as FakeEl).attrs['aria-expanded']);
    p.open('status');
    expect(open()).toEqual(['true', 'false', 'false', 'false', 'false']);
    p.open('pets');
    expect(open()).toEqual(['false', 'true', 'false', 'false', 'false']);
    expect(p.escape()).toBe(true);
    expect(open()).toEqual(['false', 'false', 'false', 'false', 'false']);
    p.open('builder');
    expect(open()).toEqual(['false', 'false', 'false', 'false', 'true']);
    p.close('builder');
    expect(open()).toEqual(['false', 'false', 'false', 'false', 'false']);
  });

  it('Esc closes the side panel and puts focus on its button, which keeps it for the keyboard (rule F1: Space and Enter press it)', () => {
    const { p, byId, log } = setup();
    p.open('pets');
    expect(p.escape()).toBe(true);
    expect(log).toEqual(['open pets', 'close pets']);
    const btn = byId('petsBtn') as unknown as FakeEl;
    expect(btn.focused).toBe(true);
    expect(btn.listeners.keydown ?? []).toEqual([]); // no handler takes Space or Enter away from the button
    expect(p.escape()).toBe(false);
  });

  it('Esc puts focus back on the button that opened Admin and Build too, and skips a button that is hidden', () => {
    const { p, byId } = setup();
    p.open('admin');
    expect(p.escape()).toBe(true);
    expect((byId('adminBtn') as unknown as FakeEl).focused).toBe(true);
    (byId('petsBtn') as unknown as FakeEl).hidden = true;
    p.open('pets');
    expect(p.escape()).toBe(true);
    expect((byId('petsBtn') as unknown as FakeEl).focused).toBe(false);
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

describe('the side owner (the one source of "a side panel is open")', () => {
  it('starts with no owner and an empty data-side', () => {
    const { p, body } = setup();
    expect(p.sideOwner()).toBeNull();
    expect(body.dataset.side).toBe('');
  });

  it('follows open, replace and close: dataset and callback together', () => {
    const { p, body } = setup();
    const seen: (string | null)[] = [];
    p.onSideChange((o) => seen.push(o));
    p.toggle('status');
    expect([p.sideOwner(), body.dataset.side]).toEqual(['status', 'status']);
    p.toggle('arena'); // replaces Status
    expect([p.sideOwner(), body.dataset.side]).toEqual(['arena', 'arena']);
    p.toggle('arena');
    expect([p.sideOwner(), body.dataset.side]).toEqual([null, '']);
    expect(seen).toEqual(['status', 'arena', null]);
  });

  it('does not call back when nothing changed (same panel again, a refused open)', () => {
    const { p } = setup();
    let n = 0;
    p.onSideChange(() => n++);
    p.open('pets');
    p.open('pets');
    p.close('admin'); // not the owner
    expect(n).toBe(1);
  });

  it('Esc closes the owner and reports it', () => {
    const { p, body } = setup();
    const seen: (string | null)[] = [];
    p.onSideChange((o) => seen.push(o));
    p.open('admin');
    expect(p.escape()).toBe(true);
    expect([p.sideOwner(), body.dataset.side, seen]).toEqual([null, '', ['admin', null]]);
  });

  it('a held panel keeps the owner when another one is refused', () => {
    const { p, body } = setup();
    p.open('deskLook');
    const seen: (string | null)[] = [];
    p.onSideChange((o) => seen.push(o));
    p.open('arena'); // refused: Customize desk is held
    expect([p.sideOwner(), body.dataset.side, seen]).toEqual(['deskLook', 'deskLook', []]);
  });

  it('a listener can be removed', () => {
    const { p } = setup();
    let n = 0;
    const off = p.onSideChange(() => n++);
    p.open('status');
    off();
    p.close('status');
    expect(n).toBe(1);
  });
});
