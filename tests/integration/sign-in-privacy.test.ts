// Principle III with sign-in on: no cookie, no socket; who you are comes from the cookie, never from a message; no
// email or other claim reaches another person or the log.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { DEFAULT_USERS } from '../../tools/fake-oidc';
import { newSession, sealSession } from '../../server/sign-in';
import type { ServerMsg } from '../../shared/protocol';
import type { TestClient } from './helpers';
import {
  ALEX,
  connectSignedIn,
  SAM,
  SESSION_SECRET,
  signInAs,
  startSignedInOffice,
  upgradeStatus,
  type SignedInOffice,
  dataDirWithObject,
} from './sign-in-helpers';
import { setCustomObjects } from '../../shared/catalog';
import { compileDefault, setWorld } from '../../shared/map';

let office: SignedInOffice | undefined;
let clients: TestClient[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  clients.forEach((c) => c.close());
  clients = [];
  await office?.close();
  office = undefined;
});

const HOUR = 60 * 60 * 1000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const look = { shirt: '#e04f5f', hair: '#2b1d14', skin: '#f1c27d' };

async function join(cookie: string, name: string, extra: Record<string, unknown> = {}) {
  const c = await connectSignedIn(office!.port, cookie, name, extra);
  clients.push(c);
  return c;
}

/** A raw socket that joins and reports how it closed. */
async function rawJoin(port: number, cookie: string) {
  const ws = new WebSocket(`ws://localhost:${port}/ws`, { headers: { cookie } });
  const messages: ServerMsg[] = [];
  ws.on('message', (raw) => messages.push(JSON.parse(String(raw))));
  const closed = new Promise<{ code: number; reason: string }>((resolve) => ws.on('close', (code, reason) => resolve({ code, reason: String(reason) })));
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  ws.send(JSON.stringify({ t: 'join', name: 'x', look }));
  for (let i = 0; i < 100 && !messages.some((m) => m.t === 'welcome'); i++) await wait(10);
  return { ws, messages, closed };
}

const signOut = (port: number, cookie: string) =>
  fetch(`http://localhost:${port}/auth/sign-out`, { method: 'POST', headers: { cookie, origin: `http://localhost:${port}` }, redirect: 'manual' });

describe('no sign-in, no socket', () => {
  it('refuses an upgrade with no cookie, a tampered one, one sealed with another secret, an expired one and a signed-out one', async () => {
    let clock = Date.now();
    office = await startSignedInOffice({ now: () => clock });
    const sam = await join(await signInAs(office.port, 'sam'), 'Sam');
    const cookie = await signInAs(office.port, 'alex');
    const [name, value] = cookie.split('=');
    const [payload, mac] = value.split('.');

    const forged = (secret: string, at = clock) => `${name}=${sealSession(newSession(ALEX, 'Alex', at), secret)}`;
    const tampered = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), sub: SAM })).toString('base64url');

    expect(await upgradeStatus(office.port)).toBe(401);
    expect(await upgradeStatus(office.port, { cookie: `${name}=${tampered}.${mac}` })).toBe(401);
    expect(await upgradeStatus(office.port, { cookie: forged('another-secret-0123456789abcdefghij') })).toBe(401);
    expect(await upgradeStatus(office.port, { cookie: forged(SESSION_SECRET, clock - 13 * HOUR) })).toBe(401);
    expect(await upgradeStatus(office.port, { cookie: forged(SESSION_SECRET) })).toBe(101); // the control: genuine opens

    expect((await signOut(office.port, cookie)).status).toBe(303);
    expect(await upgradeStatus(office.port, { cookie })).toBe(401);

    // Moving past the 12 hours refuses the remaining good cookie too.
    clock += 12 * HOUR + 1;
    expect(await upgradeStatus(office.port, { cookie: forged(SESSION_SECRET, clock - 12 * HOUR - 1) })).toBe(401);

    // Nobody refused ever joined: Sam saw only the control socket, which never sent a join.
    await wait(100);
    expect(sam.all('join')).toHaveLength(0);
  });

  it('checks the Origin first: a valid cookie from a foreign page is 403', async () => {
    office = await startSignedInOffice();
    const cookie = await signInAs(office.port, 'alex');
    expect(await upgradeStatus(office.port, { cookie, origin: 'http://evil.example' })).toBe(403);
    expect(await upgradeStatus(office.port, { origin: 'http://evil.example' })).toBe(403);
  });
});

describe('who you are comes from the cookie', () => {
  it('ignores the member id and takes the account name for an empty name', async () => {
    office = await startSignedInOffice();
    const sam = await join(await signInAs(office.port, 'sam'), 'Sam');
    const alexCookie = await signInAs(office.port, 'alex');

    const posing = await join(alexCookie, 'Alex', { memberId: SAM });
    const seen = await sam.next('join', (m) => m.player.id === posing.id);
    expect(seen.player.memberId).toBe(ALEX);
    expect(seen.player.name).toBe('Alex');
    // Alex's own view of Sam carries Sam's account id, as Sam joined.
    expect(posing.all('welcome')[0].players.find((p) => p.id === sam.id)!.memberId).toBe(SAM);

    const bare = await join(alexCookie, '', {});
    const seenBare = await sam.next('join', (m) => m.player.id === bare.id);
    expect(seenBare.player.memberId).toBe(ALEX);
    expect(seenBare.player.memberId.startsWith('eph-')).toBe(false);
    expect(seenBare.player.name).toBe('Alex Rivera');
  });

  it('cleans a typed name like every other name, and takes the account name when nothing is left of it', async () => {
    office = await startSignedInOffice();
    const sam = await join(await signInAs(office.port, 'sam'), 'Sam');
    const alexCookie = await signInAs(office.port, 'alex');
    const emoji = '\u{1F600}'; // 2 UTF-16 units
    const cases: [typed: string, shown: string][] = [
      ['Lex‮nimda', 'Lexnimda'], // a direction character would turn round what follows the name
      ['Le\nx\u0007', 'Lex'],
      ['‮⁦\u0007\n', 'Alex Rivera'],
      ['a'.repeat(23) + emoji, 'a'.repeat(23)], // never half an emoji
      ['a'.repeat(22) + emoji, 'a'.repeat(22) + emoji],
      ['Lex', 'Lex'],
    ];
    for (const [typed, shown] of cases) {
      const alex = await join(alexCookie, typed);
      const seen = await sam.next('join', (m) => m.player.id === alex.id);
      expect(seen.player.name, JSON.stringify(typed)).toBe(shown);
      alex.close();
    }
  });

  it('answers /api/character for the signed-in account only, whatever X-Shyft-Member says, and 401 without a cookie', async () => {
    office = await startSignedInOffice();
    const alexLook = { shirt: '#112233', hair: '#111111', skin: '#8d5524' };
    const samLook = { shirt: '#445566', hair: '#222222', skin: '#f1c27d' };
    const alexCookie = await signInAs(office.port, 'alex');
    const samCookie = await signInAs(office.port, 'sam');
    await join(alexCookie, 'Alex', { look: alexLook, avatar: { kind: 'built-in', look: alexLook } });
    await join(samCookie, 'Sam', { look: samLook, avatar: { kind: 'built-in', look: samLook } });
    const url = `http://localhost:${office.port}/api/character`;
    const asAlex = await fetch(url, { headers: { cookie: alexCookie, 'X-Shyft-Member': SAM } });
    expect(asAlex.status).toBe(200);
    expect(await asAlex.json()).toEqual({ avatar: { kind: 'built-in', look: alexLook } });
    const none = await fetch(url, { headers: { 'X-Shyft-Member': SAM } });
    expect(none.status).toBe(401);
    expect(await none.json()).toEqual({ error: 'signed-out' });
  });
});

describe('what needs a sign-in', () => {
  it('gates /api, /sprites and /objects, and serves the page, its assets and the probes', async () => {
    const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shyft-dist-'));
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><title>office</title>');
    fs.mkdirSync(path.join(distDir, 'assets'));
    fs.writeFileSync(path.join(distDir, 'assets', 'app.js'), 'console.log(1)');
    office = await startSignedInOffice({ server: { distDir } });
    const status = async (p: string) => (await fetch(`http://localhost:${office!.port}${p}`, { redirect: 'manual' })).status;
    for (const p of ['/api/layout', '/api/character', '/sprites/x.png', '/sprites/index.json', '/objects/x.png', '/%61pi/layout']) {
      expect(await status(p), p).toBe(401);
    }
    const me = await fetch(`http://localhost:${office.port}/api/me`);
    expect(me.status).toBe(401);
    expect((await me.json()).signedIn).toBe(false);
    for (const p of ['/health', '/ready', '/', '/assets/app.js']) expect(await status(p), p).not.toBe(401);
    expect(await status('/assets/app.js')).toBe(200);
  });

  it('lets only the signed-in browser keep a custom object picture, never a shared cache', async () => {
    office = await startSignedInOffice({ server: { dataDir: dataDirWithObject() } });
    try {
      const cookie = await signInAs(office.port, 'alex');
      await join(cookie, 'Alex');
      const res = await fetch(`http://localhost:${office.port}/objects/crate.png`, { headers: { cookie } });
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    } finally {
      setCustomObjects([]);
      setWorld(compileDefault());
    }
  });

  it('keeps an open socket past the 12 hours, and its pictures, until it closes', async () => {
    let clock = Date.now();
    office = await startSignedInOffice({ now: () => clock });
    const cookie = await signInAs(office.port, 'alex');
    const alex = await join(cookie, 'Alex');
    const sam = await join(await signInAs(office.port, 'sam'), 'Sam');
    clock += 12 * HOUR + 60_000;

    // Alex's socket still gets messages: a newcomer signing in now is seen.
    const bo = await join(await signInAs(office.port, 'noname'), 'Bo');
    await alex.next('join', (m) => m.player.id === bo.id);
    const sprite = await fetch(`http://localhost:${office.port}/sprites/nope.png`, { headers: { cookie } });
    expect(sprite.status).toBe(404); // not 401: the same sign-in still has an open socket
    expect(await upgradeStatus(office.port, { cookie })).toBe(401); // but no new socket

    alex.close();
    clients = clients.filter((c) => c !== alex);
    await sam.next('leave', (m) => m.id === alex.id);
    await wait(50);
    expect((await fetch(`http://localhost:${office.port}/sprites/nope.png`, { headers: { cookie } })).status).toBe(401);
  });
});

describe('signing out', () => {
  it('closes that sign-in\'s sockets with 4401, both tabs, and leaves others connected', async () => {
    office = await startSignedInOffice();
    const cookie = await signInAs(office.port, 'alex');
    const tab1 = await rawJoin(office.port, cookie);
    const tab2 = await rawJoin(office.port, cookie);
    const otherSignIn = await rawJoin(office.port, await signInAs(office.port, 'alex'));
    const sam = await join(await signInAs(office.port, 'sam'), 'Sam');

    expect((await signOut(office.port, cookie)).status).toBe(303);
    expect(await tab1.closed).toEqual({ code: 4401, reason: 'signed out' });
    expect(await tab2.closed).toEqual({ code: 4401, reason: 'signed out' });
    await wait(100);
    expect(otherSignIn.ws.readyState).toBe(WebSocket.OPEN);
    sam.send({ t: 'chat', text: 'hello' });
    expect(await sam.quiet('leave', 100)).toHaveLength(0);
    otherSignIn.ws.close();
  });
});

describe('no claim leaks', () => {
  it('logs no email, account name or cookie, and sends no email to anyone, with LOG_NAMES off', async () => {
    const lines: string[] = [];
    for (const kind of ['log', 'warn', 'error', 'info'] as const) {
      vi.spyOn(console, kind).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(' '));
      });
    }
    office = await startSignedInOffice({ server: { logNames: false } });
    const samCookie = await signInAs(office.port, 'sam');
    const sam = await join(samCookie, 'Sam');
    const cookie = await signInAs(office.port, 'alex');
    const alex = await join(cookie, '');
    await sam.next('join', (m) => m.player.id === alex.id);
    alex.send({ t: 'chat', text: 'hi' });
    await wait(100);
    expect((await signOut(office.port, cookie)).status).toBe(303);
    await sam.next('leave', (m) => m.id === alex.id);

    const alexUser = DEFAULT_USERS.alex;
    const secrets = [alexUser.email!, alexUser.name!, DEFAULT_USERS.sam.email!, DEFAULT_USERS.sam.name!, cookie.split('=')[1], samCookie.split('=')[1]];
    expect(lines.length).toBeGreaterThan(0); // join and leave lines were written
    for (const line of lines) for (const s of secrets) expect(line).not.toContain(s);

    const toSam = JSON.stringify(sam.log());
    expect(toSam).not.toContain(alexUser.email!);
    expect(toSam).not.toContain('preferred_username');
    expect(toSam).not.toContain('"email"');
  });
});
