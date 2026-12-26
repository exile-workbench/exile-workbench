// @layer unit. S13 R23, AC25 (driver): `runPricing` with an unreadable liquidity read ranks by the prior and the walk's
// own `assembleRun` call adds R23's warning.
import {
  LeagueIdSchema,
  ListingIdSchema,
  QueryIdSchema,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { runPricing } from '../run/driver.ts';
import { inputOf, listingOf, ratesOf } from '../testing/market.ts';
import type { PricingDeps, RunContext, StatFilter } from '../types.ts';

const NOW_MS = 1_789_732_800_000;
const FRESH = new Date(NOW_MS).toISOString();

const STATS: StatFilter[] = [1, 2, 3].map((n) => ({
  tradeIds: [`explicit.stat_${String(n)}`],
  text: `text of ${String(n)}`,
  statRef: `+# to line ${String(n)}`,
  tag: 'explicit',
  roll: { min: 10, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [null],
  hidden: false,
  disabled: false,
}));

const ctx = {
  rates: ratesOf({ divine: 200, exalted: 2 }),
  ninja: {
    kind: 'missing',
    league: LeagueIdSchema.parse('Standard'),
    reason: 'disabled',
    fill: 'idle',
    fillWaitMs: null,
    storeReason: null,
  },
  rng: () => 'a'.repeat(32),
  tierTable: null,
  ownAccounts: [],
  nowMs: NOW_MS,
  storeWritable: true,
  // The learned rows that would reorder the run are unreadable: every stat ranks by the prior.
  liquidity: null,
  liquidityError: 'store.read',
} as const satisfies RunContext;

const poolOf = (): Map<string, Trade2Listing> =>
  new Map<string, Trade2Listing>(
    Array.from({ length: 30 }, (_, k) => {
      const id = ListingIdSchema.parse(`l${String(k)}`);
      return [
        id,
        listingOf({ id, amount: 100 + k, currency: 'chaos', indexed: FRESH, account: 'Seller#2' }),
      ];
    }),
  );

const depsOf = (pool: Map<string, Trade2Listing>): PricingDeps => ({
  search: async (text) => {
    await Promise.resolve();
    const ids = [...pool.keys()].map((id) => ListingIdSchema.parse(id));
    return {
      ok: true,
      value: {
        answer: { id: QueryIdSchema.parse('q1'), result: ids, total: ids.length },
        body: text,
        archived: null,
        recordId: null,
      },
    };
  },
  fetch: async (_queryId, ids) => {
    await Promise.resolve();
    const listings = ids.flatMap((id) => pool.get(id) ?? []);
    return {
      ok: true,
      value: {
        listings,
        missing: [],
        unasked: [],
        complete: true,
        error: null,
        warnings: [],
        archived: [],
      },
    };
  },
  delay: async () => {
    await Promise.resolve();
  },
  gateMs: () => 1000,
  priceExchange: () => {
    throw new Error('a ladder run never prices an exchange line');
  },
  onPage: () => undefined,
  onStep: () => undefined,
  signal: new AbortController().signal,
});

describe('unreadable liquidity', () => {
  it("runPricing with liquidity null and liquidityError store.read answers a run whose preview rows are all prior and whose warnings hold saved sales data could not be read (store.read): which modifiers matter most is a general guess, through the walk's own assembleRun call", async () => {
    const ran = await runPricing(inputOf(STATS), ctx, depsOf(poolOf()));
    if (!ran.ok) {
      throw new Error(`the run refused: ${ran.error.kind}`);
    }

    expect(ran.value.dropOrderPreview.map((row) => row.source)).toStrictEqual([
      'prior',
      'prior',
      'prior',
    ]);
    expect(ran.value.warnings).toContain(
      'saved sales data could not be read (store.read): which modifiers matter most is a general guess',
    );
  });
});
