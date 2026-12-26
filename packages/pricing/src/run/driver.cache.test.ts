// @layer unit. S4 R3 (AC4): `runPricing` answers a body text or an id list the run already asked from the run's
// caches, so deps see each once and the spend counts each once.
import { LeagueIdSchema, QueryIdSchema, type PriceRun } from '@exile-workbench/contracts';
import { describe, expect, it, vi } from 'vitest';
import { inputOf, listingOf, ratesOf } from '../testing/market.ts';
import type { PricingDeps, RunContext, StatFilter } from '../types.ts';
import { runPricing } from './driver.ts';

const NOW_MS = 1_789_732_800_000;
const FRESH = new Date(NOW_MS).toISOString();

// `pseudo.` ids with no pseudo tables: the count oracle skips fill<2 at no spend (S13 R30), so the caches alone count.
// NaN mins: every dial rung "moves" a NaN min (R14) and so asks rung 0's body text again.
const NAN_STATS: StatFilter[] = Array.from({ length: 5 }, (_, n) => ({
  tradeIds: [`pseudo.stat_${String(n)}`],
  text: `text of explicit.stat_${String(n)}`,
  statRef: `+# to explicit.stat_${String(n)}`,
  tag: 'explicit',
  roll: { min: Number.NaN, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [null],
  hidden: false,
  disabled: false,
}));

// Rung 0 and its two dial rungs at 0, then two drops answering the same 12 ids (7 strangers, short of the
// quorum): the second drop asks the first one's id list again.
const TOTALS = [0, 12, 12] as const;
const POOL = Array.from({ length: 12 }, (_, k) =>
  listingOf({
    id: `x${String(k)}`,
    amount: 100 + k,
    currency: 'chaos',
    indexed: FRESH,
    account: k >= 7 ? 'Me#1' : 'Seller#2',
  }),
);

const ctxOf = (): RunContext => ({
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
  ownAccounts: ['Me#1'],
  nowMs: NOW_MS,
  storeWritable: true,
});

const depsOf = (): PricingDeps & {
  readonly search: ReturnType<typeof vi.fn<PricingDeps['search']>>;
  readonly fetch: ReturnType<typeof vi.fn<PricingDeps['fetch']>>;
} => {
  const searched = { n: 0 };
  const pool = new Map(POOL.map((listing) => [listing.id, listing]));
  return {
    search: vi.fn<PricingDeps['search']>(async (text) => {
      searched.n += 1;
      const total = TOTALS[searched.n - 1] ?? 0;
      const result = POOL.slice(0, total).map((listing) => listing.id);
      const answer = { id: QueryIdSchema.parse(`q${String(searched.n)}`), result, total };
      return Promise.resolve({
        ok: true,
        value: { answer, body: text, archived: null, recordId: null },
      });
    }),
    fetch: vi.fn<PricingDeps['fetch']>(async (_queryId, ids) => {
      const listings = ids.flatMap((id) => pool.get(id) ?? []);
      const outcome = {
        listings,
        missing: [],
        unasked: [],
        complete: true,
        error: null,
        warnings: [],
        archived: [],
      };
      return Promise.resolve({ ok: true, value: outcome });
    }),
    delay: vi.fn<PricingDeps['delay']>(async () => Promise.resolve()),
    gateMs: () => 1000,
    priceExchange: () => {
      throw new Error('a ladder run never prices an exchange line');
    },
    onPage: () => undefined,
    onStep: () => undefined,
    signal: new AbortController().signal,
  };
};

const runOf = (ran: Awaited<ReturnType<typeof runPricing>>): PriceRun => {
  if (!ran.ok) {
    throw new Error(`the run refused: ${ran.error.kind}`);
  }
  return ran.value;
};

describe('runPricing run caches', () => {
  it('a body the walk asks twice and an id list it fetches twice reach deps.search and deps.fetch once each and count once', async () => {
    const deps = depsOf();
    const run = runOf(await runPricing(inputOf(NAN_STATS), ctxOf(), deps));
    // The dial lowered (NaN) mins twice, yet no soften rung reached the tape or deps: both were cache hits.
    expect([run.soften?.step, run.loweredMins]).toStrictEqual([1, true]);
    expect(run.steps.map((step) => step.kind)).toStrictEqual(['rung0', 'drop', 'drop']);
    const texts = deps.search.mock.calls.map(([text]) => text);
    expect(new Set(texts).size).toBe(3);
    // Both drop rungs answered the same 12 ids: the second rung's page came from the cache.
    expect([run.status, run.queryId, run.listings.length]).toStrictEqual(['ok', 'q3', 7]);
    expect(deps.fetch.mock.calls.map(([queryId, ids]) => [queryId, ids.length])).toStrictEqual([
      ['q2', 12],
    ]);
    expect(run.spend).toStrictEqual({ searches: 3, fetches: 1 });
  });
});
