// @layer budget (one copy of the EE2 tree per file, its pin committed, then an esbuild bundle of it: over the module cap however shared).
// S6 R3, AC3 (ee2/0001 mounts the panel and touches only its three files, adding only; S48 R14: and the plugin panel host beside it), R4 (ee2/0002 makes a bulk check securable), R8 (ee2/0006 loads a stored language as en) and R9 (ee2/0007 selects the first league GGG lists) on patched EE2 trees.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { runGit } from '../../build/fake-vendor.ts';
import { bundleFrom, type BundledModule } from '../harness/bundle-ee2-module.ts';
import { applyOnto, applyPatches, patchNames } from '../harness/patched-tree.ts';
import { loadScaledMs } from '@exile-workbench/config/testing';

const PANEL_DIR = fileURLToPath(new URL('../../src/poe2-panel/', import.meta.url));
const PLUGIN_PANEL_DIR = fileURLToPath(new URL('../../src/plugin-panel/', import.meta.url));
const CHECKED_ITEM = 'renderer/src/web/price-check/CheckedItem.vue';

/** The trade2 league list in GGG's order: the newest challenge league first (pricer probe r1.json). */
const LEAGUES = [
  'Forbidden Rites',
  'HC Forbidden Rites',
  'Runes of Aldur',
  'HC Runes of Aldur',
  'Standard',
  'Hardcore',
] as const;

/** A stored profile as stock EE2 at configVersion 35 writes it, in German on the Garena realm. Stock always
 * stores the item-check widget, and EE2 499035b3's version-36 upgrade writes a key into it. */
const STORED_DE = {
  configVersion: 35,
  fontSize: 16,
  language: 'de',
  realm: 'pc-garena',
  preferredTradeSite: 'www',
  widgets: [{ wmType: 'price-check', savedAugments: {} }, { wmType: 'item-check' }],
} as const;

/** EE2's IPC for the bundle: getConfig answers the stored profile, proxy answers the league list, events go nowhere. */
const ipcStub = (): string =>
  [
    `export const Host = {`,
    `  getConfig: async () => ${JSON.stringify(JSON.stringify(STORED_DE))},`,
    `  proxy: async () => new Response(${JSON.stringify(JSON.stringify({ result: LEAGUES.map((id) => ({ id, text: id })) }))}),`,
    `  sendEvent: () => undefined,`,
    `  onEvent: () => undefined,`,
    `};`,
    // 0003's widget registry imports MainProcess; the 0006 and 0007 cases never call it.
    `export const MainProcess = Host;`,
    '',
  ].join('\n');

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

const languageSchema = z.looseObject({
  language: z.string(),
  realm: z.string(),
  preferredTradeSite: z.string(),
});

const leaguesSchema = z.looseObject({
  selectedId: z.looseObject({ value: z.string().optional() }),
  error: z.looseObject({ value: z.string().nullable() }),
  load: z.custom<() => Promise<void>>((value) => typeof value === 'function'),
});

/** EE2's league state after one load; zod copies the refs' values at parse time, so the state is parsed again after the load. */
const loadedLeagues = async (
  mod: BundledModule,
): Promise<{ selectedId: string | undefined; error: string | null }> => {
  const state = member(mod, 'useLeagues')();
  await leaguesSchema.parse(state).load();
  const after = leaguesSchema.parse(state);
  return { selectedId: after.selectedId.value, error: after.error.value };
};

/** Every file the tree's working copy changes against its committed pin, from git diff --numstat. */
const changedFiles = (tree: string): string[] =>
  runGit(tree, ['diff', '--numstat'])
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => line.split('\t')[2] ?? '')
    .sort((a, b) => (a < b ? -1 : 1));

const MOUNT = '0001-mount-panel.patch';

// One copy of the EE2 tree for the file: the pin committed and 0001 alone on it for the 0001 suite, then
// the other patches on top in apply order, which is the fully patched tree, for the second suite. The suites must run
// in file order: shuffle is off for this block whatever the runner config says.
describe('ee2 patches on one tree', { shuffle: false }, () => {
  let tree = '';

  beforeAll(async () => {
    tree = await applyPatches('ee2', []);
    runGit(tree, ['add', '-A']);
    runGit(tree, ['commit', '-q', '-m', 'pin']);
    applyOnto(tree, 'ee2', [MOUNT]);
  }, loadScaledMs(180_000));

  afterAll(() => {
    if (tree !== '') {
      rmSync(tree, { recursive: true, force: true });
    }
  });

  describe('ee2 0001', () => {
    it('git diff --stat of the patched tree against the pin touches only vite.config.mts, tsconfig.json and CheckedItem.vue', () => {
      expect(changedFiles(tree)).toEqual([
        'renderer/src/web/price-check/CheckedItem.vue',
        'renderer/tsconfig.json',
        'renderer/vite.config.mts',
      ]);
    });

    it('mounts ew-price-panel between the filters and the listings, imported from @ew/poe2-panel and registered', () => {
      const vue = readFileSync(join(tree, CHECKED_ITEM), 'utf8');
      const panel = vue.indexOf('<ew-price-panel :item="item" />');

      expect(panel).toBeGreaterThan(vue.indexOf('<filters-block'));
      expect(panel).toBeLessThan(vue.indexOf('<trade-listing'));
      expect(vue).toContain('import { PricePanel as EwPricePanel } from "@ew/poe2-panel";');
      expect(vue).toMatch(/components: \{[^}]*\bEwPricePanel,\n {4}EwPluginPanel,\n {2}\}/);
    });

    it('mounts ew-plugin-panel for poe2 right below the price panel, imported from @ew/plugin-panel and registered (S48 R14)', () => {
      const vue = readFileSync(join(tree, CHECKED_ITEM), 'utf8');

      expect(vue).toContain(
        '<ew-price-panel :item="item" />\n    <ew-plugin-panel game="poe2" />\n',
      );
      expect(vue).toContain('import { PluginPanel as EwPluginPanel } from "@ew/plugin-panel";');
    });

    it('the alias reaches the panel folder from the built tree and vue is deduped', () => {
      const vite = readFileSync(join(tree, 'renderer', 'vite.config.mts'), 'utf8');
      const tsconfig = readFileSync(join(tree, 'renderer', 'tsconfig.json'), 'utf8');
      // build-vendor.mjs builds the tree at .build/vendor/ee2: four folders below the repo root.
      const fromRenderer = join(
        fileURLToPath(new URL('../../../../', import.meta.url)),
        '.build',
        'vendor',
        'ee2',
        'renderer',
      );

      expect(join(fromRenderer, '../../../../apps/overlay/src/poe2-panel/')).toBe(PANEL_DIR);
      expect(join(fromRenderer, '../../../../apps/overlay/src/plugin-panel/')).toBe(
        PLUGIN_PANEL_DIR,
      );
      expect(vite).toContain('"../../../../apps/overlay/src/plugin-panel"');
      expect(tsconfig).toContain(
        '"@ew/plugin-panel": ["../../../../apps/overlay/src/plugin-panel/index.ts"]',
      );
      expect(vite).toContain('"../../../../apps/overlay/src/poe2-panel"');
      expect(vite).toContain('dedupe: ["vue"],');
      expect(tsconfig).toContain(
        '"@ew/poe2-panel": ["../../../../apps/overlay/src/poe2-panel/index.ts"]',
      );
      expect(tsconfig).toContain(
        '"@ew/poe2-panel/*": ["../../../../apps/overlay/src/poe2-panel/*"]',
      );
    });

    it('only adds to CheckedItem.vue: the bulk listing type is left to 0002', () => {
      const removed = runGit(tree, ['diff', '--', CHECKED_ITEM])
        .split('\n')
        .filter((line) => line.startsWith('-') && !line.startsWith('---'));

      expect(removed).toEqual([]);
    });
  });

  describe('ee2 0002, 0006 and 0007', () => {
    let mod: BundledModule = {};

    beforeAll(async () => {
      applyOnto(
        tree,
        'ee2',
        patchNames('ee2').filter((name) => name !== MOUNT),
      );
      const stub = join(tree, 'renderer', 'src', 'ew-ipc-stub.ts');
      writeFileSync(stub, ipcStub());
      const entry = 'renderer/src/ew-mount-entry.ts';
      writeFileSync(
        join(tree, entry),
        [
          `export { initConfig, updateConfig, AppConfig } from '@/web/Config';`,
          `export { useLeagues } from '@/web/background/Leagues';`,
          '',
        ].join('\n'),
      );
      mod = await bundleFrom(tree, entry, {
        '@/web/background/IPC': stub,
        './IPC': stub,
      });
    }, loadScaledMs(180_000));

    it('ee2 0002 > a bulk check sets listing type securable, never online', () => {
      const vue = readFileSync(join(tree, CHECKED_ITEM), 'utf8');

      expect(vue).not.toContain('listingType = "online"');
      expect(vue).toContain('itemFilters.value.trade.listingType = "securable";');
    });

    it('ee2 0008 > a new item never starts the trade search: the item watcher sets doSearch false for every category, and the Search click and a filter submit still start it', () => {
      const vue = readFileSync(join(tree, CHECKED_ITEM), 'utf8');
      const watcher = vue.slice(
        vue.indexOf('presets.value = createPresets(item'),
        vue.indexOf('tradeAPI.value = apiToSatisfySearch('),
      );

      expect(watcher).toContain('doSearch.value = false;');
      expect(watcher).not.toContain('doSearch.value = Boolean(');
      expect(watcher).not.toContain('doSearch.value = true');
      expect(vue).not.toContain('item.rarity === ItemRarity.Unique ||');
      expect(vue).toContain('<button class="btn" @click="doSearch = true"');
      expect(vue).toContain('@submit="doSearch = true"');
      // The imports only the removed condition used are gone, so EE2's lint finds no unused name.
      expect(vue).not.toMatch(/\bItemCategory\b/u);
      expect(vue).not.toMatch(/\bCATEGORY_TO_TRADE_ID\b/u);
    });

    it('ee2 0008 > the price-check settings show no initial-search toggle, which would no longer do anything', () => {
      const settings = readFileSync(
        join(tree, 'renderer/src/web/price-check/settings-price-check.vue'),
        'utf8',
      );
      const template = settings.slice(0, settings.indexOf('<script'));

      expect(template).not.toContain('v-model="smartInitialSearch"');
      expect(template).not.toContain('v-model="lockedInitialSearch"');
      expect(template).not.toContain('t(":auto_search")');
      expect(template).toContain('t(":extra_delay")');
    });

    it("ee2 0009 > the Rate limiting popup shows the daemon bank's families from useBankLimits, read only while shown, and EE2's own policy lines are gone", () => {
      const vue = readFileSync(
        join(tree, 'renderer/src/web/price-check/trade/RateLimiterState.vue'),
        'utf8',
      );
      const template = vue.slice(0, vue.indexOf('<script'));

      expect(vue).toMatch(
        /import \{[^}]*\buseBankLimits\b[^}]*\} from "@ew\/poe2-panel\/bank-limits";/u,
      );
      // Visible, not only the saved flag: EE2 keeps the window mounted while hidden (review C1).
      expect(vue).toContain('useBankLimits(() => bankPopupShown(widget.value))');
      expect(vue).not.toContain('useBankLimits(() => showRateLimitState.value)');
      // The button's red from EE2's own queue has its line (review W4).
      expect(template).toContain('{{ ee2Queue }}');
      expect(template).toContain('v-for="family in bank.families"');
      expect(template).toContain('{{ family.nextSlot }}');
      expect(template).toContain('{{ rule.text }}');
      expect(template).not.toContain('Policy: {{ limit.policy }}');
    });

    it('ee2 0014 > the item scrolls in a low window with the price card in view over the filters, the trade listing keeps a usable height, and the plugin panels get the item (S6 R34, S48 R14)', () => {
      const vue = readFileSync(join(tree, CHECKED_ITEM), 'utf8');

      expect(vue).toContain('class="layout-column min-h-0 overflow-y-auto overflow-x-hidden p-4"');
      expect(vue).toContain(
        'class="sticky -bottom-4 z-10 -mx-1 -mt-3 flex shrink-0 flex-col bg-gray-800 px-1 pb-4 pt-3"\n      style="max-height: 70vh"\n    >\n      <div class="min-h-0 overflow-y-auto">\n        <ew-price-panel :item="item" />\n      </div>\n    </div>',
      );
      expect(vue.match(/style="min-height: 12rem"/gu)).toHaveLength(2);
      expect(vue).toContain('<ew-plugin-panel game="poe2" :item="item"');
    });

    it('ee2 0014 > the Trade button opens through createOpenOnce, an empty answer is a sentence in both listings (S6 R35, R36)', () => {
      const [links, listing, bulk] = ['TradeLinks', 'TradeListing', 'TradeBulk'].map((name) =>
        readFileSync(join(tree, `renderer/src/web/price-check/trade/${name}.vue`), 'utf8'),
      );

      expect(links).toContain('openTab(link);');
      expect(links?.match(/window\.open\(/gu)).toHaveLength(1);
      // A filter to untick is named only where one is ticked; the bulk search has none.
      expect(listing).toMatch(
        /class="ew-nothing-listed pl-2">\s*\{\{\s*stats\.some\(\(stat\) => !stat\.disabled\)\s*\? "Nothing is listed with these filters: untick one and search again\."\s*: "Nothing like this is listed right now: search again later\."\s*\}\}\s*<\/p>\s*<div v-else class="layout-column/u,
      );
      expect(bulk).toMatch(
        /!selectedResults\.some\(\(row\) => row\)\s*"\s*class="ew-nothing-listed pl-2"\s*>\s*Nobody offers this for the chosen currency right now: search again later\.\s*<\/p>\s*<div v-else class="layout-column/u,
      );
    });

    it('ee2 0014 > the settings carry our title, no donor strip and no price prediction switch, the About page stays (S6 R37)', () => {
      const settings = (name: string): string =>
        readFileSync(join(tree, 'renderer/src/web', name), 'utf8').split('<script')[0] ?? '';
      const window = settings('settings/SettingsWindow.vue');

      expect(window).toContain('title="Exile Workbench settings"');
      expect(window).not.toMatch(/patron|podium/iu);
      expect(settings('price-check/settings-price-check.vue')).not.toMatch(
        /poeprices|requestPricePrediction/u,
      );
      expect(settings('price-check/settings-price-check.vue')).toContain('v-model="showCursor"');
      expect(
        readFileSync(join(tree, 'renderer/src/web/settings/SettingsWindow.vue'), 'utf8'),
      ).toContain('SettingsAbout');
    });

    it('ee2 0006 > a stored language de loads as en with realm pc-ggg and the default trade site', async () => {
      await member(mod, 'initConfig')();

      expect(languageSchema.parse(member(mod, 'AppConfig')())).toMatchObject({
        language: 'en',
        realm: 'pc-ggg',
        preferredTradeSite: 'default',
      });
    });

    it('ee2 0007 > a fresh profile selects TMP_CHALLENGE 0', async () => {
      member(mod, 'updateConfig')({ ...STORED_DE, language: 'en', realm: 'pc-ggg' });
      const after = await loadedLeagues(mod);

      expect(after.error).toBeNull();
      expect(after.selectedId).toBe(LEAGUES[0]);
    });

    it('ee2 0007 > a chosen league still listed is kept', async () => {
      member(
        mod,
        'updateConfig',
      )({ ...STORED_DE, language: 'en', realm: 'pc-ggg', leagueId: 'Standard' });
      const after = await loadedLeagues(mod);

      expect(after.selectedId).toBe('Standard');
    });
  });
});
