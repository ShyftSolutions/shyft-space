// How go-carts look (src/cart.ts): the picture of someone in one, the cockpit, tyre marks and dust.
import { describe, expect, it } from 'vitest';
import type { Dir, Texture } from '../../src/art';
import { CART_LOOK, CART_LOOK_DOWN, CART_LOOK_UP, easeIntoCart, mouseLook } from '../../src/look';
import { CART_H, CART_HEADROOM, CART_TILT, CART_W, CART_WIDEN, cartDust, cartPlane, cartTexture, cartWide, cockpitParts, cockpitTexture, cockpitTop, frontWheelTexture, markStrength, needleStep, needleTexture, rimTexture, steeringTexture, stepCarts, tyreMarks } from '../../src/cart';
import type { Player } from '../../src/types';

const HEAD = 0xff0000aa, BODY = 0xff00aa00, LEGS = 0xffaa0000;
function figure(): Texture {
  const data = new Uint32Array(32 * 32);
  for (let y = 1; y <= 30; y++) for (let x = 10; x <= 21; x++) data[y * 32 + x] = y > 23 ? LEGS : y > 15 ? BODY : HEAD;
  return { w: 32, h: 32, data };
}
const packed = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return ((255 << 24) | ((n & 255) << 16) | (n & 0xff00) | (n >> 16)) >>> 0;
};
const count = (t: Texture, c: number) => t.data.reduce((n, v) => n + +(v === c), 0);
const SHIRT = '#3366cc', SKIN = '#f0c8a0';

describe('the picture of someone in a go-cart', () => {
  it('shows the whole head, and a cart in the shirt colour, from all four sides', () => {
    const seen = new Set<string>();
    for (const dir of ['down', 'up', 'left', 'right'] as Dir[]) {
      const t = cartTexture(figure(), dir, 0, SHIRT, SKIN);
      expect([t.w, t.h]).toEqual([CART_W, CART_H]);
      expect(count(t, HEAD)).toBeGreaterThan(130); // of 180: the wheel or a hand may be in front of the chin
      expect(count(t, packed(SHIRT))).toBeGreaterThan(40);
      expect(t.data.subarray(0, CART_HEADROOM * CART_W).some((c) => c !== 0)).toBe(false); // where the name tag goes by
      expect(t.data.subarray((CART_H - 1) * CART_W).some((c) => c !== 0)).toBe(true); // the wheels stand on the last row
      seen.add(t.data.join());
    }
    expect(seen.size).toBe(4);
  });
  it('has a number 1 that reads the right way round on both sides', () => {
    const ink = packed('#1b1a22');
    /** The 8 x 7 number plate on the cart's side, as rows of # (ink) and . */
    const plate = (dir: Dir, x0: number) => {
      const t = cartTexture(figure(), dir, 0, SHIRT, SKIN);
      return Array.from({ length: 7 }, (_, y) => Array.from({ length: 8 }, (_, x) => (t.data[(32 + y) * t.w + x0 + x] === ink ? '#' : '.')).join(''));
    };
    const one = ['........', '...##...', '..###...', '...##...', '...##...', '...##...', '........'];
    expect(plate('right', 18)).toEqual(one);
    expect(plate('left', CART_W - 18 - 8)).toEqual(one);
  });
  it('turns its wheels', () => {
    for (const dir of ['down', 'up', 'left', 'right'] as Dir[]) {
      expect(new Set([0, 1, 2].map((phase) => cartTexture(figure(), dir, phase, SHIRT, SKIN).data.join())).size).toBe(3);
    }
  });
  it('falls back to a colour of its own for a shirt it cannot read', () => {
    expect(cartTexture(figure(), 'down', 0, 'url(x)', '').data.some((c) => c !== 0)).toBe(true);
  });
});

describe('your own cockpit', () => {
  it('has the cart in your colour and a steering wheel that turns', () => {
    expect(count(cockpitTexture(SHIRT), packed(SHIRT))).toBeGreaterThan(400);
    expect(count(rimTexture(SHIRT), packed(SHIRT))).toBeGreaterThan(300);
    expect(steeringTexture(0, SHIRT, SKIN).data).not.toEqual(steeringTexture(0.5, SHIRT, SKIN).data);
    expect(count(steeringTexture(0.5, SHIRT, SKIN), packed(SKIN))).toBeGreaterThan(60); // both hands
  });
  it('has a rim on each side that mirrors the other, and front wheels that turn in five steps', () => {
    const l = rimTexture(SHIRT, false), r = rimTexture(SHIRT, true);
    for (let y = 0; y < l.h; y++) for (let x = 0; x < l.w; x++) expect(r.data[y * r.w + x]).toBe(l.data[y * l.w + l.w - 1 - x]);
    expect(new Set([-2, -1, 0, 1, 2].map((n) => frontWheelTexture(n).data.join())).size).toBe(5);
  });
  it('has a needle that follows the speed in 16 steps', () => {
    expect(needleStep(0)).toBe(0);
    expect(needleStep(100)).toBe(15);
    expect(needleStep(3.75)).toBeGreaterThan(5);
    expect(needleTexture(0).data).not.toEqual(needleTexture(7.5).data);
  });
  const view = { shirt: SHIRT, skin: SKIN, steer: 0, speed: 0, now: 0, still: false };
  it('covers everything below row 140 at any width, and has rims from the screen corners', () => {
    for (const [w, h] of [[320, 180], [384, 180], [640, 180], [200, 180], [640, 360]]) {
      const size = h / 180, { fill, parts } = cockpitParts(w, h, view);
      expect(fill).toEqual({ x: 0, y: Math.round(h - 40 * size), w, h: Math.round(40 * size) });
      const l = parts.find((p) => p.key.startsWith('rimL'))!, r = parts.find((p) => p.key.startsWith('rimR'))!;
      expect(l.x).toBeLessThanOrEqual(0);
      expect(r.x + r.w).toBeGreaterThanOrEqual(w);
    }
  });
  it('trembles by at most a row and leans at most three columns at speed (the cockpit slides toward the turn, so you lean against it), and not at all with less motion', () => {
    const top = (v: Partial<typeof view>, now = 0) => cockpitParts(320, 180, { ...view, ...v, now }).fill.y;
    const nose = (v: Partial<typeof view>) => cockpitParts(320, 180, { ...view, ...v }).parts.find((p) => p.key.startsWith('nose'))!.x;
    expect(top({ speed: 7 }, 0)).toBe(top({ speed: 0 }));
    expect(top({ speed: 7 }, 60)).toBe(top({ speed: 0 }) + 1);
    expect(top({ speed: 7, still: true }, 60)).toBe(top({ speed: 0 }));
    expect(nose({ speed: 7, steer: 1 }) - nose({ speed: 7, steer: 0 })).toBe(3);
    expect(nose({ speed: 7, steer: -1 }) - nose({ speed: 7, steer: 0 })).toBe(-3);
    expect(nose({ speed: 7, steer: 1, still: true })).toBe(nose({ speed: 0, steer: 0 }));
  });
  it('turns the front wheels and the steering wheel with the steering', () => {
    const keys = (steer: number) => cockpitParts(320, 180, { ...view, steer }).parts.map((p) => p.key).join();
    expect(keys(0)).not.toBe(keys(1));
    expect(keys(0.5)).not.toBe(keys(1));
  });
});

describe('tyre marks and dust', () => {
  const person = (cart?: true) => ({ id: 'a', x: 5, y: 5, a: 0, cart }) as unknown as Player;
  let now = 10_000;
  /** Drives `seconds` at 6 tiles a second eastwards while pointing at `a`. */
  const go = (p: Player, a: number, seconds: number, still = false) => {
    for (let i = 0; i < seconds * 60; i++) {
      now += 1000 / 60;
      p.x += 6 / 60;
      p.a = a;
      stepCarts([p], now, still);
    }
  };
  const clear = () => stepCarts([], (now += 10_000), false);

  it('come in a drift, not when going straight or on foot, and fade away', () => {
    clear();
    const p = person(true);
    go(p, 0, 1);
    expect(tyreMarks()).toHaveLength(0);
    go(p, 0.8, 0.5);
    const made = tyreMarks().length;
    expect(made).toBeGreaterThan(10);
    expect(cartDust().length).toBeGreaterThan(3);
    const m = tyreMarks()[0];
    expect(markStrength(m, m.at)).toBe(1);
    expect(markStrength(m, m.at + 4000)).toBeLessThan(0.5);
    clear();
    expect(tyreMarks()).toHaveLength(0);
    expect(cartDust()).toHaveLength(0);
    go(person(), 0.8, 0.5);
    expect(tyreMarks()).toHaveLength(0);
  });
  it('are not drawn between two places the server put someone', () => {
    clear();
    const p = person(true);
    go(p, 0, 0.2);
    p.x += 12;
    stepCarts([p], (now += 16), false);
    expect(tyreMarks()).toHaveLength(0);
  });
  it('a small puff comes with the cart and goes with it', () => {
    clear();
    const p = person();
    stepCarts([p], (now += 16), false);
    p.cart = true;
    stepCarts([p], (now += 16), false);
    expect(cartDust().length).toBeGreaterThan(5);
  });
  it('with less motion there is no dust, no puff and no mark', () => {
    clear();
    const p = person();
    stepCarts([p], (now += 16), true);
    p.cart = true;
    go(p, 0.8, 1, true);
    expect(tyreMarks()).toHaveLength(0);
    expect(cartDust()).toHaveLength(0);
  });
  it('never pile up: a crowd drifting for long keeps to a fixed number', () => {
    clear();
    const crowd = Array.from({ length: 25 }, () => person(true));
    for (let i = 0; i < 240; i++) {
      now += 1000 / 60;
      for (const p of crowd) Object.assign(p, { x: p.x + 0.1, a: 0.8 });
      stepCarts(crowd, now, false);
    }
    expect(tyreMarks().length).toBeLessThanOrEqual(600);
    expect(cartDust().length).toBeLessThanOrEqual(160);
  });
});

describe('where your own cockpit sits', () => {
  const h = 720, size = h / 180;
  const view = { shirt: SHIRT, skin: SKIN, steer: 0, speed: 0, now: 0, still: false };
  it('is the same at every pitch: it only depends on the picture height, and reaches the bottom', () => {
    expect(cockpitTop(h)).toBe(h - 72 * size);
    expect(cockpitTop(180)).toBe(108);
    const { fill, parts } = cockpitParts(1280, h, view);
    expect(fill.y + fill.h).toBe(h);
    expect(parts.every((p) => p.y < h)).toBe(true);
    for (const q of parts.filter((p) => /^(nose|rim)/.test(p.key))) expect(q.y + q.h).toBe(h); // the dash and the rims end at the bottom edge
    expect(cockpitParts.length).toBe(3); // no `look` any more: width, height and the view
  });
  it('keeps every piece within its place when looking at speed: at most one row down', () => {
    const still = cockpitParts(1280, h, view), fast = cockpitParts(1280, h, { ...view, speed: 7, now: 60 });
    fast.parts.forEach((q, i) => expect(q.y - still.parts[i].y).toBe(size));
  });
});

describe('the camera in a cart', () => {
  const person = (cart?: true) => ({ id: 'c', x: 5, y: 5, a: 0, cart }) as unknown as Player;
  let now = 500_000;
  const drive = (p: Player, still: boolean, seconds = 3) => {
    for (let i = 0; i < seconds * 60; i++) {
      now += 1000 / 60;
      p.x += 7.5 / 60;
      stepCarts([p], now, still);
    }
  };
  it('tilts about 6 degrees down', () => {
    expect(CART_TILT).toBeCloseTo((6 * Math.PI) / 180, 5);
  });
  it('opens the field of view from 0.66 to about 0.76 as you speed up, smoothly', () => {
    expect(cartPlane(0.66, 0)).toBe(0.66);
    expect(cartPlane(0.66, 1)).toBeCloseTo(0.76, 5);
    expect(cartPlane(0.66, 9)).toBeCloseTo(0.66 + CART_WIDEN, 5);
    const p = person(true);
    stepCarts([p], (now += 16), false);
    const seen: number[] = [];
    for (let i = 0; i < 120; i++) { drive(p, false, 1 / 60); seen.push(cartWide(p)); }
    expect(seen[0]).toBeLessThan(0.1);
    expect(seen[119]).toBeGreaterThan(0.8);
    for (let i = 1; i < seen.length; i++) expect(seen[i] - seen[i - 1]).toBeLessThan(0.05);
  });
  it('does not widen with less motion', () => {
    const p = person(true);
    stepCarts([p], (now += 16), true);
    drive(p, true);
    expect(cartWide(p)).toBe(0);
  });
  it('changes nothing on foot: no widening, however fast', () => {
    const p = person();
    stepCarts([p], (now += 16), false);
    drive(p, false);
    expect(cartWide(p)).toBe(0);
    expect(cartWide(person())).toBe(0);
    p.cart = true;
    stepCarts([p], (now += 16), false);
    drive(p, false);
    expect(cartWide(p)).toBeGreaterThan(0.5);
    p.cart = undefined;
    stepCarts([p], (now += 16), false);
    expect(cartWide(p)).toBe(0);
  });
});

describe('looking up and down in a cart', () => {
  const deg = (r: number) => (r * 180) / Math.PI;
  it('is limited to 14 degrees up and 10 down, and moves back at once', () => {
    const up = mouseLook(0, -1e6, false, undefined, CART_LOOK), down = mouseLook(0, 1e6, false, undefined, CART_LOOK);
    expect(deg(up)).toBeCloseTo(14, 5);
    expect(deg(down)).toBeCloseTo(-10, 5);
    expect(mouseLook(up, 10, false, undefined, CART_LOOK)).toBeLessThan(up); // no dead zone
    expect(mouseLook(down, -10, false, undefined, CART_LOOK)).toBeGreaterThan(down);
    expect(deg(mouseLook(0, 1e6, true, undefined, CART_LOOK))).toBeCloseTo(14, 5); // inverted
  });
  it('is unchanged on foot: 60 degrees either way', () => {
    expect(deg(mouseLook(0, -1e6, false))).toBeCloseTo(60, 5);
    expect(deg(mouseLook(0, 1e6, false))).toBeCloseTo(-60, 5);
  });
  it('eases a steeper view into the range in about 200 ms, and at once with less motion', () => {
    const start = (50 * Math.PI) / 180;
    expect(easeIntoCart(CART_LOOK_UP / 2, 16, false)).toBe(CART_LOOK_UP / 2); // inside: untouched
    let p = start;
    for (let ms = 16; ms < 100; ms += 16) { const next = easeIntoCart(p, 16, false); expect(next).toBeLessThan(p); p = next; }
    expect(p).toBeGreaterThan(CART_LOOK_UP);
    for (let ms = 100; ms <= 224; ms += 16) p = easeIntoCart(p, 16, false);
    expect(p).toBe(CART_LOOK_UP);
    expect(easeIntoCart(start, 16, true)).toBe(CART_LOOK_UP);
    expect(easeIntoCart(-start, 16, true)).toBe(-CART_LOOK_DOWN);
  });
});
