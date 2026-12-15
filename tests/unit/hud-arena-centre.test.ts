import { beforeAll, describe, expect, it, vi } from 'vitest';

// The shop (B) and the scoreboard (K) show through the centre slot: each must register its element, or it never shows.
const els = new Map<string, { id: string; hidden: boolean }>();
let hud: typeof import('../../src/hudPanels');

beforeAll(async () => {
  vi.stubGlobal('document', {
    getElementById: (id: string) => {
      if (!els.has(id)) els.set(id, { id, hidden: true });
      return els.get(id);
    },
  });
  hud = await import('../../src/hudPanels');
  const { ArenaShop } = await import('../../src/arena/shop');
  const { ArenaBoard } = await import('../../src/arena/board');
  const arena = {} as never;
  new ArenaShop(document.getElementById('arenaShop') as HTMLElement, arena, () => {});
  new ArenaBoard(document.getElementById('arenaBoard') as HTMLElement, arena, () => '');
});

describe('the arena dialogs in the centre slot', () => {
  it('the scoreboard shows, over the shop, and the shop comes back after it', () => {
    const p = hud.hudPanels;
    p.setCentre('shop', true);
    expect(els.get('arenaShop')!.hidden).toBe(false);
    p.setCentre('board', true);
    expect(els.get('arenaBoard')!.hidden).toBe(false);
    expect(els.get('arenaShop')!.hidden).toBe(true);
    p.setCentre('board', false);
    expect(els.get('arenaBoard')!.hidden).toBe(true);
    expect(els.get('arenaShop')!.hidden).toBe(false);
  });

  it('Esc closes the shop through its own close', () => {
    const p = hud.hudPanels;
    expect(p.escape()).toBe(true);
    expect(els.get('arenaShop')!.hidden).toBe(true);
    expect(p.anyCentre()).toBe(false);
  });
});
