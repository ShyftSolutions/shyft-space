import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { RunningServer } from '../../server/app';
import { connectClient, startTestServer, type TestClient } from './helpers';

let server: RunningServer;
let clients: TestClient[] = [];

beforeAll(async () => {
  server = await startTestServer();
});
afterEach(() => {
  clients.forEach((c) => c.close());
  clients = [];
});
afterAll(async () => {
  await server.close();
});

describe('large meeting rooms', () => {
  it('limits video to six people, favouring whoever is speaking', async () => {
    // Nine people in Meeting Room A, spread out so no one is in a proximity range.
    for (let i = 0; i < 9; i++) {
      const c = await connectClient(server.port, `P${i}`);
      c.at(2.5 + (i % 3) * 4, [1.5, 3.5, 6.5][Math.floor(i / 3)]); // around the table, not on it
      clients.push(c);
    }
    const last = clients[8];
    const first = await clients[0].next('links', (m) => m.conversation?.members.length === 9);
    expect(first.conversation?.video).toHaveLength(6);
    expect(first.conversation?.video).not.toContain(last.id);

    last.send({ t: 'media', mic: true, cam: true, speaking: true });
    const after = await clients[0].next('links', (m) => m.conversation?.video?.[0] === last.id);
    expect(after.conversation?.video).toHaveLength(6);
  });

  const nineInRoomA = async () => {
    for (let i = 0; i < 9; i++) {
      const c = await connectClient(server.port, `S${i}`);
      c.at(2.5 + (i % 3) * 4, [1.5, 3.5, 6.5][Math.floor(i / 3)]);
      clients.push(c);
    }
    await clients[0].next('links', (m) => m.conversation?.members.length === 9);
  };
  const firstVideo = async (watcher: TestClient) => {
    await watcher.quiet('links', 400);
    return watcher.all('links').at(-1)?.conversation?.video?.[0];
  };

  it('does not count talking while the mic is off', async () => {
    await nineInRoomA();
    const [watcher, speaker, last] = [clients[0], clients[4], clients[8]];
    speaker.send({ t: 'media', mic: true, cam: true, speaking: true });
    await watcher.next('links', (m) => m.conversation?.video?.[0] === speaker.id);
    last.send({ t: 'media', mic: false, cam: true, speaking: true });
    expect(await firstVideo(watcher)).toBe(speaker.id);
  });

  it('stops counting someone as talking once a status turns their mic off', async () => {
    await nineInRoomA();
    const [watcher, speaker, last] = [clients[0], clients[4], clients[8]];
    speaker.send({ t: 'media', mic: true, cam: true, speaking: true });
    await watcher.next('links', (m) => m.conversation?.video?.[0] === speaker.id);
    last.send({ t: 'media', mic: true, cam: true, speaking: true });
    await watcher.next('links', (m) => m.conversation?.video?.[0] === last.id);
    last.send({ t: 'status', kind: 'dnd' });
    await watcher.next('presence', (m) => m.id === last.id && m.mic === false);
    last.send({ t: 'status', kind: 'available' });
    await watcher.next('presence', (m) => m.id === last.id && !!m.status && m.status.kind !== 'dnd'); // In a meeting, shown automatically
    await watcher.next('links', (m) => m.conversation?.members.length === 9);
    expect(await firstVideo(watcher)).toBe(speaker.id);
  });

  it('does not move someone up the video order when they mute without having talked', async () => {
    await nineInRoomA();
    const [watcher, quietOne, speaker] = [clients[0], clients[6], clients[7]];
    quietOne.send({ t: 'media', mic: true, cam: true, speaking: false });
    await watcher.quiet('links', 200);
    speaker.send({ t: 'media', mic: true, cam: true, speaking: true });
    await watcher.next('links', (m) => m.conversation?.video?.[0] === speaker.id);
    speaker.send({ t: 'media', mic: true, cam: true, speaking: false });
    expect(await firstVideo(watcher)).toBe(speaker.id);
    quietOne.send({ t: 'media', mic: false, cam: true, speaking: false });
    expect(await firstVideo(watcher)).toBe(speaker.id);
  });

  it('does not put a muted person who claims to talk first while nobody is talking', async () => {
    await nineInRoomA();
    const [watcher, speaker, claimer] = [clients[0], clients[7], clients[8]];
    speaker.send({ t: 'media', mic: true, cam: true, speaking: true });
    await watcher.next('links', (m) => m.conversation?.video?.[0] === speaker.id);
    speaker.send({ t: 'media', mic: true, cam: true, speaking: false });
    expect(await firstVideo(watcher)).toBe(speaker.id);
    claimer.send({ t: 'media', mic: false, cam: true, speaking: true });
    expect(await firstVideo(watcher)).toBe(speaker.id);
  });

  it('does not limit video in a room of eight or fewer', async () => {
    for (let i = 0; i < 4; i++) {
      const c = await connectClient(server.port, `Q${i}`);
      c.at(2.5 + i * 2, 2.5);
      clients.push(c);
    }
    const msg = await clients[0].next('links', (m) => m.conversation?.members.length === 4);
    expect(msg.conversation?.video).toBeUndefined();
  });
});
