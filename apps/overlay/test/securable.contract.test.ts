// @layer budget (one patched EE2 tree and one esbuild bundle, run over the 251-text corpus: over the module cap by its size).
// S6 R4, AC4: every search body and bulk exchange body the patched EE2 builds carries status.option securable, whatever listing type the filters hold.
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadScaledMs, readFixture } from '@exile-workbench/config/testing';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bundleFrom, type BundledModule } from './harness/bundle-ee2-module.ts';
import { applyPatches } from './harness/patched-tree.ts';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const CORPUS = 'packages/game-data/test/fixtures/poe2';
const SECURABLE = '"status":{"option":"securable"}';
/** Every listing type EE2's filters can hold (filters/interfaces.ts:94): none may reach a body. */
const LISTING_TYPES = ['securable', 'available', 'online', 'any', 'onlineleague'] as const;

const posix = (path: string): string => path.split(sep).join('/');

/** The one module bundled from the tree: EE2's init, config, parser, presets and both body builders. */
const entrySource = (): string => {
  const inject = posix(join(repo, 'packages', 'game-data', 'build', 'inject-globals.ts'));
  return [
    `export { init } from '@/assets/data';`,
    `export { updateConfig } from '@/web/Config';`,
    `export { parseClipboard } from '@/parser';`,
    `export { createPresets } from '@/web/price-check/filters/create-presets';`,
    `export { createTradeRequest as searchBody } from '@/web/price-check/trade/pathofexile-trade';`,
    `export { createTradeRequest as bulkBody } from '@/web/price-check/trade/pathofexile-bulk';`,
    `export { bindData } from '${inject}';`,
    '',
  ].join('\n');
};

/** game-data's stubs: no IPC, no trade data, no cache timer (S6 R14). */
const stubAliases = () => {
  const stubs = join(repo, 'packages', 'game-data', 'build', 'stubs');
  return {
    '@/web/background/TradeData': join(stubs, 'trade-data.ts'),
    '@/web/background/IPC': join(stubs, 'ipc.ts'),
    './Cache': join(stubs, 'cache.ts'),
  };
};

/** EE2's English data and its indexes, which ensureEe2CoreBundle builds beside the game-data core bundle, copied to the bundle's data folder: init imports client_strings.js from there. */
const copyData = (bundleDir: string): void => {
  cpSync(join(repo, 'packages', 'game-data', 'generated', 'data'), join(bundleDir, 'data'), {
    recursive: true,
  });
};

const readerOf =
  (bundleDir: string) =>
  (relPath: string): Uint8Array | null => {
    const file = join(bundleDir, relPath);
    return existsSync(file) ? new Uint8Array(readFileSync(file)) : null;
  };

type Call = (...args: unknown[]) => unknown;

const member = (mod: BundledModule, name: string): Call => {
  const value = mod[name];
  if (typeof value !== 'function') {
    throw new Error(`the bundle exports no function ${name}`);
  }
  return (...args) => {
    const out: unknown = Reflect.apply(value, undefined, args);
    return out;
  };
};

/** The members of EE2's presets the builders read; every other member passes through. */
const presetsSchema = z.object({
  presets: z.array(
    z.object({
      filters: z.looseObject({ trade: z.looseObject({ listingType: z.string() }) }),
      stats: z.unknown(),
    }),
  ),
});

type Preset = z.infer<typeof presetsSchema>['presets'][number];

/** neverthrow's Ok carries value, its Err carries error. */
const isOk = (result: unknown): result is { value: unknown } =>
  typeof result === 'object' && result !== null && 'value' in result && !('error' in result);

/** EE2's parse and presets for one item text, as CheckedItem.vue asks them with no remembered listing type; a text EE2 refuses builds no body (null). */
const presetsOf = (
  mod: BundledModule,
  text: string,
): { item: unknown; presets: Preset[] } | null => {
  const parsed = member(mod, 'parseClipboard')(text);
  if (!isOk(parsed)) {
    return null;
  }
  const answer = member(mod, 'createPresets')(parsed.value, {
    league: 'Standard',
    currency: undefined,
    listingType: undefined,
    collapseListings: 'api',
    activateStockFilter: false,
    searchStatRange: 10,
    useEn: true,
    defaultAllSelected: false,
  });
  return { item: parsed.value, presets: presetsSchema.parse(answer).presets };
};

/** Each body a builder makes for every preset under every listing type. */
const bodiesOf = (presets: readonly Preset[], build: (preset: Preset) => unknown): string[] =>
  presets.flatMap((preset) =>
    LISTING_TYPES.map((type) =>
      JSON.stringify(
        build({
          ...preset,
          filters: { ...preset.filters, trade: { ...preset.filters.trade, listingType: type } },
        }),
      ),
    ),
  );

const texts = (folder: string, keep: (name: string) => boolean): string[] =>
  readdirSync(join(repo, CORPUS, folder))
    .filter(keep)
    .map((name) => readFixture(`${CORPUS}/${folder}/${name}`));

describe('securable', () => {
  let tree = '';
  let mod: BundledModule = {};

  beforeAll(async () => {
    await ensureEe2CoreBundle();
    tree = await applyPatches('ee2', [
      '0002-securable.patch',
      '0012-item-property-rows.patch',
      '0013-item-line-reading.patch',
    ]);
    const entry = 'renderer/src/ew-securable-entry.ts';
    writeFileSync(join(tree, entry), entrySource());
    mod = await bundleFrom(tree, entry, stubAliases());
    const bundleDir = join(tree, '.ew-bundle');
    copyData(bundleDir);
    member(mod, 'bindData')(readerOf(bundleDir));
    await member(mod, 'init')('en');
    member(
      mod,
      'updateConfig',
    )({
      fontSize: 16,
      language: 'en',
      accountName: '',
      widgets: [{ wmType: 'price-check', savedAugments: {} }],
    });
  }, loadScaledMs(180_000));

  afterAll(() => {
    if (tree !== '') {
      rmSync(tree, { recursive: true, force: true });
    }
  });

  // A crest shield (Blacksteel Crest Shield: armour 145, energy shield 40 in en/items.ndjson) parses as CrestShield, so
  // EE2's search takes its shield category and its armour checks. Since EE2 66029a3d its enum spells the category as
  // its data does, so the category id is its own.
  it('on 949d4a76: a rare Blacksteel Crest Shield parses as CrestShield and a search body of it names armour.crestshield', () => {
    const text = [
      'Item Class: Shields',
      'Rarity: Rare',
      'Kraken Guard',
      'Blacksteel Crest Shield',
      '--------',
      'Armour: 145',
      'Energy Shield: 40',
      '--------',
      'Item Level: 79',
      '--------',
      '+176(175-189) to maximum Life',
      '',
    ].join('\n');
    const built = presetsOf(mod, text);
    expect(z.looseObject({ category: z.string() }).parse(built?.item).category).toBe('CrestShield');
    const bodies = bodiesOf(built?.presets ?? [], (p) =>
      member(mod, 'searchBody')(p.filters, p.stats, built?.item),
    );
    expect(bodies.length).toBeGreaterThan(0);
    expect(bodies.some((b) => b.includes('"armour.crestshield"'))).toBe(true);
  });

  /** The search bodies EE2 builds for every preset of a copy. */
  const searchBodiesOf = (text: string): string => {
    const built = presetsOf(mod, text);
    return bodiesOf(built?.presets ?? [], (p) =>
      member(mod, 'searchBody')(p.filters, p.stats, built?.item),
    ).join('\n');
  };

  it('ee2/0012: the overlay searches the physical dps of a talisman as the daemon does', () => {
    const talisman = readFixture(`${CORPUS}/items/spec-hand-talisman.txt`);
    expect(searchBodiesOf(talisman)).toContain('"pdps":{"min":129}');
  });

  it('ee2/0013: the overlay searches all Attributes of a unique weapon under the id its listings carry, as the daemon does', () => {
    const bodies = searchBodiesOf(
      [
        'Item Class: Sceptres',
        'Rarity: Unique',
        'Palm of the Dreamer',
        'Shrine Sceptre',
        '--------',
        'Item Level: 67',
        '--------',
        '{ Unique Modifier }',
        '+10(7-13) to all Attributes',
        '',
      ].join('\n'),
    );
    expect(bodies).toContain('"explicit.stat_1379411836"');
    expect(bodies).not.toContain('stat_2897413282');
  });

  it('createTradeRequest over the 251 corpus texts and the bulk builder over every exchange copy each carry "status":{"option":"securable"}', () => {
    // items/ holds 251 files: 250 item texts and sources.json (its SOURCE.md).
    const items = texts('items', (name) => name.endsWith('.txt'));
    const exchange = texts('tfx', (name) => name.startsWith('exchange-') && name.endsWith('.txt'));
    expect(items).toHaveLength(250);
    expect(exchange).toHaveLength(15);

    const searchItems = items.map((text) => presetsOf(mod, text)).filter((p) => p !== null);
    const bulkItems = exchange.map((text) => presetsOf(mod, text)).filter((p) => p !== null);
    const search = searchItems.flatMap(({ item, presets }) =>
      bodiesOf(presets, (p) => member(mod, 'searchBody')(p.filters, p.stats, item)),
    );
    const bulk = bulkItems.flatMap(({ item, presets }) =>
      bodiesOf(presets, (p) => member(mod, 'bulkBody')(p.filters, item, ['exalted'])),
    );

    // EE2 refuses three texts: a unique it does not know (Nobody's Ring Of Nothing) and, since aa52f640 (D-EE2-11),
    // the two copies on the dropped bases Wyrm Quarterstaff and Ultra Greatsword; no search is built for them.
    expect({ search: searchItems.length, bulk: bulkItems.length }).toEqual({
      search: 247,
      bulk: 15,
    });
    expect(search.length).toBeGreaterThanOrEqual(searchItems.length * LISTING_TYPES.length);
    expect(bulk.length).toBeGreaterThanOrEqual(bulkItems.length * LISTING_TYPES.length);
    expect(search.filter((body) => !body.includes(SECURABLE))).toEqual([]);
    expect(bulk.filter((body) => !body.includes(SECURABLE))).toEqual([]);
  });
});
