import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunningServer, ServerOptions } from '../../server/app';
import { CART_PER_SECOND, CART_TOP_SPEED } from '../../shared/cart';
import type { ClientMsg } from '../../shared/protocol';
import { connectClient, newMemberId, startTestServer, type TestClient } from './helpers';

vi.setConfig({ testTimeout: 15_000 });

let server: RunningServer | undefined;
let clients: TestClient[] = [];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const boot = async (opts: Partial<ServerOptions> = {}) => (server = await startTestServer(opts));
const join = async (name: string, extra = {}) => {
  const c = await connectClient(server!.port, name, { memberId: newMemberId(), ...extra });
  clients.push(c);
  return c;
};

afterEach(async () => {
  clients.forEach((c) => c.close());
  clients = [];
  await server?.close();
  server = undefined;
});

describe('go-carts between browsers', () => {
  it('tells the others, not the driver, and someone who comes in later sees the cart', async () => {
    await boot();
    const a = await join('A'), b = await join('B');
    a.send({ t: 'cart', on: true });
    expect(await b.next('cart')).toEqual({ t: 'cart', id: a.id, on: true });
    expect(await a.quiet('cart', 150)).toEqual([]);
    const c = await join('C');
    expect(c.players.find((p) => p.id === a.id)?.cart).toBe(true);
    expect(c.players.find((p) => p.id === b.id)).not.toHaveProperty('cart');
    a.send({ t: 'cart', on: false });
    expect(await b.next('cart')).toEqual({ t: 'cart', id: a.id, on: false });
    const d = await join('D');
    expect(d.players.find((p) => p.id === a.id)).not.toHaveProperty('cart');
  });

  it('ignores a message that is not a yes or a no, and one that changes nothing', async () => {
    await boot();
    const a = await join('A'), b = await join('B');
    for (const on of ['true', 1, null, undefined, {}]) a.send({ t: 'cart', on } as unknown as ClientMsg);
    a.send({ t: 'cart', on: false });
    expect(await b.quiet('cart', 200)).toEqual([]);
  });

  it('passes on a few changes a second and tells the driver how things stand after too many', async () => {
    await boot();
    const a = await join('A'), b = await join('B');
    for (let i = 0; i < CART_PER_SECOND + 1; i++) a.send({ t: 'cart', on: i % 2 === 0 });
    await wait(200);
    expect(b.all('cart')).toHaveLength(CART_PER_SECOND);
    expect(a.all('cart')).toEqual([{ t: 'cart', id: a.id, on: false }]); // the fifth (on) did not count
  });

  it('puts the cart away, for everyone, on starting and on joining a match, and refuses one during it', async () => {
    await boot();
    const a = await join('A'), b = await join('B'), c = await join('C');
    a.send({ t: 'cart', on: true });
    b.send({ t: 'cart', on: true });
    await c.next('cart', (m) => m.id === a.id);
    await wait(100);
    a.send({ t: 'arena', op: 'start' });
    expect(await c.next('cart', (m) => m.id === a.id && !m.on)).toBeTruthy();
    expect(await a.next('cart', (m) => m.id === a.id)).toEqual({ t: 'cart', id: a.id, on: false });
    // The cart is gone before the match is told of its driver.
    const order = c.log().filter((m) => (m.t === 'cart' && m.id === a.id && !m.on) || (m.t === 'arena' && m.match));
    expect(order[0]?.t).toBe('cart');
    b.send({ t: 'arena', op: 'join' });
    expect(await c.next('cart', (m) => m.id === b.id && !m.on)).toBeTruthy();
    const before = c.all('cart').length;
    a.send({ t: 'cart', on: true });
    expect(await a.next('cart', (m) => m.id === a.id)).toEqual({ t: 'cart', id: a.id, on: false });
    await wait(150);
    expect(c.all('cart')).toHaveLength(before);
    // After the match it works again.
    a.send({ t: 'arena', op: 'leave' });
    await wait(1000);
    a.send({ t: 'cart', on: true });
    expect(await c.next('cart', (m) => m.id === a.id && m.on)).toBeTruthy();
  });

  it('is gone with the connection, and never written to the data folder', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-cart-'));
    await boot({ dataDir });
    const memberId = newMemberId();
    const a = await join('A', { memberId }), b = await join('B');
    a.send({ t: 'cart', on: true });
    await b.next('cart');
    a.close();
    await b.next('leave');
    const again = await join('A', { memberId });
    expect(await b.next('join')).not.toHaveProperty('player.cart');
    again.send({ t: 'cart', on: true }); // what the browser does after a reconnect
    expect(await b.next('cart')).toEqual({ t: 'cart', id: again.id, on: true });
    await server!.close();
    server = undefined;
    for (const f of fs.readdirSync(dataDir, { recursive: true, withFileTypes: true })) {
      if (f.isFile()) expect(fs.readFileSync(path.join(f.parentPath, f.name), 'utf8')).not.toMatch(/"cart"/);
    }
  });

  it('lets a driver go straight on at full speed with the move check on', async () => {
    await boot({ moveSpeedCheck: true });
    const a = await join('A');
    a.send({ t: 'cart', on: true });
    // To and fro along an empty stretch, at the rhythm of a browser.
    const x0 = 20.5, y = 19.5, long = 3;
    a.at(x0, y);
    const t0 = Date.now();
    while (Date.now() - t0 < 3000) {
      await wait(63);
      const d = (((Date.now() - t0) / 1000) * CART_TOP_SPEED) % (2 * long);
      a.at(x0 + (d < long ? d : 2 * long - d), y);
    }
    expect(server!.moveStats()).toMatchObject({ wall: 0, speed: 0 });
  });
});
