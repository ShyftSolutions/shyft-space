// The page and the paths behind a portal (server/page.ts).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderPage, stripPrefix } from '../../server/page';

describe('the portal prefix on a path', () => {
  it.each([
    ['/apps/office/api/me', '/api/me'],
    ['/apps/office/api/layout?rev=3', '/api/layout?rev=3'],
    ['/apps/office/', '/'],
    ['/apps/office', '/'],
    ['/apps/office?x=1', '/?x=1'],
    ['/apps/office/ws', '/ws'],
    // Only whole segments, only once, and only at the start.
    ['/apps/office-dev/x', '/apps/office-dev/x'],
    ['/apps/office/apps/office/x', '/apps/office/x'],
    ['/x/apps/office/y', '/x/apps/office/y'],
    // Bare paths stay.
    ['/api/me', '/api/me'],
    ['/', '/'],
  ])('%s is %s', (from, to) => expect(stripPrefix(from, '/apps/office')).toBe(to));

  it('changes nothing without a prefix', () => {
    for (const url of ['/', '/apps/office/x', '/ws?a=1', '']) expect(stripPrefix(url, '')).toBe(url);
  });
});

describe('the page as served', () => {
  const built = (base: string) => `<!doctype html>
<html lang="en">
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="office" data-base="" data-sign-in="" />
    <link href="https://fonts.googleapis.com/css2?family=Nunito" rel="stylesheet" />
    <script type="module" crossorigin src="${base}assets/index-CXx.js"></script>
    <link rel="modulepreload" crossorigin href="${base}assets/part-1.js">
    <link rel="stylesheet" crossorigin href="${base}assets/index-DA.css">
  </head>
  <body><a title="./x">./</a></body>
</html>`;

  it('at the root of a site is byte for byte what a build for the root gives', () => {
    expect(renderPage(built('./'), '', '')).toBe(built('/'));
  });

  it('behind a portal names its files and its tag under the prefix', () => {
    expect(renderPage(built('./'), '/apps/office', 'portal')).toBe(
      built('/apps/office/').replace('data-base="" data-sign-in=""', 'data-base="/apps/office" data-sign-in="portal"'),
    );
  });

  it('with sign-in at a provider is the page for the root of a site, its tag saying so', () => {
    expect(renderPage(built('./'), '', 'oidc')).toBe(built('/').replace('data-sign-in=""', 'data-sign-in="oidc"'));
  });

  it('leaves a page with neither as it is', () => {
    expect(renderPage('<p>office</p>', '/apps/office', 'portal')).toBe('<p>office</p>');
  });

  it('index.html has the tag exactly once, empty', () => {
    const html = fs.readFileSync(path.resolve(import.meta.dirname, '../../index.html'), 'utf8');
    expect(html.match(/<meta name="office"[^>]*>/g)).toEqual(['<meta name="office" data-base="" data-sign-in="" />']);
  });

  it('reservations.html has it exactly once, empty, and serves with the prefix like the office page', () => {
    const html = fs.readFileSync(path.resolve(import.meta.dirname, '../../reservations.html'), 'utf8');
    expect(html.match(/<meta name="office"[^>]*>/g)).toEqual(['<meta name="office" data-base="" data-sign-in="" />']);
    // The build makes the script path `./assets/…`; the server fills in the address and the sign-in as for the office.
    const built = html.replace('./src/reservations/page.ts', './assets/reservations-Abc.js');
    expect(renderPage(built, '/apps/office', 'portal')).toContain('src="/apps/office/assets/reservations-Abc.js"');
    expect(renderPage(built, '/apps/office', 'portal')).toContain('data-base="/apps/office" data-sign-in="portal"');
  });
});
