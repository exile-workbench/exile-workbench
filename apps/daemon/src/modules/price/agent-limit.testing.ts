// Test kit of the agent ask's search limit (S42 AC59): the registered price module over a PoE2 site that makes S4 walk its
// whole identity budget and then sweep a currency. Test code only: nothing in the module imports it.
import {
  CurrencyIdSchema,
  ListingIdSchema,
  QueryIdSchema,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import type { PricingInput } from '@exile-workbench/pricing';
import type { Trade2Client } from '@exile-workbench/trade';
import { archivedRates, ninjaWith } from '../../ladder-ask.testing.ts';
import { basePeers, storeWith, testModuleContext } from '../../module-context.testing.ts';
import { countingTrade2, health, memoryStore } from './ask-testing.ts';
import { priceModule } from './index.ts';
import { gameDataOf, LEAGUES, NOW_MS } from './recorded-market.testing.ts';

const unused = (): never => {
  throw new Error('not used');
};

/** Six implicit lines: S4 never drops an identity line, so the run's own budget is 10 searches and the sweeps. */
const STATS = [1, 2, 3, 4, 5, 6].map((n) => ({
  tradeIds: [`implicit.stat_${String(n)}`],
  text: `line ${String(n)}`,
  statRef: `line ${String(n)}`,
  tag: 'implicit',
  roll: { min: 80, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [null],
  hidden: false,
  disabled: false,
})) satisfies PricingInput['stats'];

const listingsOf = (prefix: string, count: number, currency: string): readonly Trade2Listing[] =>
  Array.from({ length: count }, (_, at) => ({
    id: ListingIdSchema.parse(`${prefix}${String(at)}`),
    listing: { price: { type: '~price', amount: 1, currency: CurrencyIdSchema.parse(currency) } },
    item: {},
  }));

/** Nothing on the first `empty` searches, then a page of 1 chaos asks with cheaper exalted ones past its end (S4 R48). */
const siteOf = (empty: number) => {
  const sent: ('search' | 'sweep')[] = [];
  const full = [...listingsOf('c', 60, 'chaos'), ...listingsOf('e', 40, 'exalted')];
  const client: Trade2Client = {
    ...countingTrade2().client,
    search: async ({ body }) => {
      const currency = /"option":"(exalted|divine|chaos)"/u.exec(body)?.[1];
      sent.push(currency === undefined ? 'search' : 'sweep');
      const page = sent.length > empty ? full : [];
      const found = page.filter(
        ({ listing }) => currency === undefined || String(listing.price?.currency) === currency,
      );
      const id = QueryIdSchema.parse(`q${String(sent.length)}`);
      const answer = {
        ...(found.length === 0 ? {} : { id }),
        result: found.map((l) => l.id),
        total: found.length,
      };
      const value = { answer, body, archived: null, recordId: null };
      return Promise.resolve({ ok: true, value, archived: null });
    },
    fetch: async ({ ids }) => {
      const listings = full.filter((l) => ids.includes(l.id));
      const outcome = { listings, missing: [], unasked: [], complete: true, error: null };
      const value = { ...outcome, warnings: [], archived: [] };
      return Promise.resolve({ ok: true, value, archived: null });
    },
  };
  return { client, sent };
};

const ninjaPeer = () => ninjaWith(archivedRates(NOW_MS, { chaos: 1, divine: 60, exalted: 0.27 }));

/** The first line as a small whole roll: an empty search at the roll itself has one retry of its own (S4 R13). */
const heldStats = (): PricingInput['stats'] =>
  STATS.map((stat, n) => (n === 0 ? { ...stat, roll: { ...stat.roll, looseMin: 79 } } : stat));

/**
 * The module's `agentPrice` asked for that item, with or without a limit, and the rows it wrote. `held`: its first line is a
 * held roll, and its retry is one more search the site answers with nothing.
 */
export const limitedPricer = async ({ held }: { readonly held: boolean } = { held: false }) => {
  const { client, sent } = siteOf(held ? 4 : 3);
  const { rows, pricing } = memoryStore({ readFails: false, nowMs: NOW_MS });
  const archive = { append: unused, appendAnswer: unused, appendLine: unused };
  const started = await priceModule.start(
    testModuleContext('price', {
      status: { fail: () => undefined, off: () => undefined },
      gameData: { ok: true, value: gameDataOf('poe2', held ? heldStats() : STATS) },
      poe2League: () => LEAGUES.poe2,
      store: {
        ...storeWith({ ...archive, writable: unused, read: unused }),
        pricing: { ...pricing, checksByIds: unused, recordMarketWatchRun: unused },
        health: health({ writable: true, nowMs: NOW_MS }),
      },
      peers: { ...basePeers(), trade2: client, ninja: ninjaPeer() },
    }),
    {},
  );
  const agentPrice = started.provides?.agentPrice;
  if (agentPrice === undefined) {
    throw new Error('the price module provides no agentPrice');
  }
  const ask = async (maxSearches?: number) => {
    const before = sent.length;
    const answered = await agentPrice(
      {
        game: 'poe2',
        league: LEAGUES.poe2,
        form: { kind: 'itemText', itemText: 'Rarity: Rare' },
        maxAgeMinutes: 60,
        excludeListingIds: [],
        ...(maxSearches === undefined ? {} : { maxSearches }),
      },
      new AbortController().signal,
    );
    if (!answered.ok) {
      throw new Error(answered.error.error);
    }
    const { spend, cached } = answered.value;
    return { sent: sent.slice(before), searches: spend.searches, cached };
  };
  return { ask, rows };
};
