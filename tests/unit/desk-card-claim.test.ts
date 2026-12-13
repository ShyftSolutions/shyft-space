import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DESKS, getWorld, setWorld } from '../../shared/map';
import type { OfficeSnapshot } from '../../shared/protocol';

// A tiny stand-in for the page: just enough for office-ui to build and hide its desk card.
class FakeEl {
  hidden = false;
  className = '';
  textContent = '';
  title = '';
  type = '';
  checked = false;
  onclick: (() => void) | null = null;
  children: unknown[] = [];
  classList = { toggle() {}, add() {}, remove() {} };
  append(...c: unknown[]) { this.children.push(...c); }
  replaceChildren(...c: unknown[]) { this.children = c; }
  setAttribute() {}
  addEventListener() {}
  blur() {}
}
const elements = new Map<string, FakeEl>();
const labels = (el: FakeEl): string[] =>
  el.children.flatMap((c) => (c instanceof FakeEl ? [c.textContent, ...labels(c)] : [])).filter(Boolean);

let ui: typeof import('../../src/office-ui');
const sent: unknown[] = [];

beforeAll(async () => {
  vi.stubGlobal('document', {
    getElementById: (id: string) => {
      let e = elements.get(id);
      if (!e) elements.set(id, (e = new FakeEl()));
      return e;
    },
    createElement: () => new FakeEl(),
    createTextNode: (t: string) => Object.assign(new FakeEl(), { textContent: t }),
  });
  vi.stubGlobal('window', { setInterval: () => 0, addEventListener() {} });
  ui = await import('../../src/office-ui');
  ui.initOfficeUi({ send: (m) => sent.push(m), people: () => [], me: () => ({ memberId: 'me', x: 0, y: 0, a: 0 }) });
});

const snapshot = (owner: boolean): OfficeSnapshot => ({
  pods: [],
  areas: [],
  desks: DESKS.map((d, i) => ({
    id: d.id,
    locked: false,
    ...(owner && i === 0 ? { owner: { memberId: 'me', name: 'Me', online: true } } : {}),
  })),
  // The shape is checked by the server tests; here only the desks matter.
} as unknown as OfficeSnapshot);

describe('the desk card after Claim desk', () => {
  it('stays open and shows the claimed desk buttons when the office update and the new desk look arrive', () => {
    const desk = DESKS[0];
    const card = elements.get('deskCard') ?? (document.getElementById('deskCard') as unknown as FakeEl);
    ui.setOffice(snapshot(false));
    ui.openDeskCard(desk.id);
    expect(card.hidden).toBe(false);
    expect(labels(card)).toContain('Claim desk');

    // The server answers a claim with the office update, then the desk looks: the office is compiled again.
    ui.setOffice(snapshot(true));
    ui.refreshDeskCard();

    expect(ui.deskCardOpen()).toBe(true);
    expect(card.hidden).toBe(false);
    expect(labels(card)).toEqual(expect.arrayContaining(['Unclaim desk', 'Walk to my desk']));
  });

  it('closes when the desk is gone from the new office', () => {
    const desk = DESKS[0];
    const card = document.getElementById('deskCard') as unknown as FakeEl;
    ui.setOffice(snapshot(true));
    ui.openDeskCard(desk.id);
    const w = getWorld();
    try {
      setWorld({ ...w, desks: [] });
      ui.refreshDeskCard();
      expect(ui.deskCardOpen()).toBe(false);
      expect(card.hidden).toBe(true);
    } finally {
      setWorld(w);
    }
  });
});
