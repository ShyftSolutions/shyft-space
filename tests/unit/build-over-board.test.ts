import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const main = fs.readFileSync(path.resolve(__dirname, '../..', 'src/main.ts'), 'utf8');
const start = main.indexOf('function toggleBuild() {');
const body = main.slice(start, main.indexOf('\n}\n', start));

describe('toggleBuild with the Pointing board open (src/main.ts)', () => {
  it('refuses to turn build mode on, with a note, and leaves the board open', () => {
    expect(start).toBeGreaterThan(-1);
    expect(body).toMatch(
      /if \(!builder\.active && pointingBoard\.isOpen\) \{\s*notice\('Close the Pointing board first', \{ key: 'hud-hold', ttlMs: 3000 \}\);\s*return;\s*\}/,
    );
    expect(body).not.toMatch(/pointingBoard\.(close|escape)/);
  });
  it('checks before anything changes: keys, walk, view, build mode', () => {
    const check = body.indexOf('pointingBoard.isOpen');
    expect(check).toBeGreaterThan(-1);
    for (const later of ['keys.clear()', "stopWalk('build')", "setMode('2d')", 'builder.toggle()']) {
      expect(body.indexOf(later)).toBeGreaterThan(check);
    }
  });
  it('never refuses leaving build mode (the check is only for turning it on)', () => {
    expect(body).toMatch(/!builder\.active && pointingBoard\.isOpen/);
  });
});
