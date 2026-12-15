import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// A tiny stand-in for the page: a #notices box whose children can be looked up by data-key and removed.
class FakeEl {
  className = '';
  textContent = '';
  type = '';
  onclick: (() => void) | null = null;
  dataset: Record<string, string> = {};
  children: FakeEl[] = [];
  parent: FakeEl | null = null;
  append(...c: FakeEl[]) {
    for (const k of c) {
      k.parent = this;
      this.children.push(k);
    }
  }
  prepend() {}
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  get childElementCount() { return this.children.length; }
  get firstElementChild() { return this.children[0] ?? null; }
  querySelectorAll(sel: string) {
    const key = /^\[data-key="(.*)"\]$/.exec(sel)?.[1];
    return this.children.filter((c) => c.dataset.key === key);
  }
}

const box = new FakeEl();
let ui: typeof import('../../src/office-ui');

const keys = () => box.children.map((c) => c.dataset.key);
const texts = () => box.children.map((c) => c.children[0]?.textContent);

beforeAll(async () => {
  vi.stubGlobal('document', {
    getElementById: () => box,
    createElement: () => new FakeEl(),
  });
  vi.stubGlobal('CSS', { escape: (s: string) => s });
  vi.stubGlobal('window', { setTimeout: () => 0, setInterval: () => 0, addEventListener() {} });
  ui = await import('../../src/office-ui');
});

beforeEach(() => {
  box.children = [];
});

describe('senderLeft', () => {
  it('removes a ring from the leaver and says they left', () => {
    ui.notice('Ann is ringing you', { key: 'ring:ann', buttons: [{ label: 'Accept', onClick() {} }] });
    ui.senderLeft('ann', 'm-ann', 'Ann');
    expect(keys()).toEqual(['left:ann']);
    expect(texts()).toEqual(['Ann left']);
    expect(box.children[0].children).toHaveLength(1); // no buttons
  });

  it('removes a knock keyed by the leaver member id', () => {
    ui.notice('Ann is knocking at Room', { key: 'knock:m-ann' });
    ui.senderLeft('ann', 'm-ann', 'Ann');
    expect(keys()).toEqual(['left:ann']);
  });

  it('removes a wave from the leaver', () => {
    ui.notice('Ann waved to you', { key: 'wave:ann' });
    ui.senderLeft('ann', 'm-ann', 'Ann');
    expect(keys()).toEqual(['left:ann']);
  });

  it('leaves notices from other people alone', () => {
    ui.notice('Ben is ringing you', { key: 'ring:ben' });
    ui.notice('Cy is knocking', { key: 'knock:m-cy' });
    ui.notice('Ann is ringing you', { key: 'ring:ann' });
    ui.senderLeft('ann', 'm-ann', 'Ann');
    expect(keys()).toEqual(['ring:ben', 'knock:m-cy', 'left:ann']);
  });

  it('shows nothing when the leaver had sent nothing', () => {
    ui.notice('Ben is ringing you', { key: 'ring:ben' });
    ui.senderLeft('ann', 'm-ann', 'Ann');
    expect(keys()).toEqual(['ring:ben']);
  });

  it('works without a member id (a player the page no longer knew)', () => {
    ui.notice('They are ringing you', { key: 'ring:ann' });
    ui.notice('Someone is knocking', { key: 'knock:undefined' });
    ui.senderLeft('ann', undefined, 'They');
    expect(keys()).toEqual(['knock:undefined', 'left:ann']);
    expect(texts()[1]).toBe('They left');
  });
});
