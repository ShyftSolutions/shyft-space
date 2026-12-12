import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunningServer } from '../../server/app';
import { connectClient, startTestServer, type TestClient } from './helpers';

// One unexpected error in a timer must be logged and must not stop the office for everyone.

let server: RunningServer | undefined;
let clients: TestClient[] = [];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

afterEach(async () => {
  clients.forEach((c) => c.close());
  clients = [];
  await server?.close();
  server = undefined;
  vi.restoreAllMocks();
});

describe('a stray error in a timer', () => {
  it('is logged with its source, the timer keeps ticking and the office still answers', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    let calls = 0;
    server = await startTestServer({
      jamTimings: { tickMs: 15, gapMs: 40 },
      jamNow: () => {
        calls++;
        if (calls === 1) throw new Error('jam clock broke');
        return Date.now();
      },
    });
    await wait(120);
    expect(calls).toBeGreaterThan(2); // the jam tick went on after the error
    expect(error.mock.calls.some((c) => String(c[0]).includes('jam tick'))).toBe(true);
    const a = await connectClient(server.port, 'Timer-A');
    const b = await connectClient(server.port, 'Timer-B');
    clients.push(a, b);
    b.send({ t: 'chat', text: 'still here' });
    expect((await a.next('chat', (m) => m.text === 'still here')).name).toBe('Timer-B');
  });
});
