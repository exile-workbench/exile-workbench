// @layer unit. S13 AC32, P4: the oracle's page reaches onPage once and never the run's price, query or listings.
import { QueryIdSchema, type PriceRun, type Trade2Listing } from '@exile-workbench/contracts';
import { describe, expect, it, vi } from 'vitest';
import { runPricing } from '../run/driver.ts';
import { contextOf, inputOf, listingOf } from '../testing/market.ts';
import type { PricingDeps, RunContext, StatFilter } from '../types.ts';

const NOW_MS = 1_789_732_800_000;
const FRESH = new Date(NOW_MS).toISOString();

const STATS: StatFilter[] = [20, 30, 60, 40].map((min, n) => ({
  tradeIds: [`explicit.stat_${String(n)}`],
  text: `text of explicit.stat_${String(n)}`,
  statRef: `+# to explicit.stat_${String(n)}`,
  tag: 'explicit',
  roll: { min, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [null],
  hidden: false,
  disabled: false,
}));

const poolOf = (prefix: string, count: number): Trade2Listing[] =>
  Array.from({ length: count }, (_, k) =>
    listingOf({
      id: `${prefix}${String(k)}`,
      amount: 100 + k,
      currency: 'chaos',
      indexed: FRESH,
      account: `Seller#${prefix}${String(k)}`,
    }),
  );

// The ordinary searches answer 3 comparables, the oracle's count body 12 listings no other search names.
const COMPARABLES = poolOf('c', 3);
const ORACLE_PAGE = poolOf('o', 12);

const ctxOf = (): RunContext => contextOf({ ownAccounts: [], nowMs: NOW_MS });

const depsOf = () => {
  const pool = new Map([...COMPARABLES, ...ORACLE_PAGE].map((listing) => [listing.id, listing]));
  let searches = 0;
  const onPage = vi.fn<PricingDeps['onPage']>();
  const deps: PricingDeps = {
    search: async (text) => {
      searches += 1;
      const oracle = text.includes('"type":"count"');
      const page = oracle ? ORACLE_PAGE : COMPARABLES;
      const id = QueryIdSchema.parse(`${oracle ? 'oracle' : 'q'}${String(searches)}`);
      const answer = { id, result: page.map((listing) => listing.id), total: page.length };
      return Promise.resolve({
        ok: true,
        value: { answer, body: text, archived: null, recordId: null },
      });
    },
    fetch: async (_queryId, ids) => {
      const listings = ids.flatMap((id) => pool.get(id) ?? []);
      return Promise.resolve({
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
      });
    },
    delay: async () => Promise.resolve(),
    gateMs: () => 1000,
    priceExchange: () => {
      throw new Error('a ladder run never prices an exchange line');
    },
    onPage,
    onStep: () => undefined,
    signal: new AbortController().signal,
  };
  return { deps, onPage };
};

const runOf = (ran: Awaited<ReturnType<typeof runPricing>>): PriceRun => {
  if (!ran.ok) {
    throw new Error(`the run refused: ${ran.error.kind}`);
  }
  return ran.value;
};

const isOracleId = (id: string): boolean => id.startsWith('o');

describe('oracle in a run', () => {
  it("runPricing over a scripted market with an onPage spy hands the oracle's page to onPage once, the run's queryBody, queryId and totalMatching are the ordinary held rung's, and no listing id of the oracle page appears in the run's listings or outliers", async () => {
    const { deps, onPage } = depsOf();
    const run = runOf(await runPricing(inputOf(STATS), ctxOf(), deps));

    expect(run.steps.filter((step) => step.kind === 'oracle')).toHaveLength(1);
    expect(run.countOracle).toMatchObject({ guess: 'explicit.stat_0', spent: 1, page: 10 });
    const oraclePages = onPage.mock.calls.filter(([listings]) =>
      listings.some((listing) => isOracleId(listing.id)),
    );
    expect(oraclePages.map(([listings]) => listings.map((listing) => listing.id))).toStrictEqual([
      ORACLE_PAGE.slice(0, 10).map((listing) => listing.id),
    ]);
    expect(run.queryId?.startsWith('q')).toBe(true);
    expect(JSON.stringify(run.queryBody)).not.toContain('"type":"count"');
    expect(run.totalMatching).toBe(COMPARABLES.length);
    const shown = [...run.listings, ...run.outliers].map((listing) => listing.id);
    expect(shown.filter(isOracleId)).toStrictEqual([]);
  });
});
