import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { positionContext } from '../../shared/proximity';
import { NEARBY_REFUSED } from '../../src/chat-target';
import type { RunningServer } from '../../server/app';
import { connectClient, errorsOf, handled, startTestServer, type TestClient } from './helpers';

// Who reads a line when the page's choice of audience and the sender's place do not agree: the place decides.

const ROOM = { x: 30.5, y: 3.5 };
const LOBBY = { x: 20.5, y: 19.5 };
const ALONE = { x: 37.5, y: 24.5 };
const DESK = { x: 6.5, y: 12.5 };

let server: RunningServer;
let clients: TestClient[] = [];

beforeEach(async () => {
  server = await startTestServer({ adminToken: 'letmein' });
});
afterEach(async () => {
  clients.forEach((c) => c.close());
  clients = [];
  await server.close();
});

async function join(name: string, at: { x: number; y: number }, extra = {}) {
  const c = await connectClient(server.port, name, extra);
  clients.push(c);
  c.at(at.x, at.y);
  await handled(c);
  return c;
}
const heard = (c: TestClient) => c.all('chat').map((m) => m.text);

describe('a line to the people nearby', () => {
  it('from someone alone on the open floor reaches nobody, and they are told', async () => {
    const far = await join('Far', LOBBY);
    const ada = await join('Ada', ALONE);
    ada.send({ t: 'chat', text: 'anyone?', to: 'nearby' });
    await handled(ada);
    await handled(far);
    expect(heard(far)).toEqual([]);
    expect(heard(ada)).toEqual([]);
    expect(errorsOf(ada)).toEqual([NEARBY_REFUSED]); // the page knows the refusal by these words and puts the line back
  });
});

describe.each(['office', 'nearby'] as const)('a line sent to "%s" from a private place stays there', (to) => {
  it('inside a private room', async () => {
    const out = await join('Out', LOBBY);
    const bea = await join('Bea', { x: 31.5, y: 3.5 });
    const ada = await join('Ada', ROOM);
    ada.send({ t: 'chat', text: 'secret', to });
    await handled(ada);
    await handled(bea);
    await handled(out);
    expect(bea.all('chat')).toMatchObject([{ text: 'secret', scope: 'area' }]);
    expect(heard(out)).toEqual([]);
    expect(errorsOf(ada)).toEqual([]);
  });

  it('at a cubicle desk', async () => {
    const out = await join('Out', LOBBY, { admin: 'letmein' });
    const next = await join('Next', { x: 8.5, y: 12.5 }); // the next desk, two tiles away
    const ada = await join('Ada', DESK);
    out.send({ t: 'admin', op: 'podMode', podId: 'pod-1', mode: 'cubicle' });
    await handled(out);
    expect(positionContext(DESK.x, DESK.y, ada.id, { cubiclePods: new Set(['pod-1']) })).toBe('desk:desk-5-13');
    ada.send({ t: 'chat', text: 'secret', to });
    await handled(ada);
    await handled(next);
    await handled(out);
    expect(ada.all('chat')).toMatchObject([{ text: 'secret', scope: 'desk' }]);
    expect(heard(next)).toEqual([]);
    expect(heard(out)).toEqual([]);
  });
});
