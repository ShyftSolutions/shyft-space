// Writes the big ready-made office as the office file a server reads from its data folder:
//   npx tsx tools/big-office.ts <folder>/layout.json
// It refuses to replace a file, so it can never wipe an office somebody built.
import fs from 'node:fs';
import path from 'node:path';
import { bigOfficeLayout } from '../shared/big-office';
import { checkLayout } from '../shared/layout-check';

const out = process.argv[2];
if (!out) {
  console.error('Usage: npx tsx tools/big-office.ts <folder>/layout.json');
  process.exit(1);
}
const layout = bigOfficeLayout();
const problems = checkLayout(layout);
if (problems.length) {
  for (const p of problems) console.error(`${p.code}: ${p.message}`);
  process.exit(1);
}
const current = { rev: 1, layout, by: { memberId: 'system', name: 'Shyft' }, at: Date.now() };
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
try {
  fs.writeFileSync(out, JSON.stringify({ format: 1, rev: 1, current, history: [] }), { flag: 'wx' });
} catch (err) {
  console.error((err as NodeJS.ErrnoException).code === 'EEXIST' ? `${out} already exists; move it aside first.` : (err as Error).message);
  process.exit(1);
}
console.log(`${out}: ${layout.w}x${layout.h}, ${layout.rooms.length} rooms, ${layout.objects.length} objects`);
