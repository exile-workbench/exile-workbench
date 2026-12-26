// @layer module. The PoE1 request builder over the APT bundle: a fixture rung's body text and
// the text the replay of its stored queryBody sends are byte-equal, and the body holds status.option securable.
import { beforeAll, describe, expect, it } from 'vitest';
import { LeagueIdSchema, QueryIdSchema } from '@exile-workbench/contracts';
import { sendReplay, type PricingInput } from '@exile-workbench/pricing';
import type { AptCore } from '../apt/core.ts';
import { ee2Parse } from '../ee2/parse.ts';
import { pricingFilters, searchFiltersOf } from '../rung0/search-filters.ts';
import { itemText, loadAptCore } from './apt-core.testkit.ts';
import { poe1PresetInput } from './preset-input.ts';
import { createPoe1RequestBuilder } from './request-builder.ts';

const LEAGUE = LeagueIdSchema.parse('Mercenaries');
const TRADE = { collapse: 'api', currency: null, listed: null } as const;

/** A ladder input of one fixture, its filters as the overlay narrows them with the pricing run's identified state. */
const ladderInput = (core: AptCore, name: string): PricingInput => {
  const parsed = ee2Parse(core, itemText(name));
  if (!parsed.ok) {
    throw new Error(`${name}: ${parsed.error}`);
  }
  const preset = poe1PresetInput(core, { item: parsed.value, trade: TRADE, league: LEAGUE });
  if (!preset.ok) {
    throw new Error(`${name}: ${preset.error}`);
  }
  return {
    game: 'poe1',
    league: LEAGUE,
    mode: 'ladder',
    fallbackWithoutStats: false,
    item: {
      rarity: 'Rare',
      category: null,
      itemClass: null,
      name: null,
      baseType: null,
      stackSize: null,
    },
    filters: searchFiltersOf(pricingFilters(preset.value.aptFilters)),
    trade: TRADE,
    stats: preset.value.stats,
    excludeListingIds: [],
    exchange: null,
    aptFilters: preset.value.aptFilters,
  };
};

describe('PoE1 request builder', () => {
  let core: AptCore | null = null;
  beforeAll(async () => {
    core = await loadAptCore();
  }, 120_000);

  it('a fixture rung body and the replay of its stored queryBody are byte-equal text and hold status.option securable', async () => {
    if (core === null) {
      throw new Error('no APT core');
    }
    const input = ladderInput(core, '11-rare');
    const built = createPoe1RequestBuilder(core)(input, input.stats);
    if (!built.ok) {
      throw new Error(built.error.error);
    }
    const sent: string[] = [];
    const pricing = { game: 'poe1', nowMs: 0, rates: null, ownAccounts: [] } as const;
    const replayed = await sendReplay(built.value.text, pricing, {
      search: async (text) => {
        sent.push(text);
        return Promise.resolve({
          ok: true,
          value: {
            answer: { id: QueryIdSchema.parse('q1'), result: [], total: 0 },
            body: text,
            archived: null,
            recordId: null,
          },
        });
      },
      fetch: async () => Promise.reject(new Error('no fetch for an empty page')),
      delay: async () => Promise.resolve(),
      gateMs: () => 0,
      signal: new AbortController().signal,
    });
    expect([
      replayed.ok,
      sent,
      built.value.body.query.status.option,
      built.value.text.includes('"identified":{"option":"true"}'),
      input.stats.length > 0,
    ]).toEqual([true, [built.value.text], 'securable', true, true]);
  });
});
