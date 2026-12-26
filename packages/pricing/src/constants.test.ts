// @layer unit. S4 Task 2: every value of the spec's Constants table, and the shapes of the pricing types.
import type {
  ListingId,
  PriceRefusalReason,
  PriceStep,
  QueryId,
  Result,
  Spend,
  Trade2Listing,
  Trade2SearchBody,
  TradeError,
} from '@exile-workbench/contracts';
import { MINIMUM_STEP } from '@exile-workbench/contracts/shown-amount';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  ANCHOR_THIN_MAX_ASKS,
  BAND_HIGH_Q,
  BAND_LOW_Q,
  CLASS_PRIOR,
  EXACT_FALLBACK_SEARCHES,
  EXACT_PAGE_SIZE,
  EXACT_SEARCHES,
  EXALTED_BELOW_CHAOS,
  EXCLUDE_MAX,
  FETCH_LIMIT,
  FRESH_MAX_DAYS,
  MAD_SCALE,
  MARKET_ASK_QUANTILE,
  MAX_REFUSAL_WAIT_MS,
  MAX_SEARCHES,
  MAX_SEARCHES_IDENTITY,
  MIN_COMPARABLES,
  MODIFIED_Z_CUTOFF,
  POPULATION_SWAP_RATIO,
  PRICE_FIXING_DIVERGENCE,
  REFUSALS_WAITED_PER_RUN,
  SOFTEN_FACTOR,
  STEPS_EMPTY,
  STEPS_IDENTITY,
  STEPS_THIN,
  STOP_COMPARABLES,
  STRICT_ANCHOR_RATIO,
  SUBSET_PAGE,
  TARGET_COMPARABLES,
  TIER_WEIGHT,
} from './constants.ts';
import type { ExchangePart, ExchangeRefusal, NinjaView, RateTable } from './ninja/types.ts';
import type {
  Answer,
  Command,
  Poe2TierTable,
  PricingDeps,
  PricingInput,
  PricingRefusal,
  PricingRefusalKind,
  Refused,
  RunContext,
  StatFilter,
  Trade2FetchOutcome,
  Trade2SearchResult,
  TransportFailure,
} from './types.ts';

describe('constants', () => {
  // A decimal with no exact double is pinned by its shortest round-trip text: as exact as `toBe` on the number.
  it('pins every value of the Constants table', () => {
    expect(MAX_SEARCHES).toBe(5);
    expect(MAX_SEARCHES_IDENTITY).toBe(10);
    expect(TARGET_COMPARABLES).toBe(16);
    expect(STOP_COMPARABLES).toBe(8);
    expect(FETCH_LIMIT).toBe(20);
    expect(SUBSET_PAGE).toBe(10);
    expect(STRICT_ANCHOR_RATIO).toBe(2);
    expect(ANCHOR_THIN_MAX_ASKS).toBe(2);
    expect(MIN_COMPARABLES).toBe(5);
    expect(PRICE_FIXING_DIVERGENCE).toBe(2);
    expect(MAD_SCALE).toBe(0.6745);
    expect(MODIFIED_Z_CUTOFF).toBe(3.5);
    expect(BAND_LOW_Q).toBe(0.2);
    expect(BAND_HIGH_Q).toBe(0.6);
    expect(MARKET_ASK_QUANTILE).toBe(0.33);
    expect(FRESH_MAX_DAYS).toBe(2);
    expect(SOFTEN_FACTOR).toBe(0.85);
    expect(STEPS_EMPTY).toStrictEqual([0.5, 0.25]);
    expect(STEPS_THIN).toStrictEqual([0.85, 0.5]);
    expect(STEPS_IDENTITY).toStrictEqual([0.85]);
    expect(POPULATION_SWAP_RATIO).toBe(15);
    expect(CLASS_PRIOR).toStrictEqual([1.2, 1.6, 2.2, 2.8, 3.5, 10]);
    expect(TIER_WEIGHT.t1).toBe(2.5);
    expect(TIER_WEIGHT.t2).toBe(1.8);
    expect(TIER_WEIGHT.t3).toBe(1.3);
    expect(TIER_WEIGHT.otherTier).toBe(1);
    expect(TIER_WEIGHT.untieredImplicit).toBe(2.5);
    expect(TIER_WEIGHT.untiered).toBe(1);
    expect(TIER_WEIGHT.depthDivisor).toBe(8);
    expect(TIER_WEIGHT.depthFactorMin).toBe(0.4);
    expect(TIER_WEIGHT.depthFactorMax).toBe(1);
    expect(Object.keys(TIER_WEIGHT)).toHaveLength(9);
    expect(EXACT_PAGE_SIZE).toBe(10);
    expect(EXACT_SEARCHES).toBe(1);
    expect(EXACT_FALLBACK_SEARCHES).toBe(2);
    expect(EXCLUDE_MAX).toBe(50);
    expect(MAX_REFUSAL_WAIT_MS).toBe(120_000);
    expect(REFUSALS_WAITED_PER_RUN).toBe(1);
    expect(EXALTED_BELOW_CHAOS).toBe(1);
    expect(MINIMUM_STEP).toBe(0.1);
  });

  it('types the seams as the spec writes them, function members as properties', () => {
    expectTypeOf<PricingRefusalKind>().toEqualTypeOf<PriceRefusalReason>();
    expectTypeOf<PricingRefusal['kind']>().toEqualTypeOf<PriceRefusalReason>();
    expectTypeOf<PricingRefusal['retryAfterMs']>().toEqualTypeOf<number | null>();
    expectTypeOf<PricingRefusal['spend']>().toEqualTypeOf<Spend>();
    expectTypeOf<PricingRefusal['steps']>().toEqualTypeOf<readonly PriceStep[]>();
    const refusal = {
      kind: 'budget',
      error: 'the bank refused twice',
      retryAfterMs: 5000,
      spend: { searches: 1, fetches: 0 },
      steps: [],
    } satisfies PricingRefusal;
    expect(Object.keys(refusal)).toStrictEqual(['kind', 'error', 'retryAfterMs', 'spend', 'steps']);

    expectTypeOf<PricingInput['mode']>().toEqualTypeOf<'ladder' | 'exact' | 'exchange'>();
    expectTypeOf<PricingInput['stats']>().toEqualTypeOf<readonly StatFilter[]>();
    expectTypeOf<PricingInput['excludeListingIds']>().toEqualTypeOf<readonly ListingId[]>();
    expectTypeOf<StatFilter['roll']>().toEqualTypeOf<{
      readonly min: number | null;
      readonly looseMin?: number;
      readonly max: number | null;
      readonly dp: boolean;
      readonly tradeInvert: boolean;
      readonly goodness: number | null;
    } | null>();

    expectTypeOf<RunContext['rng']>().toEqualTypeOf<() => string>();
    expectTypeOf<RunContext['rates']>().toEqualTypeOf<RateTable | null>();
    expectTypeOf<RunContext['ninja']>().toEqualTypeOf<NinjaView>();
    expectTypeOf<RunContext['tierTable']>().toEqualTypeOf<Poe2TierTable | null>();

    expectTypeOf<PricingDeps['search']>().parameters.toEqualTypeOf<[string, AbortSignal]>();
    expectTypeOf<PricingDeps['fetch']>().parameters.toEqualTypeOf<
      [QueryId, readonly ListingId[], AbortSignal]
    >();
    expectTypeOf<PricingDeps['delay']>().toEqualTypeOf<
      (ms: number, signal: AbortSignal) => Promise<void>
    >();
    expectTypeOf<PricingDeps['gateMs']>().toEqualTypeOf<(family: 'search' | 'fetch') => number>();
    expectTypeOf<ReturnType<PricingDeps['priceExchange']>>().toEqualTypeOf<
      Result<ExchangePart, ExchangeRefusal>
    >();
    expectTypeOf<PricingDeps['onPage']>().toEqualTypeOf<
      (listings: readonly Trade2Listing[]) => void
    >();
    expectTypeOf<PricingDeps['onStep']>().toEqualTypeOf<(step: PriceStep) => void>();

    expectTypeOf<Extract<Command, { kind: 'search' }>['body']>().toEqualTypeOf<Trade2SearchBody>();
    expectTypeOf<Extract<Command, { kind: 'search' }>['text']>().toEqualTypeOf<string>();
    expectTypeOf<Extract<Command, { kind: 'fetch' }>['ids']>().toEqualTypeOf<
      readonly ListingId[]
    >();
    expectTypeOf<Answer>().toEqualTypeOf<
      Result<Trade2SearchResult | Trade2FetchOutcome, TradeError | Refused | TransportFailure>
    >();
    expectTypeOf<Trade2SearchResult['body']>().toEqualTypeOf<string>();
    expectTypeOf<Trade2FetchOutcome['error']>().toEqualTypeOf<
      TradeError | Refused | TransportFailure | null
    >();
    expectTypeOf<Refused['reason']>().toEqualTypeOf<
      'budget' | 'stopped' | 'not-securable' | 'invalid-input' | 'no-session' | 'archive-down'
    >();
    expectTypeOf<TransportFailure['cause']>().toEqualTypeOf<
      | 'network'
      | 'timeout'
      | 'aborted'
      | 'too-large'
      | 'challenge'
      | 'http'
      | 'shape'
      | 'one-sender'
    >();
  });
});
