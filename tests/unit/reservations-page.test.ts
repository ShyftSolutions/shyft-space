// The board's own page (reservations.html + src/reservations/page.ts): it must stay small (none of the office's world, art, calls or join
// card is loaded with it), never ask for a camera or microphone, send a board hello and not a join, and wire the connection the way the
// office does. Read from the sources: the page needs a document and these tests run in node.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { pageLine } from '../../src/reservations/panel';

const root = path.resolve(__dirname, '../..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

/** The relative imports of a source file (static, side-effect, dynamic, re-exports), as files under the repo. */
function importsOf(file: string): string[] {
  const text = strip(read(file));
  const out: string[] = [];
  for (const m of text.matchAll(/(?:from|import)\s*\(?\s*'(\.{1,2}\/[^']+)'/g)) {
    const target = path.normalize(path.join(path.dirname(file), m[1]));
    if (/\.(css|woff2?)$/.test(target)) continue;
    for (const cand of [`${target}.ts`, path.join(target, 'index.ts'), target]) {
      if (fs.existsSync(path.join(root, cand)) && fs.statSync(path.join(root, cand)).isFile()) {
        out.push(cand);
        break;
      }
    }
  }
  return out;
}

/** Every source file the page loads, from its entry (the shared/ files too). */
function closure(entry: string): string[] {
  const seen = new Set<string>();
  const walk = (f: string) => {
    if (seen.has(f)) return;
    seen.add(f);
    for (const g of importsOf(f)) walk(g);
  };
  walk(entry);
  return [...seen].sort();
}

describe('what the board page loads', () => {
  const page = closure('src/reservations/page.ts');
  const names = page.map((f) => f.replace(/\.ts$/, ''));

  it('finds its own pieces (the check is looking at something)', () => {
    for (const f of ['src/reservations/page', 'src/reservations/panel', 'src/reservations/client', 'src/member', 'src/net', 'src/sign-in-client']) {
      expect(names, f).toContain(f);
    }
  });

  it('never loads the office page, the join card, the calls, the renderers or the character art', () => {
    const forbidden = [
      'src/main', 'src/join', 'src/media', 'src/render2d', 'src/render3d', 'src/mesh3d', 'src/raster', 'src/art', 'src/callPanel',
      'src/shareStage', 'src/voice', 'src/office-ui', 'src/status', 'src/session', 'src/studio', 'src/builder', 'src/arena', 'src/jam', 'src/wardrobe',
    ];
    const hit = names.filter((n) => forbidden.some((f) => n === f || n.startsWith(`${f}/`)));
    expect(hit).toEqual([]);
  });

  it('keeps the member file to what it needs (no art, renderer, media or main import)', () => {
    expect(closure('src/member.ts').filter((f) => /art|render|mesh3d|media|main|join/.test(path.basename(f)))).toEqual([]);
  });

  it('never asks for a camera, a microphone or a screen', () => {
    for (const f of page) expect(strip(read(f)), f).not.toMatch(/getUserMedia|getDisplayMedia|RTCPeerConnection/);
  });
});

describe('the page entry', () => {
  const src = strip(read('src/reservations/page.ts'));

  it('says board, never join, and sends the saved id and name only with sign-in off', () => {
    expect(src).toMatch(/\{ t: 'board', \.\.\.\(portal \|\| oidc \? \{\} : savedBoardHello\(\) \?\? \{\}\) \}/);
    expect(src).not.toMatch(/t: 'join'/);
    expect(src).not.toMatch(/getMemberId|loadProfile|newMemberUuid/); // the page never makes an id
  });

  it('takes the clock, the id it books as and the board from boardWelcome, and the deltas into the client', () => {
    expect(src).toMatch(/case 'boardWelcome':[\s\S]*clockOffset = msg\.now - Date\.now\(\)/);
    expect(src).toMatch(/memberId = msg\.memberId \?\? ''/);
    expect(src).toMatch(/client\.fromWelcome\(msg\.reservations\)/);
    for (const [t, call] of [['reservation', 'client.onBooking(msg.booking)'], ['reservationsGone', 'client.onGone(msg.ids)'], ['reserveResult', 'client.onResult(msg)']]) {
      expect(src, t).toContain(`case '${t}':`);
      expect(src, t).toContain(call);
    }
    expect(src).toContain('welcomed = true;'); // before fromWelcome, so the panel's off/connecting choice sees it
    expect(src.indexOf('welcomed = true;')).toBeLessThan(src.indexOf('client.fromWelcome'));
  });

  it('has the page mode panel and the three states, and no name field or book-for control', () => {
    expect(src).toMatch(/new ReservationPanel\(root, \{[^}]*page: true[^}]*welcomed: \(\) => welcomed/);
    expect(src).not.toMatch(/createElement|<input|textarea/);
  });

  it('wires the connection as the office does: lost -> onDisconnect and "Reconnecting…", offline, online, visible, attach after onStatus, notice', () => {
    expect(src).toMatch(/net\.onStatus = \(online\) => \{[\s\S]*client\.onDisconnect\(\)/);
    expect(src).toMatch(/reconnecting = welcomed/);
    expect(src).toMatch(/addEventListener\('offline', \(\) => net\.drop\(\)\)/);
    expect(src).toMatch(/addEventListener\('online', \(\) => net\.checkNow\(\)\)/);
    expect(src).toMatch(/visibilityState === 'hidden'/);
    expect(src).toMatch(/wasHiddenFor > STALE_AFTER_MS\) net\.drop\(\)/);
    expect(src).toContain('const STALE_AFTER_MS = 60_000;');
    expect(src.indexOf('net.onStatus =')).toBeLessThan(src.indexOf('session?.attach(net'));
    expect(src.indexOf('session?.attach(net')).toBeLessThan(src.indexOf('net.connect(hello)'));
    expect(src).toMatch(/notice: \(text: string, opts: \{ ttlMs: number \}\) => setNotice\(text, opts\.ttlMs\)/);
  });

  it('signs in with the board page as home, and the provider way leaves the back-to-your-call mark alone', () => {
    expect(src).toContain("const HOME = '/reservations';");
    expect(src).toMatch(/openPortalSession\(\{ \.\.\.deps, card: \(card, before\) => showSignedOut\(card, before, HOME\) \}\)/);
    expect(src).toMatch(/openOidcSession\(\{ \.\.\.deps, plain: true, card: \(card, before\) => showSignedOut\(card, before, HOME\) \}\)/);
    expect(src).toMatch(/home: HOME/);
  });
});

describe('the line under the board', () => {
  it('says Reconnecting… first, then the sign-in\'s notice, then the guest line, else nothing', () => {
    expect(pageLine({ reconnecting: true, notice: 'soon', guest: true })).toBe('Reconnecting…');
    expect(pageLine({ reconnecting: false, notice: 'Your sign-in ends in 5 minutes.', guest: true })).toBe('Your sign-in ends in 5 minutes.');
    expect(pageLine({ reconnecting: false, notice: null, guest: true })).toBe('Join the office once with your name to book');
    expect(pageLine({ reconnecting: false, notice: null, guest: false })).toBeNull();
  });
});

describe('reservations.html', () => {
  const html = read('reservations.html');
  const live = html.replace(/<!--[\s\S]*?-->/g, '');

  it('has the title, the one office tag, a status line, the board and the page script', () => {
    expect(live).toContain('<title>Reservations · Shyft Office</title>');
    expect(live.match(/<meta name="office"[^>]*>/g)).toHaveLength(1);
    expect(live).toMatch(/<body class="rv-page">/);
    expect(live).toMatch(/<p id="pageLine" role="status"[^>]*hidden/);
    expect(live).toMatch(/id="reservePanel"/);
    expect(live).not.toMatch(/id="reservePanel"[^>]*\bhidden\b/); // the board is the page: it is never hidden by the hud
    expect(live.match(/<script[^>]*>/g)).toEqual(['<script type="module" src="./src/reservations/page.ts">']);
  });

  it('names no outside address and no other script', () => {
    expect(live).not.toMatch(/https?:\/\//);
    expect(live).not.toContain('main.ts');
  });
});
