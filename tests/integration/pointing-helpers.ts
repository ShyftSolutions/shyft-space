import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RunningServer, ServerOptions } from '../../server/app';
import { defaultLayout } from '../../shared/default-layout';
import { cloneLayout, type Layout } from '../../shared/layout';
import type { Pid } from '../../shared/pointing';
import { applyPatch, type PointingView } from '../../shared/pointing-view';
import type { PointingState, ServerMsg } from '../../shared/protocol';
import { api, connectClient, newMemberId, startTestServer, type TestClient } from './helpers';

/** Spots on free floor: inside Meeting Room B (ticked as the Pointing Room by `tickRoom`), Meeting Room A, the Lobby. */
export const ROOM = { x: 32.5, y: 2.5 };
export const ROOM2 = { x: 30.5, y: 6.5 };
export const MEET_A = { x: 6.5, y: 2.5 };
export const LOBBY = { x: 19.5, y: 21.5 };
export const POINTING_ROOM = 'meet-b';

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function until(fn: () => boolean, what: string, ms = 4000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

export interface Clock {
  now: number;
  advance(ms: number): void;
}

export interface Booted {
  server: RunningServer;
  clock: Clock;
  dataDir: string;
}

/** Starts a server with a fake Pointing clock and a fast tick. Pass `dataDir` and `clock` to restart on the same data. */
export async function bootPointing(opts: Partial<ServerOptions> & { pointingClock?: Clock } = {}): Promise<Booted> {
  const { pointingClock, ...rest } = opts;
  const clock: Clock = pointingClock ?? { now: 1_800_000_000_000, advance(ms) { this.now += ms; } };
  const dataDir = rest.dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-pointing-'));
  const server = await startTestServer({
    publishCooldownMs: 0, pointingTimings: { tickMs: 10 }, pointingNow: () => clock.now, ...rest, dataDir,
  });
  return { server, clock, dataDir };
}

export async function connect(port: number, name: string, memberId: string | null = newMemberId()): Promise<TestClient> {
  return connectClient(port, name, memberId ? { memberId } : {});
}

/** Publishes the default layout edited by `edit` (by default: Meeting Room B ticked as a Pointing Room). */
export async function publish(port: number, by: TestClient, edit: (l: Layout) => void = tick(POINTING_ROOM)) {
  const cur = await api<{ rev: number }>(port, by, 'GET', '/api/layout');
  const layout = cloneLayout(defaultLayout());
  edit(layout);
  return api(port, by, 'POST', '/api/publish', { baseRev: cur.body.rev, layout });
}
export const tick = (id: string, on = true) => (l: Layout) => {
  const r = l.rooms.find((x) => x.id === id)!;
  if (on) r.pointing = true;
  else delete r.pointing;
};
export async function tickRoom(port: number, by: TestClient) {
  const r = await publish(port, by);
  if (r.status !== 200) throw new Error(`publish failed: ${r.status} ${JSON.stringify(r.body)}`);
}

/** The latest `pointing` snapshot message. */
export const snap = (c: TestClient): PointingState | undefined => c.all('pointing').at(-1);
export const inRoom = (c: TestClient) => {
  const s = snap(c);
  return !!s && s.room !== null;
};

export interface Board {
  me: Pid | null;
  seq: number;
  view: PointingView;
}

/** The board as a browser would hold it: the last snapshot with every patch after it applied in order. */
export function board(c: TestClient): Board | undefined {
  const log = c.log();
  let i = log.length - 1;
  while (i >= 0 && log[i].t !== 'pointing') i--;
  if (i < 0) return undefined;
  const s = log[i] as PointingState;
  if (s.room === null || !s.session) return undefined;
  let view = s.session;
  let seq = s.seq;
  for (const m of log.slice(i + 1)) {
    if (m.t !== 'pointingPatch') continue;
    if (m.seq !== seq + 1) throw new Error(`patch ${m.seq} after ${seq}`);
    view = applyPatch(view, m.patch);
    seq = m.seq;
  }
  return { me: s.me, seq, view };
}
export const view = (c: TestClient) => board(c)?.view;
/** Queue tasks top first. */
export const queueOf = (v: PointingView | undefined) =>
  (v?.tasks ?? []).filter((t) => t.column === null).sort((a, b) => a.order - b.order);
export const refusals = (c: TestClient) => c.all('pointingRefused').map((m) => m.code);
export const notes = (c: TestClient) => c.all('pointingNote').map((m) => m.text);
export const pointingTraffic = (c: TestClient) => c.log().filter((m) => m.t.startsWith('pointing')).length;

/** Walks `c` into the Pointing Room and waits for its board. */
export async function enterRoom(c: TestClient, at = ROOM) {
  const before = c.all('pointing').length;
  c.at(at.x, at.y);
  await until(() => c.all('pointing').length > before && inRoom(c), 'the pointing snapshot');
}

/** Moves the fake clock and waits for one tick of the server to run on it. */
export async function advance(b: Booted, ms: number) {
  b.clock.advance(ms);
  await sleep(40);
}

/** Every Pointing Room frame `c` received, as text (to look for member ids that must never be there). */
export function pointingText(c: TestClient) {
  return c.log().filter((m: ServerMsg) => m.t.startsWith('pointing')).map((m) => JSON.stringify(m)).join('\n');
}
