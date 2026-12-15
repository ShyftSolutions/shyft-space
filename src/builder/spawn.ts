// Says it plainly when the spawn point is walled in: otherwise the builder lists a dozen "can't be reached" problems and
// never names the one cause. Client only; the server's own check is unchanged.
import type { Layout } from '../../shared/layout';
import type { Problem } from '../../shared/layout-check';

export const BOXED_IN_MESSAGE = 'The spawn point is boxed in: open a path from it.';

/** Whether every tile next to the spawn point (up, down, left, right) is a wall, furniture or the edge of the office. */
export function spawnBoxedIn(layout: Layout, block: ArrayLike<number>): boolean {
  const { x, y } = layout.spawn;
  return [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => {
    const nx = x + dx, ny = y + dy;
    return nx < 0 || ny < 0 || nx >= layout.w || ny >= layout.h || block[ny * layout.w + nx] === 1;
  });
}

/**
 * When every problem is a "can't be reached" and the spawn point is boxed in, one line is put first that says so, and it
 * outlines the spawn tile. Anything else is returned as it is. (It uses the existing `unreachable` code: no new shared rule.)
 */
export function withBoxedInSpawn(problems: Problem[], layout: Layout, block: ArrayLike<number>): Problem[] {
  if (!problems.length || problems.some((p) => p.code !== 'unreachable') || !spawnBoxedIn(layout, block)) return problems;
  return [{ code: 'unreachable', message: BOXED_IN_MESSAGE, tiles: [[layout.spawn.x, layout.spawn.y]] }, ...problems];
}
