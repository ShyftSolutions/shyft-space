// Every page the build turns out is named in vite.config.ts, exists at the repo root, and is copied into the image's
// build stage; a page missing from either would build here and be absent from the image.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '../..');
const viteConfig = readFileSync(join(ROOT, 'vite.config.ts'), 'utf8');
const dockerfile = readFileSync(join(ROOT, 'Dockerfile'), 'utf8');

/** The html files the build takes as inputs: every '*.html' written inside `rollupOptions.input`. */
function htmlInputs(): string[] {
  const block = /input\s*:\s*\{([^}]*)\}/.exec(viteConfig)?.[1] ?? '';
  return [...block.matchAll(/['"]([^'"]+\.html)['"]/g)].map((m) => m[1]);
}

/** The COPY lines of the `build` stage (from `AS build` to the next FROM), as the files they copy. */
function buildStageCopies(): string[] {
  const stage = /^FROM\s+\S+\s+AS\s+build\b[^\n]*\n([\s\S]*?)(?=^FROM\s)/m.exec(dockerfile)?.[1] ?? '';
  return stage
    .split('\n')
    .filter((l) => /^COPY\s/.test(l))
    .flatMap((l) => l.replace(/^COPY\s+/, '').split(/\s+/).slice(0, -1));
}

describe('build inputs', () => {
  const inputs = htmlInputs();

  it('builds the office page and the reservations page', () => {
    expect(inputs.sort()).toEqual(['index.html', 'reservations.html']);
  });

  it.each(inputs)('%s exists at the repo root', (file) => {
    expect(existsSync(join(ROOT, file))).toBe(true);
  });

  it.each(inputs)('%s is copied in the Dockerfile build stage', (file) => {
    expect(buildStageCopies()).toContain(file);
  });
});
