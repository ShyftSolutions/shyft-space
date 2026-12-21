import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

/** Every http(s) address in a text, except the w3.org namespace of inline SVG. */
function outsideUrls(text: string): string[] {
  return (text.match(/https?:\/\/[^\s"')<>]+/g) ?? []).filter((u) => !u.startsWith('http://www.w3.org/'));
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...sourceFiles(rel));
    else if (/\.(ts|css|html)$/.test(e.name)) out.push(rel);
  }
  return out;
}

describe('the page asks nothing of the outside (FR16)', () => {
  it('index.html, reservations.html and src/style.css contain no outside address', () => {
    expect(outsideUrls(read('index.html'))).toEqual([]);
    expect(outsideUrls(read('reservations.html'))).toEqual([]);
    expect(outsideUrls(read('src/style.css'))).toEqual([]);
  });

  it('knows an outside address when it sees one, and lets an SVG namespace through', () => {
    expect(outsideUrls('<link href="https://fonts.googleapis.com/css2">')).toHaveLength(1);
    expect(outsideUrls('<svg xmlns="http://www.w3.org/2000/svg">')).toEqual([]);
  });

  it('no longer names Nunito anywhere', () => {
    for (const f of [...sourceFiles('src'), 'index.html', 'reservations.html']) expect(read(f), f).not.toMatch(/nunito/i);
  });
});

describe('Inter ships inside the app', () => {
  it('has both subsets and the licence under src/fonts', () => {
    for (const f of ['inter-latin-wght-normal.woff2', 'inter-latin-ext-wght-normal.woff2', 'OFL.txt']) {
      expect(fs.existsSync(path.join(root, 'src/fonts', f)), f).toBe(true);
    }
  });

  it('declares both subsets with @font-face from local files', () => {
    const css = read('src/style.css');
    const faces = css.match(/@font-face\s*{[^}]*}/g) ?? [];
    expect(faces).toHaveLength(2);
    for (const f of faces) {
      expect(f).toMatch(/font-family:\s*'Inter'/);
      expect(f).toMatch(/font-weight:\s*100 900/);
      expect(f).toMatch(/font-display:\s*swap/);
      expect(f).toMatch(/url\('\.\/fonts\/inter-latin(-ext)?-wght-normal\.woff2'\)/);
      expect(f).toMatch(/unicode-range:/);
    }
    expect(css.indexOf('@font-face')).toBeLessThan(css.indexOf(':root'));
  });

  it('is the font of the page and of the canvas text', () => {
    expect(read('src/style.css')).toMatch(/--font:\s*'Inter'/);
    expect(read('src/render2d.ts')).toMatch(/UI_FONT = '"Inter"/);
    expect(read('src/builder/builder.ts')).toMatch(/"Inter"/);
    expect(read('src/main.ts')).toMatch(/document\.fonts\.load\('500 14px Inter'\)/);
  });
});
