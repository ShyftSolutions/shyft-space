// Prints a hash of the first-person canvas at the spawn point of a running office, to check a renderer change left
// the picture unchanged: `node tools/e2e/fp-hash.mjs [http://localhost:3101/]`
// Output: `view3d <sha1>` (the picture canvas) plus `overlay <sha1>` (#game), or `game <sha1>` on builds with one canvas.
import crypto from 'node:crypto';
import { launch, sleep } from './cdp.mjs';

const url = process.argv[2] ?? 'http://localhost:3101/';
const b = await launch({ port: 9360 });
try {
  const page = await b.page(url);
  await page.join('Hash');
  await page.key('KeyV', 'v');
  await sleep(900);
  // The picture lives in #view3d (the raycaster canvas) when it exists; older builds drew it into #game, which now
  // holds only the overlay. Print which canvas was hashed, and the overlay too when the two are separate.
  const sha = (data) => crypto.createHash('sha1').update(data).digest('hex');
  const png = (id) => `(() => { const c = document.getElementById('${id}'); return c ? c.toDataURL('image/png') : null; })()`;
  const view = await page.eval(png('view3d'));
  if (view) {
    console.log(`view3d ${sha(view)}`);
    const overlay = await page.eval(png('game'));
    if (overlay) console.log(`overlay ${sha(overlay)}`);
  } else {
    console.log(`game ${sha(await page.eval(png('game')))}`);
  }
} finally {
  b.close();
}
