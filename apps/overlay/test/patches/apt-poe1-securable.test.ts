// @layer budget (one patched APT tree and one esbuild bundle of its two body builders: over the module cap by the bundle).
// S24 R7, AC4: the patched APT renderer's search body and bulk exchange body carry status.option securable whatever the
// listing filters hold, so the daemon's refusal of a non-instant search (S22 R4) never fires on APT's own window.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bundleFrom, type BundledModule } from '../harness/bundle-ee2-module.ts';
import { applyPatches } from '../harness/patched-tree.ts';
import { loadScaledMs } from '@exile-workbench/config/testing';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const PATCH = '0009-securable.patch';
const SECURABLE = '"status":{"option":"securable"}';

/** game-data's APT stubs (S23 R4): no host process, no request leaves the bundle. */
const stubAliases = () => {
  const stubs = join(repo, 'packages', 'game-data', 'build', 'stubs-apt');
  return {
    '@/web/background/IPC': join(stubs, 'ipc.ts'),
    '@/web/background/Prices': join(stubs, 'prices.ts'),
    '@/web/background/Leagues': join(stubs, 'leagues.ts'),
  };
};

type Build = (...args: unknown[]) => unknown;

const builder = (mod: BundledModule, name: string): Build => {
  const value = mod[name];
  if (typeof value !== 'function') {
    throw new Error(`the bundle exports no function ${name}`);
  }
  return (...args) => {
    const out: unknown = Reflect.apply(value, undefined, args);
    return out;
  };
};

/** A rare's ItemFilters (filters/interfaces.ts) with the trade members a stored choice leaves (:89-97). */
const tradeFilters = (choice: {
  offline: boolean;
  merchantOnly: boolean;
  onlineInLeague: boolean;
}) => ({
  searchExact: { baseType: 'Hubris Circlet' },
  rarity: { value: 'nonunique' },
  trade: {
    ...choice,
    listed: null,
    currency: undefined,
    league: 'Mercenaries',
    collapseListings: 'api',
    collapseMerchant: false,
  },
});

describe('apt securable', () => {
  let tree = '';
  let mod: BundledModule = {};

  beforeAll(async () => {
    tree = await applyPatches('apt', [PATCH]);
    const entry = 'renderer/src/ew-securable-entry.ts';
    writeFileSync(
      join(tree, entry),
      [
        "export { createTradeRequest as searchBody } from '@/web/price-check/trade/pathofexile-trade';",
        "export { createTradeRequest as bulkBody } from '@/web/price-check/trade/pathofexile-bulk';",
        '',
      ].join('\n'),
    );
    mod = await bundleFrom(tree, entry, stubAliases());
  }, loadScaledMs(180_000));

  afterAll(() => {
    if (tree !== '') {
      rmSync(tree, { recursive: true, force: true });
    }
  });

  it('the patched renderer search body for a rare with the stored choice available and its bulk body with online both carry status.option securable', () => {
    // A rare's search with the stored choice "Instant or Online" (merchantOnly off), and offline on.
    const available = tradeFilters({ offline: false, merchantOnly: false, onlineInLeague: false });
    const offline = tradeFilters({ offline: true, merchantOnly: false, onlineInLeague: false });
    // A bulk check with "online" (onlineInLeague off) and "in league".
    const online = tradeFilters({ offline: false, merchantOnly: false, onlineInLeague: false });
    const inLeague = tradeFilters({ offline: false, merchantOnly: false, onlineInLeague: true });
    const rare = { info: { tradeTag: undefined }, category: undefined };

    const search = [available, offline].map((f) =>
      JSON.stringify(builder(mod, 'searchBody')(f, [])),
    );
    const bulk = [online, inLeague].map((f) =>
      JSON.stringify(
        builder(mod, 'bulkBody')(f, { ...rare, info: { tradeTag: 'chaos' } }, ['divine']),
      ),
    );

    expect(search.filter((body) => !body.includes(SECURABLE))).toEqual([]);
    expect(bulk.filter((body) => !body.includes(SECURABLE))).toEqual([]);
    expect(search).toHaveLength(2);
    expect(bulk).toHaveLength(2);
  });

  it('the stored merchant choice is not loaded: createFilters fixes merchantOnly on and the toggles are disabled', () => {
    const filters = readFileSync(
      join(tree, 'renderer/src/web/price-check/filters/create-item-filters.ts'),
      'utf8',
    );
    const toggles = readFileSync(
      join(tree, 'renderer/src/web/price-check/trade/OnlineFilterCore.vue'),
      'utf8',
    );

    expect(filters).toContain('merchantOnly: true, // EW: instant buyout only');
    expect(filters).not.toContain('opts.merchantOnly');
    expect(toggles.match(/<UiToggle[^>]*\bdisabled\b/gu)).toHaveLength(3);
  });
});
