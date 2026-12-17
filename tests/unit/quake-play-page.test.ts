import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildPlayPage } from '../../server/quake';

const HTML = '<!doctype html><html><body><canvas id="canvas"></canvas><script src="play.js"></script></body></html>';

describe('buildPlayPage', () => {
  it('puts the script inline and hashes exactly that text', () => {
    const js = "(() => { const a = '$&'; console.log(a); })();\n";
    const { page, hash } = buildPlayPage(HTML, js);
    expect(page.toString()).toBe(`<!doctype html><html><body><canvas id="canvas"></canvas><script>${js}</script></body></html>`); // `$&` is not a pattern
    expect(hash).toBe(crypto.createHash('sha256').update(js, 'utf8').digest('base64'));
  });

  it('hashes the bytes the browser reads, also with characters beyond ASCII', () => {
    const js = "const s = 'ÿ ☃';";
    expect(buildPlayPage(HTML, js).hash).toBe(crypto.createHash('sha256').update(Buffer.from(js, 'utf8')).digest('base64'));
  });

  it('turns Windows and old Mac line breaks into plain ones, and the hash is that of the plain text', () => {
    const plain = 'const a = 1;\nconst b = 2;\n';
    for (const js of ['const a = 1;\r\nconst b = 2;\r\n', 'const a = 1;\rconst b = 2;\r']) {
      const built = buildPlayPage(HTML, js);
      expect(built.page.toString()).toContain(`<script>${plain}</script>`);
      expect(built.hash).toBe(buildPlayPage(HTML, plain).hash);
      expect(built.hash).toBe(crypto.createHash('sha256').update(plain, 'utf8').digest('base64'));
    }
  });

  it('refuses a NUL character', () => {
    expect(() => buildPlayPage(HTML, 'a\0b')).toThrow(/NUL/);
  });

  it.each(['</script>', '</SCRIPT >', 'x</ScRiPt', '<!--'])('refuses a script that holds %j', (bad) => {
    expect(() => buildPlayPage(HTML, `var a = "${bad}";`)).toThrow(/early/);
  });

  it('refuses a page without exactly one place for the script', () => {
    expect(() => buildPlayPage('<p>no script</p>', 'x')).toThrow(/exactly one place/);
    expect(() => buildPlayPage(HTML + HTML, 'x')).toThrow(/exactly one place/);
  });
});
