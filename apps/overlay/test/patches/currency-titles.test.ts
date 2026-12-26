// @layer budget (one patched EE2 tree, its SFCs compiled and bundled once: over the module cap by the tree copy).
// S6 R6, AC6: ee2/0004 titles every currency picture from the one map @ew/currency-name, an unknown id titled with the id.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// Vue 3.2's exports map gives compiler-sfc types to require only.
import type * as Sfc from 'vue/compiler-sfc' with { 'resolution-mode': 'require' };
import { bundleFrom, type BundledModule } from '../harness/bundle-ee2-module.ts';
import { applyPatches } from '../harness/patched-tree.ts';
import { loadScaledMs } from '@exile-workbench/config/testing';

const NAME_INDEX = fileURLToPath(new URL('../../src/currency-name/index.ts', import.meta.url));
const UI = 'renderer/src/web/ui';

const isSfcCompiler = (value: unknown): value is typeof Sfc =>
  typeof value === 'object' && value !== null && 'compileTemplate' in value;

/** Vue's SFC compiler, the one vue/compiler-sfc of the overlay's own vue. */
const sfcCompiler = (): typeof Sfc => {
  const loaded: unknown = createRequire(import.meta.url)('vue/compiler-sfc');
  if (!isSfcCompiler(loaded)) {
    throw new Error('currency titles: vue/compiler-sfc exports no compileTemplate');
  }
  return loaded;
};

/** Compiles one SFC of the tree (a plain `<script lang="ts">` and a template) to a .ts module beside it; bundleFrom loads .vue files empty. */
const compileSfc = (tree: string, file: string): string => {
  const { compileScript, compileTemplate, parse } = sfcCompiler();
  const path = join(tree, file);
  const { descriptor, errors } = parse(readFileSync(path, 'utf8'), { filename: path });
  if (errors.length > 0 || descriptor.template === null) {
    throw new Error(`currency titles: ${file} does not compile`, { cause: errors });
  }
  const id = file.replaceAll(/\W/g, '-');
  // A plain <script> keeps its `export default`: it becomes the binding the template's render joins.
  const script = compileScript(descriptor, { id }).content;
  const named = script.replace(/^export default /m, 'const __sfc__ = ');
  if (named === script) {
    throw new Error(`currency titles: ${file} has no export default`);
  }
  const template = compileTemplate({ source: descriptor.template.content, filename: path, id });
  const out = `${path}.ts`;
  writeFileSync(
    out,
    [named, template.code, '__sfc__.render = render;', 'export default __sfc__;'].join('\n'),
  );
  return out;
};

/** The entry: CoreCurrencyImg rendered to HTML for one currency id. */
const ENTRY = [
  `import { createSSRApp, h } from 'vue';`,
  `import { renderToString } from 'vue/server-renderer';`,
  `import CoreCurrencyImg from '@/web/ui/CoreCurrencyImg.vue';`,
  `export const render = (currency: string): Promise<string> =>`,
  `  renderToString(createSSRApp({ render: () => h(CoreCurrencyImg, { currency }) }));`,
  '',
].join('\n');

const titleOf = (html: string): string | undefined => /\btitle="([^"]*)"/.exec(html)?.[1];

describe('currency titles', () => {
  let tree = '';
  let mod: BundledModule = {};

  beforeAll(async () => {
    tree = await applyPatches('ee2');
    const entry = 'renderer/src/ew-currency-entry.ts';
    writeFileSync(join(tree, entry), ENTRY);
    mod = await bundleFrom(tree, entry, {
      '@/web/ui/CoreCurrencyImg.vue': compileSfc(tree, `${UI}/CoreCurrencyImg.vue`),
      '@/web/ui/UiItemImg.vue': compileSfc(tree, `${UI}/UiItemImg.vue`),
      '@ew/currency-name': NAME_INDEX,
    });
  }, loadScaledMs(180_000));

  afterAll(() => {
    if (tree !== '') {
      rmSync(tree, { recursive: true, force: true });
    }
  });

  it('CoreCurrencyImg renders the three names for div, exa, chaos and foo-bar for an unknown id', async () => {
    const render = mod['render'];
    if (typeof render !== 'function') {
      throw new Error('the bundle exports no render');
    }
    const titles: unknown[] = [];
    for (const id of ['div', 'exa', 'chaos', 'foo-bar']) {
      const html: unknown = await Reflect.apply(render, undefined, [id]);
      titles.push(typeof html === 'string' ? titleOf(html) : html);
    }

    expect(titles).toEqual(['Divine Orb', 'Exalted Orb', 'Chaos Orb', 'foo-bar']);
  });

  it('the bulk icons, the quick and sum price icons and the rate popover divine read the map', () => {
    const read = (file: string): string =>
      readFileSync(join(tree, 'renderer/src/web', file), 'utf8');
    const titled = (file: string): string[] =>
      [...read(file).matchAll(/:(?:title|item-name)="currencyName\('([a-z]+)'\)"/g)].map(
        (m) => m[1] ?? '',
      );

    expect(titled('price-check/trade/TradeBulk.vue')).toEqual(['exa', 'chaos', 'div']);
    expect(titled('ui/ItemQuickPrice.vue')).toEqual(['div', 'chaos', 'annul', 'exa']);
    expect(read('ui/ItemQuickPrice.vue')).toContain(
      '<ui-item-img :icon="itemImg" :title="itemName"',
    );
    expect(titled('ui/ItemSumPrice.vue')).toEqual(['div', 'chaos', 'exa']);
    expect(titled('price-check/PriceCheckWindow.vue')).toEqual(['div']);
  });
});
