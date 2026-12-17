// tools/bots.ts through the pretend portal: the real command, with its credential in the environment.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { joinDirect, startPortalOffice, type PortalOffice } from './portal-helpers';
import type { TestClient } from './helpers';

let office: PortalOffice | undefined;
let sam: TestClient | undefined;
afterEach(async () => {
  sam?.close();
  sam = undefined;
  await office?.close();
  office = undefined;
  vi.restoreAllMocks();
});

const TSX = path.resolve(__dirname, '../../node_modules/.bin/tsx');
const BOTS = path.resolve(__dirname, '../../tools/bots.ts');

/** Runs the bots command; resolves with what it printed and how it ended. `during` runs while the bots are still on. */
function runBots(args: string[], env: Record<string, string>, during?: (printed: () => string) => Promise<void>) {
  const child = spawn(TSX, [BOTS, ...args], { env: { ...process.env, OFFICE_BOTS_TOKEN: '', OFFICE_BOTS_COOKIE: '', ...env } });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const done = new Promise<{ code: number | null; out: string }>((resolve) => child.on('close', (code) => resolve({ code, out })));
  const side = during?.(() => out);
  return Promise.all([done, side]).then(([r]) => r);
}

describe('bots through a portal', () => {
  it('joins 4 bots as one person, counts them as 4 players and links the whole group', async () => {
    office = await startPortalOffice();
    const cookie = office.portal.login('alex');
    const url = `ws://127.0.0.1:${new URL(office.portal.url).port}${office.portal.prefix}/ws`;
    const result = await runBots(['--url', url, '--count', '4', '--groups', '1x4'], { OFFICE_BOTS_COOKIE: cookie }, async (printed) => {
      // While they are in: somebody else sees four players with the account's name.
      while (!printed().includes('Through a portal')) await new Promise((r) => setTimeout(r, 50));
      await new Promise((r) => setTimeout(r, 1000));
      sam = await joinDirect(office!, office!.portal.mint('sam'));
      const end = Date.now() + 10_000;
      while (sam.players.filter((p) => p.name === 'Alex Rivera').length < 4 && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
      expect(sam.players.filter((p) => p.name === 'Alex Rivera')).toHaveLength(4);
      expect(new Set(sam.players.filter((p) => p.name === 'Alex Rivera').map((p) => p.memberId)).size).toBe(1);
    });
    expect(result.out).toContain('All 4 bots are linked to exactly their own group.');
    expect(result.out).toContain('all 4 bots are one person');
    expect(result.out).not.toContain(cookie.split('=')[1]);
    expect(result.code).toBe(0);
  }, 40_000);

  it('works with a personal token too, and refuses --pets with one line', async () => {
    office = await startPortalOffice();
    const token = office.portal.personalToken('alex');
    const url = `ws://127.0.0.1:${new URL(office.portal.url).port}${office.portal.prefix}/ws`;
    const refused = await runBots(['--url', url, '--count', '4', '--groups', '1x4', '--pets'], { OFFICE_BOTS_TOKEN: token });
    expect(refused.code).toBe(1);
    expect(refused.out.trim().split('\n')).toHaveLength(1);
    expect(refused.out).toMatch(/--pets.*same person/);
    expect(refused.out).not.toContain(token);
    const ok = await runBots(['--url', url, '--count', '4', '--groups', '1x4'], { OFFICE_BOTS_TOKEN: token });
    expect(ok.out).toContain('All 4 bots are linked to exactly their own group.');
    expect(ok.code).toBe(0);
  }, 40_000);

  it('says so when the portal does not know the credential, and never prints it', async () => {
    office = await startPortalOffice();
    const url = `ws://127.0.0.1:${new URL(office.portal.url).port}${office.portal.prefix}/ws`;
    const result = await runBots(['--url', url, '--count', '2', '--groups', '1x2'], { OFFICE_BOTS_COOKIE: 'pretend_portal_session=not-a-session-1234' });
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/Bot 1 was refused \(401\)/);
    expect(result.out).not.toContain('not-a-session-1234');
  }, 40_000);

  it('explains the per-person limit when the office refuses the next bot with a 429', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    office = await startPortalOffice({ server: { maxSocketsPerAddress: 3 } });
    // Straight at the office's own address, where the refusal is the office's own answer.
    const token = office.portal.mint('alex');
    const result = await runBots(['--url', `ws://127.0.0.1:${office.server.port}/ws`, '--count', '4', '--groups', '1x4'], { OFFICE_BOTS_TOKEN: token });
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/Bot 4 was refused \(429\).*same person.*MAX_SOCKETS_PER_ADDRESS.*as one/);
    expect(result.out).not.toContain(token);
  }, 40_000);

  it('hints at the limit when a portal turns the office\'s refusal into its own error', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    office = await startPortalOffice({ server: { maxSocketsPerAddress: 3 } });
    const cookie = office.portal.login('alex');
    const url = `ws://127.0.0.1:${new URL(office.portal.url).port}${office.portal.prefix}/ws`;
    const result = await runBots(['--url', url, '--count', '4', '--groups', '1x4'], { OFFICE_BOTS_COOKIE: cookie });
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/Bot 4 was refused: the portal answered 502.*MAX_SOCKETS_PER_ADDRESS/);
    expect(result.out).not.toContain(cookie.split('=')[1]);
  }, 40_000);
});

describe('bots without a portal credential', () => {
  it('start their own office as before', async () => {
    const result = await runBots(['--count', '4', '--groups', '1x4'], {});
    expect(result.out).toContain('All 4 bots are linked to exactly their own group.');
    expect(result.out).not.toMatch(/portal/i);
    expect(result.code).toBe(0);
  }, 40_000);
});
