import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { RunningServer } from '../../server/app';
import { connectClient, startTestServer, type TestClient } from './helpers';

// LOG_NAMES off (the image's setting): the join, leave and flood lines name people by id only. On (the default, as
// today): the display name is there too.

const NAME = 'Ada Sentinel';
let server: RunningServer | undefined;
let spy: MockInstance<typeof console.log>;
let clients: TestClient[] = [];

beforeEach(() => {
  spy = vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(async () => {
  clients.forEach((c) => c.close());
  clients = [];
  await server?.close();
  server = undefined;
  vi.restoreAllMocks();
});

const lines = () => spy.mock.calls.map((args) => args.map(String).join(' '));

/** Joins, floods chat and call setup, leaves; returns the person's id and the lines logged about it. */
async function visit(): Promise<{ id: string; logged: string[] }> {
  const ada = await connectClient(server!.port, NAME);
  clients.push(ada);
  for (let i = 0; i < 12; i++) ada.send({ t: 'chat', text: `line ${i}` });
  const big = 'x'.repeat(40 * 1024);
  for (let i = 0; i < 30; i++) ada.send({ t: 'rtc', to: 'nobody', data: big });
  await expect.poll(() => lines().filter((l) => l.includes('rate limit')).length).toBe(2);
  ada.close();
  await expect.poll(() => lines().some((l) => l.startsWith('- '))).toBe(true);
  return { id: ada.id, logged: lines() };
}

describe('names in log lines', () => {
  it('with logNames off, join, flood and leave lines carry the id and never the name', async () => {
    server = await startTestServer({ logNames: false });
    const { id, logged } = await visit();
    const about = logged.filter((l) => l.startsWith('+ ') || l.startsWith('- ') || l.includes('rate limit'));
    expect(about).toHaveLength(4);
    expect(about).toContain(`+ ${id} (1 online)`);
    expect(about).toContain(`- ${id} (0 online)`);
    for (const line of about.filter((l) => l.includes('rate limit'))) expect(line).toContain(`: ${id} sent too many`);
    expect(logged.join('\n')).not.toContain('Ada');
    expect(logged.join('\n')).not.toContain('Sentinel');
  });

  it('by default the name is there, as today', async () => {
    server = await startTestServer();
    const { id, logged } = await visit();
    const about = logged.filter((l) => l.startsWith('+ ') || l.startsWith('- ') || l.includes('rate limit'));
    expect(about).toHaveLength(4);
    expect(about).toContain(`+ "${NAME}" (${id}) (1 online)`);
    expect(about).toContain(`- "${NAME}" (${id}) (0 online)`);
    for (const line of about.filter((l) => l.includes('rate limit'))) expect(line).toContain(`: "${NAME}" (${id}) sent too many`);
  });
});
