// Plant guard (node part): the built-in plant's 3D model boxes must stay exactly as they are. The plant pictures and the
// leaf/pot materials are painted on real canvases and are guarded in the browser by `tools/e2e/art-hash.mjs` against
// `tools/e2e/art-guard.json`; this file holds the parts node can check.
import { describe, expect, it } from 'vitest';
import { builtInCatalog } from '../../shared/catalog';
import { PLANT_SIZE } from '../../src/pet-display';

/** FNV-1a over a string. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16);
}

describe('plant guard', () => {
  it('keeps the catalog plant model boxes unchanged', () => {
    const plant = builtInCatalog().get('plant');
    expect(plant).toBeDefined();
    expect(hash(JSON.stringify(plant!.model))).toBe('9852a865');
  });
  it('keeps the size of a plant picture in first person', () => {
    expect(PLANT_SIZE).toBe(0.5);
  });
});
