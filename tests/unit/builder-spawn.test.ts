import { describe, expect, it } from 'vitest';
import { checkLayout } from '../../shared/layout-check';
import { compileWorld } from '../../shared/world';
import { currentCatalog } from '../../shared/catalog';
import type { Layout } from '../../shared/layout';
import { BOXED_IN_MESSAGE, spawnBoxedIn, withBoxedInSpawn } from '../../src/builder/spawn';
import { emptyLayout, withRoom, withWall } from './fixtures/layouts';

const boxed = (): Layout => {
  let l = withRoom(emptyLayout(), { id: 'room-a', name: 'Room A', private: true, rects: [[1, 1, 3, 3]] });
  for (const [x, y] of [[7, 6], [9, 6], [8, 5], [8, 7]]) l = withWall(l, x, y, '#');
  return l;
};
const run = (l: Layout) => {
  const world = compileWorld(l, currentCatalog());
  return { world, problems: checkLayout(l, currentCatalog(), world) };
};

describe('a boxed-in spawn point', () => {
  it('is found when all four neighbours are walls, and not when one is open', () => {
    expect(spawnBoxedIn(boxed(), run(boxed()).world.block)).toBe(true);
    const open = withWall(boxed(), 9, 6, ' ');
    expect(spawnBoxedIn(open, run(open).world.block)).toBe(false);
  });

  it('puts one plain line first, outlining the spawn tile, ahead of the "can\'t be reached" problems', () => {
    const l = boxed();
    const { world, problems } = run(l);
    expect(problems.length).toBeGreaterThan(0);
    const shown = withBoxedInSpawn(problems, l, world.block);
    expect(shown[0]).toMatchObject({ message: BOXED_IN_MESSAGE, tiles: [[8, 6]] });
    expect(shown.slice(1)).toEqual(problems);
  });

  it('leaves the problems alone when another kind of problem is there, or when the spawn is open', () => {
    const l = boxed();
    const { world, problems } = run(l);
    const mixed = [...problems, { code: 'bad-name' as const, message: 'A room needs a name.', tiles: [] }];
    expect(withBoxedInSpawn(mixed, l, world.block)).toBe(mixed);
    const open = withWall(l, 9, 6, ' ');
    const r = run(open);
    expect(withBoxedInSpawn(r.problems, open, r.world.block)).toBe(r.problems);
  });
});
