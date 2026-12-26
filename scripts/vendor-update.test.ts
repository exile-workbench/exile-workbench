// @layer module. Runbook vendor-repin: vendor-update's data report names added, removed and changed mod rows, bases, stat keys, item records and trade ids with up to three examples; a wrong vendor does not run (exit 2).
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runScript } from '../apps/overlay/build/fake-vendor.ts';
import {
  dataReport,
  derivedOf,
  keyedDiff,
  keyOf,
  summaryLine,
  tradeIdDiff,
  UPSTREAMS,
} from './vendor-update.mjs';
import { loadScaledMs } from '../packages/config/testing/index.ts';

const SCRIPT = fileURLToPath(new URL('vendor-update.mjs', import.meta.url));

describe('vendor-update data report', () => {
  it('keys a PoE2 mod row, a PoE2 base, a PoE1 stat line and an item record', () => {
    expect(keyOf('["Strength1","S","of the Brute"]')).toBe('Strength1');
    expect(keyOf('{"name":"Hook Axe","file":"axe","type":"One Hand Axe"}')).toBe('axe/Hook Axe');
    expect(keyOf('"explicit.stat_3299347043":[[1000,0]]')).toBe('explicit.stat_3299347043');
    expect(keyOf('{"name": "Shortbow", "refName": "Shortbow", "namespace": "ITEM"}')).toBe(
      'ITEM::Shortbow',
    );
    expect(keyOf('{"_meta":{"commit":"x"}}')).toBeNull();
  });

  it('counts added, removed and changed rows, a repeated base name counted per row, _meta left out', () => {
    const before = [
      '{"_meta":{"commit":"a"}},',
      '{"name":"Shrine Sceptre","file":"sceptre","req":1},',
      '{"name":"Keyblade","file":"sword"},',
      '["Strength1","S",1],',
    ].join('\n');
    const after = [
      '{"_meta":{"commit":"b"}},',
      '{"name":"Shrine Sceptre","file":"sceptre","req":1},',
      '{"name":"Shrine Sceptre","file":"sceptre","req":2},',
      '["Strength1","S",2],',
    ].join('\n');

    expect(keyedDiff(before, after)).toEqual({
      added: ['sceptre/Shrine Sceptre#2'],
      removed: ['sword/Keyblade'],
      changed: ['Strength1'],
    });
  });

  it('names trade ids gone and new across both stats layouts', () => {
    const before =
      '{"ref":"#% increased Rarity","trade":{"ids":{"explicit":["explicit.stat_1","explicit.stat_2"]}}}';
    const after =
      '{"stats": [{"ref": "#% increased Rarity", "trade": {"ids": {"explicit": ["explicit.stat_1", "explicit.stat_3"]}}}]}';

    expect(tradeIdDiff(before, after)).toEqual({
      added: ['explicit.stat_3'],
      removed: ['explicit.stat_2'],
    });
  });

  it('prints counts with at most three examples', () => {
    expect(
      summaryLine('bases.json', { added: ['a', 'b', 'c', 'd'], removed: [], changed: ['x'] }),
    ).toBe('bases.json: added 4 (a, b, c); removed 0; changed 1 (x)');
  });

  it('the data report never says nothing moved when a parser or data file outside the game-data folder did (review W2)', () => {
    expect(
      dataReport(
        'renderer/public/data/en',
        [],
        ['renderer/src/parser/meta.ts', 'renderer/public/data/item-drop.db.json'],
      ),
    ).toBe(
      'game data under renderer/public/data/en unchanged; 2 parser/data files changed elsewhere: renderer/src/parser/meta.ts, renderer/public/data/item-drop.db.json',
    );
    expect(dataReport('src/Data', [], [])).toBe(
      'game data under src/Data unchanged; no parser/data file changed elsewhere: no data update yet, repeat later',
    );
    expect(dataReport('src/Data', ['src/Data/ModItem.lua'], ['src/Data/ModItem.lua'])).toBe(
      '1 game-data files moved under src/Data: src/Data/ModItem.lua',
    );
  });

  it('every upstream names a wide parser/data set that holds its game-data folder', () => {
    expect(UPSTREAMS.ee2.wide).toEqual([
      'renderer/public/data',
      'renderer/src/parser',
      'renderer/src/web/price-check/filters',
      'renderer/src/web/price-check/trade',
    ]);
    expect(UPSTREAMS.apt.wide).toEqual(UPSTREAMS.ee2.wide);
    expect(UPSTREAMS.pob2.wide).toEqual(['src/Data', 'src/Modules/Data.lua']);
    expect(UPSTREAMS.pob1.wide).toEqual(['src/Data', 'src/Modules/Data.lua']);
  });

  it("each upstream's derived files come from check-vendor-stamps' one table: those that stamp its pin", () => {
    expect(derivedOf('ee2')).toEqual([
      'packages/game-data/data/poe2/mod-tiers.json',
      'packages/game-data/data/poe2/bases.json',
    ]);
    expect(derivedOf('apt')).toEqual(['packages/game-data/data/poe1/mod-weights.json']);
    expect(derivedOf('pob1')).toEqual([
      'packages/game-data/data/poe1/mod-weights.json',
      'packages/game-data/data/poe1/bases.json',
      'packages/game-data/data/poe1/mod-affixes.json',
    ]);
  });

  it(
    'a vendor it does not know does not run, exit 2',
    async () => {
      const run = await runScript(SCRIPT, ['nope']);

      expect(run.code).toBe(2);
      expect(run.stderr).toContain('vendor-update: did not run: usage');
    },
    loadScaledMs(30_000),
  );
});
