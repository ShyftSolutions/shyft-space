import { afterEach, describe, expect, it, vi } from 'vitest';
import { compileDefault, setWorld } from '../../shared/map';
import { LIMITS, TIMINGS } from '../../shared/pointing';
import { clampImportRow } from '../../shared/pointing-csv';
import { api, newMemberId, type TestClient } from './helpers';
import { LOBBY, ROOM2, advance, board, bootPointing, connect, enterRoom, tickRoom, until, view, type Booted } from './pointing-helpers';

// POST /api/pointing/import: one part per request, for the host standing in the room; every row is clamped again.
vi.setConfig({ testTimeout: 30_000 });

let b: Booted;
let clients: TestClient[] = [];
afterEach(async () => {
  clients.forEach((c) => c.close());
  clients = [];
  await b?.server.close();
  setWorld(compileDefault());
});

const op = (c: TestClient, body: Record<string, unknown>) => c.send({ t: 'pointing', ...body } as never);
const importPart = (c: TestClient | null, rows: unknown, raw?: string) => api(b.server.port, c, 'POST', '/api/pointing/import', raw ? undefined : { rows }, raw);
const row = (n: number, extra: Record<string, unknown> = {}) => ({ key: `IMP-${n}`, title: `Ticket ${n}`, ...extra });

/** Splits clamped rows into parts as the board will: at most 100 rows and 1 MB of JSON (in bytes) each. */
function parts(rows: unknown[]): unknown[][] {
  const out: unknown[][] = [];
  let cur: unknown[] = [];
  const bytes = (r: unknown[]) => new TextEncoder().encode(JSON.stringify({ rows: r })).length;
  for (const r of rows) {
    if (cur.length && (cur.length >= LIMITS.importPartRows || bytes([...cur, r]) > LIMITS.importPartBytes)) {
      out.push(cur);
      cur = [];
    }
    cur.push(r);
  }
  if (cur.length) out.push(cur);
  return out;
}

async function hosted() {
  b = await bootPointing();
  const [A, B, W] = [await connect(b.server.port, 'Ana', newMemberId()), await connect(b.server.port, 'Ben', newMemberId()), await connect(b.server.port, 'Walt', newMemberId())];
  clients.push(A, B, W);
  await tickRoom(b.server.port, A);
  W.at(LOBBY.x, LOBBY.y);
  await enterRoom(A);
  await enterRoom(B, ROOM2);
  op(A, { op: 'new' });
  await advance(b, TIMINGS.JOIN_DWELL_MS);
  await until(() => board(B)?.me === 'p2', 'Ben listed');
  return [A, B, W];
}

describe('POST /api/pointing/import', () => {
  it('adds the host’s rows, clamped again on the server, stored as text', async () => {
    const [A, B] = await hosted();
    const r = await importPart(A, [row(1, { title: 'x'.repeat(600) }), row(2, { title: '<script>alert(1)</script>' }), { key: '', title: '' }, 'junk']);
    expect(r).toEqual({ status: 200, body: { added: 2, skipped: 2, truncated: 0 } });
    await until(() => view(B)?.tasks.length === 2, 'the rows on Ben’s board');
    const titles = view(B)!.tasks.map((t) => t.title);
    expect(titles[0]).toHaveLength(LIMITS.title);
    expect(titles[1]).toBe('<script>alert(1)</script>');
  });

  it('imports 500 rows with 5 000-character descriptions completely, sent in parts as the board will', async () => {
    const [A, B] = await hosted();
    const rows = Array.from({ length: 500 }, (_, i) => clampImportRow(row(i, { description: 'd'.repeat(5000) }))!);
    const split = parts(rows);
    expect(split.length).toBeGreaterThanOrEqual(5);
    let added = 0;
    for (const p of split) {
      const r = await importPart(A, p);
      expect(r.status).toBe(200);
      added += r.body.added;
    }
    expect(added).toBe(500);
    await until(() => view(B)?.tasks.length === 500, 'all 500 on the board');
    op(B, { op: 'detail', task: view(B)!.tasks[0].id });
    await until(() => B.all('pointingDetail').length === 1, 'a detail');
    expect(B.all('pointingDetail')[0].description).toHaveLength(5000);
    // The 501st answers truncated.
    expect(await importPart(A, [row(501)])).toEqual({ status: 200, body: { added: 0, skipped: 0, truncated: 1 } });
  });

  it('refuses callers who may not import, and parts that break the limits', async () => {
    const [A, B, W] = await hosted();
    expect(await importPart(null, [row(1)])).toMatchObject({ status: 401 });
    expect(await importPart(B, [row(1)])).toEqual({ status: 403, body: { error: 'not-host' } });
    expect(await importPart(W, [row(1)])).toEqual({ status: 403, body: { error: 'not-in-room' } });
    expect(await importPart(A, 'nope')).toEqual({ status: 400, body: { error: 'bad-rows' } });
    expect(await importPart(A, Array.from({ length: 101 }, (_, i) => row(i)))).toEqual({ status: 400, body: { error: 'too-many-rows' } });
    const big = JSON.stringify({ rows: [row(1, { description: 'x'.repeat(1_100_000) })] });
    expect(await importPart(A, undefined, big)).toEqual({ status: 413, body: { error: 'too-large' } });
  });

  it('answers 409 when the room has no session', async () => {
    b = await bootPointing();
    const A = await connect(b.server.port, 'Ana', newMemberId());
    clients.push(A);
    await tickRoom(b.server.port, A);
    await enterRoom(A);
    expect(await importPart(A, [row(1)])).toEqual({ status: 409, body: { error: 'no-session' } });
  });

  it('takes at most 40 parts a minute from one member', async () => {
    const [A] = await hosted();
    for (let i = 0; i < 40; i++) expect((await importPart(A, [])).status).toBe(200);
    expect(await importPart(A, [])).toEqual({ status: 429, body: { error: 'slow-down' } });
  });
});
