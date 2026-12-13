import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : f.endsWith('.ts') ? [join(dir, f)] : []));

// Words for people, not for developers: no file paths, environment variables or code fields in what the page shows.
const DEVELOPER_WORDS = ['ITEM_AI_KEY', 'shared/map.ts', 'FORMAT.md', 'restricted: true'];

describe('what the page says', () => {
  it('never names a file, an environment variable or a code field', () => {
    const found: string[] = [];
    for (const f of files('src')) {
      readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return; // comments are for developers
        for (const w of DEVELOPER_WORDS) if (line.includes(w)) found.push(`${f}:${i + 1} ${w}`);
      });
    }
    expect(found).toEqual([]);
  });
});
