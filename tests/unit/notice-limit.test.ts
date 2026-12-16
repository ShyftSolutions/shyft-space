import fs from 'node:fs';
import path from 'node:path';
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

const ordinary = (n: number) => ui.notice(`Note ${n}`, { key: `n${n}` });

describe('notice: the most that show at once (four)', () => {
  it('five ordinary notices drop the oldest', () => {
    for (let i = 1; i <= 5; i++) ordinary(i);
    expect(keys()).toEqual(['n2', 'n3', 'n4', 'n5']);
  });

  it('keeps "Connection lost" when it is the oldest: the oldest ordinary one goes', () => {
    ui.notice('Connection lost. Reconnecting…', { key: 'conn' });
    for (let i = 1; i <= 4; i++) ordinary(i);
    expect(keys()).toEqual(['conn', 'n2', 'n3', 'n4']);
  });

  it('keeps a knock, with its buttons, when it is the oldest', () => {
    ui.notice('Ann is knocking at Room', { key: 'knock:m-ann', buttons: [{ label: 'Let in', onClick() {} }, { label: 'Not now', onClick() {} }] });
    for (let i = 1; i <= 4; i++) ordinary(i);
    expect(keys()).toEqual(['knock:m-ann', 'n2', 'n3', 'n4']);
    expect(box.children[0].children).toHaveLength(3); // the text and both buttons
  });

  it('keeps a ring that waits for an answer, with its buttons, but not the line that says you are ringing someone', () => {
    ui.notice('Ringing Bo…', { key: 'ringing:bo' });
    ui.notice('Ann is ringing you', { key: 'ring:ann', buttons: [{ label: 'Accept', onClick() {} }, { label: 'Decline', onClick() {} }] });
    for (let i = 1; i <= 4; i++) ordinary(i);
    expect(keys()).toEqual(['ring:ann', 'n2', 'n3', 'n4']);
    expect(box.children[0].children).toHaveLength(3); // the text and both buttons
  });

  it('with four protected ones and a fifth ordinary one, all five show; the next ordinary one replaces that one', () => {
    ui.notice('Connection lost', { key: 'conn' });
    for (const m of ['a', 'b', 'c']) ui.notice(`${m} is knocking`, { key: `knock:${m}` });
    ordinary(1);
    expect(keys()).toEqual(['conn', 'knock:a', 'knock:b', 'knock:c', 'n1']);
    ordinary(2);
    expect(keys()).toEqual(['conn', 'knock:a', 'knock:b', 'knock:c', 'n2']);
  });

  it('a protected notice added over the limit is itself never the one dropped', () => {
    for (let i = 1; i <= 4; i++) ordinary(i);
    ui.notice('Bo is knocking', { key: 'knock:m-bo' });
    expect(keys()).toEqual(['n2', 'n3', 'n4', 'knock:m-bo']);
  });
});

describe('dropRings: rings from before a reconnect', () => {
  it('removes every ring and nothing else', () => {
    ui.notice('Ann is ringing you', { key: 'ring:ann' });
    ui.notice('Cy is knocking', { key: 'knock:m-cy' });
    ui.notice('Ringing Bo…', { key: 'ringing:bo' });
    ui.notice('Di is ringing you', { key: 'ring:di' });
    ui.dropRings();
    expect(keys()).toEqual(['knock:m-cy', 'ringing:bo']);
  });
  it('runs in the welcome: the server forgets a ring when the connection goes, so its buttons would do nothing', () => {
    const main = fs.readFileSync(path.resolve(__dirname, '../..', 'src/main.ts'), 'utf8');
    const welcome = main.slice(main.indexOf("case 'welcome':"), main.indexOf("case 'join':"));
    expect(welcome).toMatch(/dropRings\(\);/);
  });
});
