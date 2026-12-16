// The page asks for every address through `at()` and keeps every name through `storageName()` (src/base.ts). This reads the page's
// own code and fails on a new bare address or a new direct use of the browser's storage, which would work at the root of a site and
// break behind a portal.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '../../src');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });
}

/** The file's lines with comments taken out (a `//` inside a string such as `https://` stays). */
function code(path: string): string[] {
  const text = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  return text.split('\n').map((l) => l.replace(/(^|\s)\/\/.*$/, '$1'));
}

const all = files(SRC).map((p) => ({ name: relative(SRC, p), lines: code(p) }));

/** Places that talk to the office: a bare one of these given to fetch, a socket or a picture breaks behind a portal. */
const OFFICE_PATH = /(?:['"`]|\})\/(?:api|sprites|objects|ws)\b/;

describe('every address goes through at()', () => {
  it('finds the page files (the scan is not empty)', () => {
    expect(all.length).toBeGreaterThan(50);
    expect(all.some((f) => f.name === 'net.ts')).toBe(true);
  });

  it('gives fetch only at(...)', () => {
    const bad: string[] = [];
    for (const f of all) {
      f.lines.forEach((l, i) => {
        for (const m of l.matchAll(/\bfetch\(\s*(.{0,6})/g)) if (!m[1].startsWith('at(')) bad.push(`${f.name}:${i + 1}: ${l.trim()}`);
      });
    }
    expect(bad).toEqual([]);
  });

  it('opens a WebSocket only on an address built with at()', () => {
    const bad: string[] = [];
    for (const f of all) {
      f.lines.forEach((l, i) => {
        if (/new WebSocket\(/.test(l) && !/new WebSocket\(\s*\w+\s*\)/.test(l)) bad.push(`${f.name}:${i + 1}: ${l.trim()}`);
      });
    }
    expect(bad).toEqual([]);
    const net = all.find((f) => f.name === 'net.ts')!;
    expect(net.lines.join('\n')).toMatch(/\$\{at\('\/ws'\)\}/);
  });

  it('sets a picture address only through at()', () => {
    const allowedOutside = new Set(['jam/player.ts']); // the video service's own script, a full address
    const bad: string[] = [];
    for (const f of all) {
      if (allowedOutside.has(f.name)) continue;
      f.lines.forEach((l, i) => {
        const m = /\b(?:img|image|el|s)\.src\s*=\s*(.*)$/.exec(l);
        if (m && !m[1].startsWith('at(')) bad.push(`${f.name}:${i + 1}: ${l.trim()}`);
      });
    }
    expect(bad).toEqual([]);
  });

  it('writes /api, /sprites, /objects and /ws only inside api(...) or at(...)', () => {
    const bad: string[] = [];
    for (const f of all) {
      f.lines.forEach((l, i) => {
        const m = OFFICE_PATH.exec(l);
        if (!m) return;
        const before = l.slice(0, m.index);
        if (!/\b(?:api(?:<[^(]*>)?|at)\([^)]*$/.test(before)) bad.push(`${f.name}:${i + 1}: ${l.trim()}`);
      });
    }
    expect(bad).toEqual([]);
  });
});

describe('the sign-in question', () => {
  it('is asked only from sign-in-client.ts', () => {
    const where = all.filter((f) => f.lines.some((l) => l.includes('/api/me'))).map((f) => f.name);
    expect(where).toEqual(['sign-in-client.ts']);
  });

  it('is used only by the two ways to sign in, and each opens a session only when the page says so', () => {
    const users = all.filter((f) => f.lines.some((l) => /from '\.{1,2}\/(?:.*\/)?sign-in-client'/.test(l))).map((f) => f.name);
    expect(users.sort()).toEqual(['oidc-client.ts', 'portal-client.ts']);
    const text = (name: string) => all.find((f) => f.name === name)!.lines.join('\n');
    expect(text('portal-client.ts')).toMatch(/behindPortal: boolean = portal\)[^{]*\{\s*return behindPortal \? new PortalSession\(deps\) : null;/);
    expect(text('oidc-client.ts')).toMatch(/atProvider: boolean = oidc\)[^{]*\{\s*return atProvider \? new OidcSession\(deps\) : null;/);
    for (const f of all) for (const l of f.lines) expect(/new (?:Portal|Oidc|SignIn)Session\b/.test(l) && !/\? new \w+\(deps\) : null;/.test(l), `${f.name}: ${l.trim()}`).toBe(false);
  });
});

describe('every stored name goes through storageName()', () => {
  const ALLOWED = new Set(['storage.ts', 'admin-key.ts', 'jam/mixer.ts']);

  it('uses localStorage and sessionStorage only in the files that put the prefix on the name', () => {
    const bad: string[] = [];
    for (const f of all) {
      if (ALLOWED.has(f.name)) continue;
      f.lines.forEach((l, i) => {
        if (/\b(?:localStorage|sessionStorage)\b/.test(l)) bad.push(`${f.name}:${i + 1}: ${l.trim()}`);
      });
    }
    expect(bad).toEqual([]);
  });

  it('gives every read, write and removal in those files a storageName(...)', () => {
    const bad: string[] = [];
    for (const f of all) {
      if (!ALLOWED.has(f.name)) continue;
      expect(f.lines.join('\n')).toContain('storageName(');
      f.lines.forEach((l, i) => {
        if (/\b(?:localStorage|sessionStorage|raw)\.(?:get|set|remove)Item\(/.test(l) && !/\.(?:get|set|remove)Item\(storageName\(/.test(l)) bad.push(`${f.name}:${i + 1}: ${l.trim()}`);
      });
    }
    expect(bad).toEqual([]);
  });
});
