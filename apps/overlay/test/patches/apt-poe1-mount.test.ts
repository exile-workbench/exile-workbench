// @layer module. S24 R5, AC3 (and the window's small faults ee2/0014 mends, S6 R35-R37): apt/0007 adds, in APT's renderer, the aliases @ew/price-panel and @ew/poe1-adapter
// (Vite and tsconfig), dedupe vue, and in CheckedItem.vue the import, the registration and the PoE1 panel element
// between <filters-block and <trade-listing; every alias resolves from the built copy to our folders.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyPatches, patchNames } from '../harness/patched-tree.ts';
import { loadScaledMs } from '@exile-workbench/config/testing';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const PATCH = '0007-mount-panel.patch';
const BUILT_RENDERER = join(repo, '.build', 'vendor', 'apt', 'renderer');

/** The added and removed lines of one file's part of the patch, trimmed, blank and comment lines dropped. */
const changed = (patch: string, file: string, sign: '+' | '-'): string[] => {
  const part = patch.split(/^(?=diff --git )/mu).find((p) => p.startsWith(`diff --git a/${file} `));
  return (part ?? '')
    .split(/\r?\n/u)
    .filter((line) => line.startsWith(sign) && !line.startsWith(`${sign}${sign}${sign}`))
    .map((line) => line.slice(1).trim())
    .filter((line) => line !== '' && !line.startsWith('//'));
};

describe('apt 0007 mount panel', () => {
  let tree = '';

  beforeAll(async () => {
    tree = await applyPatches('apt', ['0001-mount-ew-main.patch', PATCH]);
  }, loadScaledMs(120_000));
  afterAll(() => {
    if (tree !== '') {
      rmSync(tree, { recursive: true, force: true });
    }
  });

  it('touches only the Vite config, the tsconfig and the price window, adds the two aliases, dedupe vue and the panel between the filters and the listings', () => {
    const patch = readFileSync(join(repo, 'patches', 'apt', PATCH), 'utf8');
    const files = [...patch.matchAll(/^diff --git a\/(\S+) /gmu)].map((m) => m[1]);
    expect(files).toEqual([
      // S6 R56: the Cyrillic letters' open font.
      'renderer/src/assets/font.css',
      'renderer/src/web/App.vue',
      'renderer/src/web/background/Leagues.ts',
      'renderer/src/web/price-check/CheckedItem.vue',
      'renderer/src/web/price-check/filters/FilterBtnNumeric.vue',
      'renderer/src/web/price-check/filters/FilterModifier.vue',
      'renderer/src/web/price-check/filters/FiltersBlock.vue',
      'renderer/src/web/price-check/trade/TradeBulk.vue',
      'renderer/src/web/price-check/trade/TradeLinks.vue',
      'renderer/src/web/price-check/trade/TradeListing.vue',
      'renderer/src/web/price-check/trade/pathofexile-bulk.ts',
      'renderer/src/web/price-check/trade/pathofexile-trade.ts',
      'renderer/src/web/settings/SettingsWindow.vue',
      'renderer/tsconfig.json',
      'renderer/vite.config.mts',
    ]);
    expect(patchNames('apt')).toContain(PATCH);

    // CheckedItem.vue: the element, the import and the registration (the list's last entry gains its comma).
    const item = 'renderer/src/web/price-check/CheckedItem.vue';
    expect(changed(patch, item, '-')).toEqual([
      '<div v-if="show" class="p-4 layout-column min-h-0">',
      'DustValue',
      'const tradeService = ref<{ execSearch(): void } | null>(null)',
    ]);
    expect(changed(patch, item, '+')).toEqual([
      '<div v-if="show" class="p-4 layout-column min-h-0 overflow-y-auto overflow-x-hidden" @beforeinput="decimalComma">',
      '<!-- EW: in a low window the item scrolls and the price card stays in view over the filters (S24 R5). -->',
      '<div class="flex flex-col sticky -bottom-4 z-10 shrink-0 -mx-1 px-1 -mt-3 pt-3 pb-4 bg-gray-800" style="max-height: 70vh"><div class="min-h-0 overflow-y-auto"><poe1-price-panel :item="item" /></div></div>',
      'style="min-height: 12rem"',
      'style="min-height: 12rem"',
      "import Poe1PricePanel from '@ew/poe1-adapter/Poe1PricePanel.vue'",
      "import { createDecimalComma } from '@ew/poe1-adapter/index'",
      'DustValue,',
      'Poe1PricePanel',
      'const tradeService = ref<{ execSearch(): void, $el: HTMLElement } | null>(null)',
      'if (document.activeElement === document.body) {',
      'tradeService.value.$el.tabIndex = -1',
      'tradeService.value.$el.focus({ preventScroll: true })',
      '}',
      "decimalComma: createDecimalComma((text) => document.execCommand('insertText', false, text)),",
    ]);
    const vue = readFileSync(join(tree, item), 'utf8');
    const panel = vue.indexOf('<poe1-price-panel');
    expect(panel).toBeGreaterThan(vue.indexOf('<filters-block'));
    expect(panel).toBeLessThan(vue.indexOf('<trade-listing'));

    const vite = readFileSync(join(tree, 'renderer', 'vite.config.mts'), 'utf8');
    expect(vite).toContain("dedupe: ['vue']");
    // From the built copy (.build/vendor/apt/renderer) each alias names our folder.
    const aliasOf = (name: string): string =>
      new RegExp(`'${name}': path\\.resolve\\(__dirname, '([^']+)'\\)`, 'u').exec(vite)?.[1] ?? '';
    expect(resolve(BUILT_RENDERER, aliasOf('@ew/price-panel'))).toBe(
      join(repo, 'packages', 'price-panel', 'src'),
    );
    expect(resolve(BUILT_RENDERER, aliasOf('@ew/poe1-adapter'))).toBe(
      join(repo, 'apps', 'overlay', 'src', 'poe1-adapter'),
    );
    expect(
      existsSync(join(repo, 'apps', 'overlay', 'src', 'poe1-adapter', 'Poe1PricePanel.vue')),
    ).toBe(true);
    const tsconfig = readFileSync(join(tree, 'renderer', 'tsconfig.json'), 'utf8');
    expect(tsconfig).toContain('"@ew/price-panel/*": ["../../../../packages/price-panel/src/*"]');
    expect(tsconfig).toContain(
      '"@ew/poe1-adapter/*": ["../../../../apps/overlay/src/poe1-adapter/*"]',
    );
  });

  it('opens one tab on a double click, says an empty answer in a sentence, and titles the settings ours with no donor strip (S6 R35-R37)', () => {
    const web = (name: string): string =>
      readFileSync(join(tree, 'renderer/src/web', name), 'utf8');
    const links = web('price-check/trade/TradeLinks.vue');
    const [settings] = web('settings/SettingsWindow.vue').split('<script');

    expect(links).toContain("import { createOpenOnce } from '@ew/poe1-adapter/index'");
    expect(links).toContain('openTab(link)');
    expect(links.match(/window\.open\(/gu)).toHaveLength(1);
    // The sentence names a filter to untick only where one is ticked; the bulk search's is proven in low-window.e2e.
    expect(web('price-check/trade/TradeListing.vue')).toMatch(
      /class="ew-nothing-listed pl-2">\{\{ stats\.some\(stat => !stat\.disabled\) \? 'Nothing is listed with these filters: untick one and search again\.' : 'Nothing like this is listed right now: search again later\.' \}\}<\/p>\s*<div v-else class="layout-column/u,
    );
    expect(settings).toContain('title="Exile Workbench settings"');
    expect(settings).not.toMatch(/patronsString|podium/u);
    // The credit stays: APT's support link and its About page.
    expect(settings).toContain('https://patreon.com/awakened_poe_trade');
    expect(web('settings/SettingsWindow.vue')).toContain('SettingsAbout');
  });
});
