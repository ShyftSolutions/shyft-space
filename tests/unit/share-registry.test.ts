import { describe, expect, it } from 'vitest';
import { ShareRegistry } from '../../server/shares';
import type { SharePlace } from '../../shared/screen-share';

const spec = { audio: false, w: 1920, h: 1080 };
const place = (over: Partial<SharePlace> = {}): SharePlace => ({
  context: 'open',
  inConversation: true,
  atDesk: false,
  dnd: false,
  ...over,
});

describe('ShareRegistry', () => {
  it('numbers share ids per sharer', () => {
    const r = new ShareRegistry();
    expect(r.start('a', spec, 'open', ['a', 'b'], 1)).toEqual({ ok: true, shareId: 'a:1' });
    r.stop('a');
    expect(r.start('a', spec, 'open', ['a', 'b'], 2)).toEqual({ ok: true, shareId: 'a:2' });
  });

  it('only updates a running share', () => {
    const r = new ShareRegistry();
    r.start('a', spec, 'open', ['a', 'b'], 10);
    const again = r.start('a', { audio: true, w: 1280, h: 720 }, 'open', ['a', 'b'], 99);
    expect(again).toEqual({ ok: true, shareId: 'a:1' });
    expect(r.sharesOf(['a'])).toEqual([{ shareId: 'a:1', sharer: 'a', startedAt: 10, audio: true, w: 1280, h: 720, drawing: true }]);
  });

  it('refuses a fourth share among the same members', () => {
    const r = new ShareRegistry();
    const members = ['a', 'b', 'c', 'd'];
    for (const id of ['a', 'b', 'c']) expect(r.start(id, spec, 'open', members, 1).ok).toBe(true);
    expect(r.start('d', spec, 'open', members, 2)).toEqual({ ok: false, reason: 'full' });
    r.stop('b');
    expect(r.start('d', spec, 'open', members, 3).ok).toBe(true);
  });

  it('does not count shares of people outside the conversation', () => {
    const r = new ShareRegistry();
    for (const id of ['x', 'y', 'z']) r.start(id, spec, 'open', [id], 1);
    expect(r.start('a', spec, 'open', ['a', 'b'], 2).ok).toBe(true);
  });

  it('lets a running share resize even when three run', () => {
    const r = new ShareRegistry();
    const members = ['a', 'b', 'c'];
    for (const id of members) r.start(id, spec, 'open', members, 1);
    expect(r.start('a', { audio: false, w: 800, h: 600 }, 'open', members, 2).ok).toBe(true);
  });

  it('removes a share on stop', () => {
    const r = new ShareRegistry();
    r.start('a', spec, 'open', ['a'], 1);
    expect(r.stop('a')).toBe(true);
    expect(r.stop('a')).toBe(false);
    expect(r.sharesOf(['a'])).toEqual([]);
  });

  it('sweeps shares whose place no longer keeps them', () => {
    const r = new ShareRegistry();
    r.start('a', spec, 'open', ['a', 'b'], 1);
    r.start('b', spec, 'area:r', ['a', 'b'], 2);
    r.start('c', spec, 'open', ['c'], 3);
    const ended = r.sweep((id) => (id === 'a' ? place({ context: 'area:r' }) : id === 'b' ? place({ context: 'area:r' }) : null));
    expect(ended).toEqual([{ sharer: 'a', reason: 'left' }]);
    expect(r.sharesOf(['a', 'b', 'c']).map((s) => s.sharer)).toEqual(['b']);
  });

  it('sweeps a sharer on Do Not Disturb with reason dnd, and a gone player silently', () => {
    const r = new ShareRegistry();
    r.start('a', spec, 'open', ['a', 'b'], 1);
    r.start('b', spec, 'open', ['a', 'b'], 2);
    const ended = r.sweep((id) => (id === 'a' ? place({ dnd: true }) : null));
    expect(ended).toEqual([{ sharer: 'a', reason: 'dnd' }]);
    expect(r.sharesOf(['a', 'b'])).toEqual([]);
  });

  it('lists shares oldest first, without the origin', () => {
    const r = new ShareRegistry();
    r.start('b', spec, 'open', ['a', 'b'], 20);
    r.start('a', spec, 'open', ['a', 'b'], 10);
    const list = r.sharesOf(['a', 'b']);
    expect(list.map((s) => s.sharer)).toEqual(['a', 'b']);
    expect(list[0]).not.toHaveProperty('origin');
    expect(r.sharesOf(['b']).map((s) => s.sharer)).toEqual(['b']);
  });
});

describe('drawing on a share', () => {
  const spec = { audio: false, w: 1920, h: 1080 };
  it('starts with drawing on, and sharesOf says so', () => {
    const r = new ShareRegistry();
    r.start('a', spec, 'open', ['a', 'b'], 1);
    expect(r.sharesOf(['a', 'b'])[0].drawing).toBe(true);
  });
  it('setDrawing changes it, and is false for someone who is not sharing', () => {
    const r = new ShareRegistry();
    r.start('a', spec, 'open', ['a', 'b'], 1);
    expect(r.setDrawing('a', false)).toBe(true);
    expect(r.sharesOf(['a'])[0].drawing).toBe(false);
    expect(r.setDrawing('zed', false)).toBe(false);
  });
  it('finds a share by id until it ends', () => {
    const r = new ShareRegistry();
    const s = r.start('a', spec, 'open', ['a'], 1);
    const id = s.ok ? s.shareId : '';
    expect(r.byId(id)?.sharer).toBe('a');
    expect(r.byId('nope')).toBeUndefined();
    r.stop('a');
    expect(r.byId(id)).toBeUndefined();
  });

  it('moves a share to a new context only from the one it is still in', () => {
    const r = new ShareRegistry();
    r.start('a', spec, 'open', [], 1);
    expect(r.rebase('a', 'area:room-a', 'desk:d1')).toBe(false); // already left its origin: not moved
    expect(r.rebase('a', 'open', 'desk:d1')).toBe(true);
    expect(r.sweep(() => place({ context: 'desk:d1', inConversation: false, atDesk: true }))).toEqual([]);
    expect(r.sweep(() => place({ context: 'open', inConversation: false, atDesk: true }))).toEqual([{ sharer: 'a', reason: 'left' }]);
    expect(r.rebase('nobody', 'open', 'open')).toBe(false);
  });
});
