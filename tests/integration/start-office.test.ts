import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RunningServer } from '../../server/app';
import type { StartOffice } from '../../server/layout-store';
import { compileDefault, setWorld } from '../../shared/map';
import { api, connectClient, newMemberId, startTestServer } from './helpers';

// START_OFFICE: which office a data folder without one starts with.

let dataDir: string;
let server: RunningServer | undefined;
beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-start-office-'));
});
afterEach(async () => {
  await server?.close();
  server = undefined;
  fs.rmSync(dataDir, { recursive: true, force: true });
  setWorld(compileDefault());
});

/** Starts on the data folder, joins, reads the office over the API and stops again. */
async function officeOf(startOffice?: StartOffice) {
  server = await startTestServer({ dataDir, startOffice });
  const c = await connectClient(server.port, 'Mia', { memberId: newMemberId() });
  const { layout } = (await api(server.port, c, 'GET', '/api/layout')).body;
  const { startedWith } = server;
  c.close();
  await server.close();
  server = undefined;
  return { w: layout.w, h: layout.h, rooms: layout.rooms.length, startedWith };
}

describe('the office a new server starts with', () => {
  it('is the big one when asked, and stays whatever a later start asks for', async () => {
    expect(await officeOf('big')).toEqual({ w: 72, h: 48, rooms: 17, startedWith: 'big' });
    expect(await officeOf('default')).toEqual({ w: 72, h: 48, rooms: 17, startedWith: undefined });
  });

  it('is the default one without the setting, and a later START_OFFICE=big leaves it alone', async () => {
    const { w, h } = compileDefault();
    expect(await officeOf()).toMatchObject({ w, h, startedWith: 'default' });
    expect(await officeOf('big')).toMatchObject({ w, h, startedWith: undefined });
  });
});
