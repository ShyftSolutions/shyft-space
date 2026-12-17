import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bigOfficeLayout } from '../../shared/big-office';
import { currentCatalog, setStudioItems } from '../../shared/catalog';
import { defaultLayout } from '../../shared/default-layout';
import type { Kind } from '../../shared/items';
import type { Layout } from '../../shared/layout';
import { checkLayout } from '../../shared/layout-check';
import { compileWorld } from '../../shared/world';
import { DRAFT_MAX_AGE_MS, KEPT_HISTORY, LayoutStore } from '../../server/layout-store';
import { itemDef, part } from './fixtures/items';
import { emptyLayout, smallOffice, withObject } from './fixtures/layouts';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-layout-'));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const by = { memberId: 'm1', name: 'Sam' };
const MEMBER = 'a1b2c3d4-0000-4000-8000-000000000001';

describe('published layouts', () => {
  it('starts a fresh folder as revision 1 of the built-in office, and saves it at once', () => {
    const store = LayoutStore.load(dir);
    expect(store.current.rev).toBe(1);
    expect(store.current.layout).toEqual(defaultLayout());
    expect(store.current.by.name).toBe('Shyft');
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'layout.json'), 'utf8'))).toMatchObject({ format: 1, rev: 1 });
  });

  it('starts a fresh folder with the big office when asked, and reads it back after a restart', () => {
    const store = LayoutStore.load(dir, currentCatalog, 'big');
    expect(store.startedWith).toBe('big');
    expect(store.current).toMatchObject({ rev: 1, layout: { w: 72, h: 48 } });
    expect(store.current.layout).toEqual(bigOfficeLayout());
    const again = LayoutStore.load(dir);
    expect(again.startedWith).toBeUndefined();
    expect(again.current.layout).toEqual(bigOfficeLayout());
  });

  it('never touches an office that is already there, whatever office is asked for', () => {
    const file = path.join(dir, 'layout.json');
    LayoutStore.load(dir).publish(smallOffice(), by);
    const before = fs.readFileSync(file, 'utf8');
    const store = LayoutStore.load(dir, currentCatalog, 'big');
    expect(store.startedWith).toBeUndefined();
    expect(store.current.rev).toBe(2);
    expect(store.current.layout).toEqual(smallOffice());
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
  });

  it('does not take a broken office file for a new folder', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fs.writeFileSync(path.join(dir, 'layout.json'), '{not json');
    const store = LayoutStore.load(dir, currentCatalog, 'big');
    expect(store.startedWith).toBeUndefined();
    expect(store.current.layout).toEqual(defaultLayout());
  });

  it('keeps the current revision and nine earlier ones', () => {
    const store = LayoutStore.load(dir);
    for (let i = 0; i < 12; i++) store.publish(i % 2 ? smallOffice() : emptyLayout(), by);
    expect(store.current.rev).toBe(13);
    expect(store.history()).toHaveLength(KEPT_HISTORY + 1);
    expect(store.history().map((r) => r.rev)).toEqual([13, 12, 11, 10, 9, 8, 7, 6, 5, 4]);
    expect(store.revision(3)).toBeUndefined();
    expect(store.revision(7)?.by).toEqual(by);
  });

  it('serves the same revisions after a restart', () => {
    const store = LayoutStore.load(dir);
    store.publish(smallOffice(), by);
    const again = LayoutStore.load(dir);
    expect(again.current.rev).toBe(2);
    expect(again.current.layout).toEqual(smallOffice());
    expect(again.revision(1)?.layout).toEqual(defaultLayout());
  });

  it('moves a broken file aside, never deletes it, and starts from the built-in office', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fs.writeFileSync(path.join(dir, 'layout.json'), '{not json');
    const store = LayoutStore.load(dir);
    expect(store.current.rev).toBe(1);
    expect(fs.readdirSync(dir).some((n) => n.startsWith('layout.json.broken-'))).toBe(true);
  });

  it('drops placed objects of a kind that no longer exists instead of losing the office', () => {
    const store = LayoutStore.load(dir);
    const l = smallOffice();
    store.publish({ ...l, objects: [...l.objects, { id: 'ghost', kind: 'custom:gone', x: 2, y: 8, rot: 0 }] } as never, by);
    const again = LayoutStore.load(dir);
    expect(again.current.rev).toBe(2);
    expect(again.current.layout.objects.map((o) => o.id)).not.toContain('ghost');
  });
});

describe('a copy pinned to an item version that is gone', () => {
  afterEach(() => setStudioItems([]));
  const studio = (kind: Kind, w: number, version: number) =>
    setStudioItems([{ id: 'thing', def: itemDef(kind, { footprint: [w, 1], parts: [part({ w, d: 1, h: 0.05 })] }), by: 'Tester', version }]);
  /** One copy with its corner at x, in an office 16 tiles wide. */
  const office = (x: number) => withObject(emptyLayout(), { id: 'copy', kind: 'item:thing', x, y: 5, rot: 0, v: 1 });

  it.each(['floor', 'floorart'] as const)('keeps the office, its history and a draft when the copy now reaches outside (%s)', (kind) => {
    studio(kind, 1, 1);
    const store = LayoutStore.load(dir);
    store.publish(office(14), by);
    store.publish({ ...office(14), theme: 'warm-studio' }, by);
    store.saveDraft(MEMBER, 3, office(14));
    studio(kind, 3, 2); // version 1 is not kept, so the copy is 3 wide and one tile of it is outside

    const again = LayoutStore.load(dir);
    const draft = again.getDraft(MEMBER);
    expect(again.history().map((r) => r.rev)).toEqual([3, 2, 1]);
    expect(draft).not.toBeNull();
    const readable: Layout[] = [again.current.layout, again.revision(2)!.layout, draft!.layout];
    for (const l of readable) {
      expect(l.objects).toEqual(office(14).objects);
      expect(() => checkLayout(l, undefined, compileWorld(l))).not.toThrow();
    }
    expect(fs.readdirSync(dir).sort()).toEqual(['drafts', 'layout.json']); // nothing set aside
  });

  it('still refuses a copy whose corner is outside', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    studio('floor', 1, 1);
    const store = LayoutStore.load(dir);
    store.publish(office(16), by);
    store.saveDraft(MEMBER, 2, office(16));
    expect(store.getDraft(MEMBER)).toBeNull();
    expect(LayoutStore.load(dir).current.rev).toBe(1);
    expect(fs.readdirSync(dir).some((n) => n.startsWith('layout.json.broken-'))).toBe(true);
  });
});

describe('safe saves', () => {
  it('keeps the old office in memory and on disk when the write fails, and leaves no temporary file', () => {
    const store = LayoutStore.load(dir);
    const file = path.join(dir, 'layout.json');
    const before = fs.readFileSync(file, 'utf8');
    vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw new Error('ENOSPC');
    });
    expect(() => store.publish(smallOffice(), by)).toThrow('ENOSPC');
    expect(store.current.rev).toBe(1);
    expect(store.current.layout).toEqual(defaultLayout());
    expect(store.history()).toHaveLength(1);
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
    expect(fs.readdirSync(dir)).toEqual(['layout.json']);
  });

  it('refuses to start from an office file a newer build wrote, and leaves it exactly as it is', () => {
    const file = path.join(dir, 'layout.json');
    const newer = JSON.stringify({ format: 2, rev: 7, current: { rev: 7, somethingNew: true } });
    fs.writeFileSync(file, newer);
    expect(() => LayoutStore.load(dir)).toThrow(/layout\.json.*newer/);
    expect(fs.readFileSync(file, 'utf8')).toBe(newer);
    expect(fs.readdirSync(dir)).toEqual(['layout.json']); // nothing renamed aside or replaced
  });
});

describe('drafts', () => {
  it('saves, loads and deletes a draft for one member', () => {
    const store = LayoutStore.load(dir);
    expect(store.getDraft(MEMBER)).toBeNull();
    store.saveDraft(MEMBER, 1, smallOffice(), 1234);
    expect(store.getDraft(MEMBER)).toEqual({ baseRev: 1, layout: smallOffice(), savedAt: 1234 });
    expect(store.getDraft('someone-else')).toBeNull();
    store.deleteDraft(MEMBER);
    expect(store.getDraft(MEMBER)).toBeNull();
  });

  it('refuses member ids that could point outside the drafts folder', () => {
    const store = LayoutStore.load(dir);
    expect(() => store.saveDraft('../../etc/passwd', 1, smallOffice())).toThrow();
    expect(() => store.getDraft('a/b')).not.toThrow(); // reading a bad id just finds nothing
    expect(store.getDraft('a/b')).toBeNull();
  });

  it('prunes only drafts last saved more than 30 days ago', () => {
    const store = LayoutStore.load(dir);
    const now = 10 * DRAFT_MAX_AGE_MS;
    store.saveDraft('old-one', 1, smallOffice(), now - DRAFT_MAX_AGE_MS - 1);
    store.saveDraft('new-one', 1, smallOffice(), now - DRAFT_MAX_AGE_MS + 1000);
    expect(store.pruneDrafts(now)).toBe(1);
    expect(store.getDraft('old-one')).toBeNull();
    expect(store.getDraft('new-one')).not.toBeNull();
  });
});
