// How someone at a chair is drawn (src/seating.ts): the seated picture made from a standing one, and the ease in and out.
import { describe, expect, it } from 'vitest';
import { builtInCatalog } from '../../shared/catalog';
import { defaultLayout } from '../../shared/default-layout';
import { SIT_AFTER_MS, SIT_EASE_MS } from '../../shared/seating';
import { compileWorld } from '../../shared/world';
import type { Dir, Texture } from '../../src/art';
import { HIP_ROW, drawnAt, eyeDrop, inFront, seatedTexture, stepSeating } from '../../src/seating';
import type { Player } from '../../src/types';

const HEAD = 0xff0000aa, BODY = 0xff00aa00, LEGS = 0xffaa0000, INK = 0xff111111;
/** A plain standing figure 32 px square whose feet are on row `feet`: head 15 rows, body 8, legs 7, with an ink edge at its sides. */
function figure(feet: number): Texture {
  const data = new Uint32Array(32 * 32);
  for (let y = feet - 29; y <= feet; y++) {
    const c = y > feet - 7 ? LEGS : y > feet - 15 ? BODY : HEAD;
    for (let x = 10; x <= 21; x++) if (y >= 0) data[y * 32 + x] = x === 10 || x === 21 ? INK : c;
  }
  return { w: 32, h: 32, data };
}
const rowsOf = (t: Texture, c: number) => Array.from({ length: t.h }, (_, y) => y).filter((y) => t.data.subarray(y * t.w, (y + 1) * t.w).includes(c));
const flip = (t: Texture): Texture => ({ ...t, data: t.data.map((_, i) => t.data[i - (i % t.w) + t.w - 1 - (i % t.w)]) });

describe('the seated picture', () => {
  it('keeps the whole head, crops the body and folds the legs, for a built-in character and for a sheet drawn to the last row', () => {
    for (const feet of [30, 31]) {
      const standing = figure(feet);
      for (const dir of ['down', 'up', 'left', 'right'] as Dir[]) {
        const t = seatedTexture(standing, dir);
        expect([t.w, t.h]).toEqual([32, 32]);
        expect(rowsOf(t, HEAD).length).toBe(rowsOf(standing, HEAD).length);
        expect(rowsOf(t, BODY)).toEqual([17, 18, 19, 20, 21]);
        expect(rowsOf(t, LEGS)[0]).toBe(HIP_ROW);
      }
      expect(rowsOf(seatedTexture(standing, 'down'), LEGS).length).toBeLessThan(7);
      expect(rowsOf(seatedTexture(standing, 'up'), LEGS)).toEqual([HIP_ROW]);
    }
  });

  it('brings the knees forward from the side, and facing left is facing right mirrored', () => {
    const right = seatedTexture(figure(30), 'right');
    const far = (t: Texture, y: number) => { let x = 31; while (t.data[y * 32 + x] === 0) x--; return x; };
    expect(far(right, HIP_ROW)).toBeGreaterThan(21 + 3);
    expect(far(right, HIP_ROW - 4)).toBe(21);
    expect(seatedTexture(flip(figure(30)), 'left').data).toEqual(flip(right).data);
  });

  it('leaves the standing picture alone', () => {
    const standing = figure(30), before = standing.data.slice();
    seatedTexture(standing, 'right');
    expect(standing.data).toEqual(before);
  });
});

describe('sitting down and standing up', () => {
  const world = compileWorld(defaultLayout(), builtInCatalog());
  const chair = world.objects.find((o) => o.item.id === 'chair' && o.obj.rot === 2)!;
  const opts = { match: false, playing: () => false, still: false };
  // Only what the module reads of a person.
  const person = (id = 'a'): Player => ({ id, x: chair.x + 0.3, y: chair.y + 0.6, a: 0, moving: false }) as Player;

  it('eases in after half a second, eases out on the first step, and never moves the person', () => {
    const p = person(), real = { x: p.x, y: p.y, a: p.a };
    stepSeating([p], world, 0, opts);
    stepSeating([p], world, SIT_AFTER_MS - 10, opts);
    expect(p.sit).toBeUndefined();
    expect(drawnAt(p)).toBe(p);
    let now = SIT_AFTER_MS;
    stepSeating([p], world, now, opts);
    stepSeating([p], world, (now += SIT_EASE_MS / 4), opts);
    expect(p.sit!.k).toBeGreaterThan(0);
    expect(p.sit!.k).toBeLessThan(1);
    stepSeating([p], world, (now += SIT_EASE_MS), opts);
    expect(p.sit).toMatchObject({ k: 1, seated: true, a: -Math.PI / 2 });
    expect(drawnAt(p).x).toBeCloseTo(chair.x + 0.5);
    expect(eyeDrop(p)).toBeGreaterThan(0);
    expect([inFront(p, 'down') > 0, inFront(p, 'up')]).toEqual([true, 0]);
    expect({ x: p.x, y: p.y, a: p.a }).toEqual(real);

    p.moving = true;
    p.x -= 0.05;
    stepSeating([p], world, (now += SIT_EASE_MS / 2), opts);
    expect(p.sit!.k).toBeLessThan(1);
    stepSeating([p], world, (now += SIT_EASE_MS), opts);
    expect(p.sit).toBeUndefined();
    expect(eyeDrop(p)).toBe(0);
  });

  it('is at once with reduced motion', () => {
    const p = person(), still = { ...opts, still: true };
    stepSeating([p], world, 10_000, still);
    stepSeating([p], world, 10_000 + SIT_AFTER_MS, still);
    expect(p.sit!.k).toBe(1);
    p.moving = true;
    stepSeating([p], world, 10_000 + SIT_AFTER_MS + 1, still);
    expect(p.sit).toBeUndefined();
  });

  it('never seats someone in a go-cart, takes them off a chair at once, and leaves the chair to others', () => {
    const p = person(), q = person('q');
    q.x += 0.1;
    for (const t of [12_000, 13_000]) stepSeating([p], world, t, opts);
    expect(p.sit!.k).toBe(1);
    p.cart = true;
    stepSeating([p], world, 13_016, opts);
    expect(p.sit).toBeUndefined();
    for (const t of [14_000, 15_000, 16_000]) stepSeating([p, q], world, t, opts);
    expect(p.sit).toBeUndefined();
    expect(q.sit!.k).toBe(1);
  });

  const match = { ...opts, match: true, playing: (id: string) => id === 'a' };

  it('seats nobody while a match is on: players and everyone else stand up at once, without the ease', () => {
    const p = person(), q = person('q');
    const other = world.objects.find((o) => o.item.id === 'chair' && o !== chair)!;
    [q.x, q.y] = [other.x + 0.5, other.y + 0.5];
    for (const t of [20_000, 21_000, 22_000]) stepSeating([p, q], world, t, opts);
    expect([p.sit!.k, q.sit!.k]).toEqual([1, 1]);
    stepSeating([p, q], world, 22_016, match);
    expect([p.sit, q.sit]).toEqual([undefined, undefined]);
    for (const t of [23_000, 24_000, 25_000]) stepSeating([p, q], world, t, match);
    expect([p.sit, q.sit]).toEqual([undefined, undefined]);
    expect([eyeDrop(p), eyeDrop(q)]).toEqual([0, 0]);
  });

  it('leaves a player standing after the match, back on their chair, until they have walked; everyone else sits again', () => {
    const p = person(), q = person('q');
    const other = world.objects.find((o) => o.item.id === 'chair' && o !== chair)!;
    [q.x, q.y] = [other.x + 0.5, other.y + 0.5];
    const home = { x: p.x, y: p.y };
    [p.x, p.y] = [other.x + 3, other.y]; // away in the match
    stepSeating([p, q], world, 40_000, match);
    Object.assign(p, home); // put back
    for (const t of [41_000, 42_000, 60_000]) stepSeating([p, q], world, t, opts);
    expect(p.sit).toBeUndefined();
    expect(q.sit!.k).toBe(1);
    p.moving = true;
    stepSeating([p, q], world, 60_016, opts);
    p.moving = false;
    for (const t of [60_032, 61_000, 62_000]) stepSeating([p, q], world, t, opts);
    expect(p.sit!.k).toBe(1);
  });

  it('in the lobby and when the match is over, stands up the players only', () => {
    const p = person(), q = person('q');
    const other = world.objects.find((o) => o.item.id === 'chair' && o !== chair)!;
    [q.x, q.y] = [other.x + 0.5, other.y + 0.5];
    for (const t of [80_000, 81_000, 82_000]) stepSeating([p, q], world, t, { ...match, match: false });
    expect(p.sit).toBeUndefined();
    expect(q.sit!.k).toBe(1);
  });

  it('keeps someone who left a running match standing too', () => {
    const p = person();
    stepSeating([p], world, 70_000, match);
    for (const t of [71_000, 72_000]) stepSeating([p], world, t, { ...opts, match: true }); // left; the others play on
    for (const t of [73_000, 74_000]) stepSeating([p], world, t, opts);
    expect(p.sit).toBeUndefined();
  });

  it('stays seated through an office change that keeps the chair', () => {
    const p = person();
    for (const t of [30_000, 31_000, 32_000]) stepSeating([p], world, t, opts);
    stepSeating([p], compileWorld(defaultLayout(), builtInCatalog()), 32_016, opts);
    expect(p.sit!.k).toBe(1);
  });
});
