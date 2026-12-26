// @layer module. S24 R8, AC5: every hidden reason APT's filter code sets at the pin has English text in the
// patched app_i18n.json where t(props.filter.hidden!) looks it up (FilterModifier.vue:323), so no raw key shows.
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { parseJsonText } from '@exile-workbench/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyPatches } from '../harness/patched-tree.ts';
import { loadScaledMs } from '@exile-workbench/config/testing';

const FILTERS = 'renderer/src/web/price-check/filters';
const I18N = 'renderer/public/data/en/app_i18n.json';
// A key literal: snake case with an optional `filters.` section, as every hidden reason at the pin is written.
const KEY = /'((?:filters\.)?[a-z][a-z0-9]*(?:_[a-z0-9]+)+)'/gu;
// A line that sets a hidden reason: `hidden = '<key>'`, `hidden: '<key>'`, a HIDDEN_* constant, or a key passed on
// as the reason (`filterMemoryStrands(ctx, 'hide_memory_strands')`).
const SETS_HIDDEN = /hidden|HIDDEN_|'(?:filters\.)?hide_/u;

/** Every hidden-reason key the given sources can set. */
const hiddenKeys = (sources: readonly string[]): string[] => [
  ...new Set(
    sources
      .flatMap((source) => source.split(/\r?\n/u))
      .filter((line) => SETS_HIDDEN.test(line))
      .flatMap((line) => [...line.matchAll(KEY)].map((m) => m[1] ?? '')),
  ),
];

/** vue-i18n's lookup of a dotted key in the message tree: a string or nothing. */
const textOf = (messages: unknown, key: string): string | undefined => {
  let node: unknown = messages;
  for (const part of key.split('.')) {
    node = typeof node === 'object' && node !== null ? Reflect.get(node, part) : undefined;
  }
  return typeof node === 'string' ? node : undefined;
};

const missing = (keys: readonly string[], messages: unknown): string[] =>
  keys.filter((key) => (textOf(messages, key) ?? '').trim() === '');

const filterSources = (tree: string): string[] =>
  readdirSync(join(tree, FILTERS), { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts'))
    .map((name) => readFileSync(join(tree, FILTERS, name), 'utf8'));

describe('hidden reasons', () => {
  let tree = '';

  beforeAll(async () => {
    tree = await applyPatches('apt', ['0010-hidden-reasons.patch']);
  }, loadScaledMs(120_000));
  afterAll(() => {
    if (tree !== '') {
      rmSync(tree, { recursive: true, force: true });
    }
  });

  it('every hidden key APT filter code sets at the pin has non-empty English text in the patched app_i18n.json where t() looks it up, and a planted source line with a new key fails naming it', () => {
    const sources = filterSources(tree);
    const parsed = parseJsonText(readFileSync(join(tree, I18N), 'utf8'));
    expect(parsed.ok).toBe(true);
    const messages = parsed.ok ? parsed.value : {};
    const keys = hiddenKeys(sources);

    // The scan finds R8's ten, the two more the pin sets, and the keys upstream already has text for.
    expect(keys).toEqual(
      expect.arrayContaining([
        'filters.hide_greedy',
        'hide_attr_same_2nd_n_3rd',
        'hide_attr_smallest_total',
        'hide_enchant_meta_stat',
        'hide_harvest_and_instilling',
        'hide_jewellery_quality',
        'hide_memory_strands',
        'hide_redundant',
        'hide_unique_base_implicit',
        'hide_variable_by_base_percentile_only',
        'filters.mercenary_primary_no_support',
        'low_tier_reflection',
        'filters.hide_const_roll',
        'filters.hide_anointment',
      ]),
    );
    expect(missing(keys, messages)).toEqual([]);
    // The old fork's three keep its wording (old: renderer/public/data/en/app_i18n.json:220-222).
    expect(textOf(messages, 'hide_redundant')).toBe(
      'A visible defence filter already covers the base percentile',
    );
    expect(textOf(messages, 'hide_unique_base_implicit')).toBe(
      "Implicit of the unique's base item, not one of the unique's own stats",
    );
    expect(textOf(messages, 'hide_variable_by_base_percentile_only')).toBe(
      'Varies only with the base percentile, the stat itself has no roll',
    );

    const planted = [...sources, "    filter.hidden = 'hide_planted_reason'\n"];

    expect(missing(hiddenKeys(planted), messages)).toEqual(['hide_planted_reason']);
  });

  it(
    'the stock tree shows raw keys: the twelve have no text before the patch',
    async () => {
      const stock = await applyPatches('apt', []);
      try {
        const parsed = parseJsonText(readFileSync(join(stock, I18N), 'utf8'));
        const messages = parsed.ok ? parsed.value : {};

        expect(missing(hiddenKeys(filterSources(stock)), messages)).toHaveLength(12);
      } finally {
        rmSync(stock, { recursive: true, force: true });
      }
    },
    loadScaledMs(120_000),
  );
});
