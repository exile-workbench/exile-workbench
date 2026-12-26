// @layer module. S6 R14 (amended 13.12.2026): the overlay's PoE2 renderer data gets our rows under EE2's, the same merge as the daemon's.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readEe2Tables } from '@exile-workbench/game-data/build-supplement';
import { afterEach, describe, expect, it } from 'vitest';
import { supplementData } from './build-overlay.mjs';
import { makeFakeVendor, tempFolders } from './fake-vendor.ts';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const DATA = 'public/data/en';

describe('the overlay data supplement', () => {
  const folders = tempFolders('ew-overlay-supplement-');
  afterEach(folders.removeAll);

  it("puts the committed supplement behind the tree's own rows and leaves those as they are", () => {
    const renderer = folders.make();
    const belt = '{"name": "Byrnabas", "refName": "Byrnabas", "namespace": "ITEM"}\n';
    const stat =
      '{"ref": "Any", "matchers": [{"string": "Any"}], "trade": {"ids": {"explicit": ["explicit.stat_1"]}}}\n';
    makeFakeVendor(renderer, { [`${DATA}/items.ndjson`]: belt, [`${DATA}/stats.ndjson`]: stat });

    const read = supplementData({ root: REPO, renderer });

    const { items, stats } = readEe2Tables(join(renderer, 'public', 'data', 'en'));
    expect(items.startsWith(belt)).toBe(true);
    expect(items).toContain('"refName": "Byrnabas", "namespace": "UNIQUE"');
    expect(stats.startsWith(stat)).toBe(true);
    expect(stats).toContain('explicit.stat_1095321948');
    // S16 R47: what goes into the build's record, so a changed supplement makes the overlay stale.
    expect(read).toEqual([
      'packages/game-data/data/poe2/ee2-supplement-items.ndjson',
      'packages/game-data/data/poe2/ee2-supplement-stats.ndjson',
    ]);
  });
});
