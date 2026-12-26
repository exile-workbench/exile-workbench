// Test support: fast-check arbitraries for the walk's stat sets and scripted markets (S4 Testing: a fixed seed,
// printed by fast-check in the failure message).
import fc from 'fast-check';
import type { Refused, StatFilter } from '../types.ts';
import { listingOf, type Market } from './market.ts';

/** The one seed every S4 property test runs on: `fc.assert(..., { seed: PROPERTY_SEED })`. */
export const PROPERTY_SEED = 28_102_026;

// Property rows `buildQuery` ports with a min and a max and no option (`query/stat-rows.ts`).
const PROPERTY_IDS = [
  'item.armour',
  'item.evasion_rating',
  'item.energy_shield',
  'item.block',
  'item.spirit',
  'item.crit',
  'item.aps',
] as const;

const mostly = <T>(common: T, rare: T): fc.Arbitrary<T> =>
  fc.oneof(
    { arbitrary: fc.constant(common), weight: 4 },
    { arbitrary: fc.constant(rare), weight: 1 },
  );

const arbEnd = (): fc.Arbitrary<number | null> =>
  fc.option(fc.integer({ min: -50, max: 200 }), { nil: null });

const arbRoll = (): fc.Arbitrary<NonNullable<StatFilter['roll']>> =>
  fc.record({
    min: arbEnd(),
    max: arbEnd(),
    dp: fc.boolean(),
    tradeInvert: fc.boolean(),
    goodness: fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: null }),
  });

const arbRow = () =>
  fc.record({
    domain: fc.oneof(
      { arbitrary: fc.constant('explicit'), weight: 4 },
      { arbitrary: fc.constantFrom('implicit', 'fractured', 'enchant'), weight: 1 },
    ),
    idCount: fc.integer({ min: 0, max: 8 }),
    property: fc.option(fc.constantFrom(...PROPERTY_IDS), { nil: null, freq: 4 }),
    roll: fc.option(arbRoll(), { nil: null, freq: 5 }),
    fallbackRoll: arbRoll(),
    option: fc.option(fc.integer({ min: 1, max: 4 }), { nil: null, freq: 3 }),
    sourceTiers: fc.array(fc.option(fc.integer({ min: 1, max: 10 }), { nil: null }), {
      maxLength: 3,
    }),
    hidden: mostly(false, true),
    disabled: mostly(false, true),
  });

type Row = typeof arbRow extends () => fc.Arbitrary<infer T> ? T : never;

// Stat i's ids are its own (`<domain>.stat_<i>_<j>`), so two stats never share a trade id.
const statOf = (row: Row, i: number): StatFilter => {
  const base = {
    text: `stat ${String(i)}`,
    statRef: `stat ${String(i)}`,
    sourceTiers: row.sourceTiers,
    hidden: row.hidden,
    disabled: row.disabled,
  };
  if (row.property !== null) {
    // A property row always has a roll and never an option, or the builder refuses it.
    return {
      ...base,
      tradeIds: [row.property],
      tag: 'property',
      roll: row.roll ?? row.fallbackRoll,
      option: null,
    };
  }
  return {
    ...base,
    tradeIds: Array.from(
      { length: row.idCount },
      (_, j) => `${row.domain}.stat_${String(i)}_${String(j)}`,
    ),
    tag: row.domain,
    roll: row.roll,
    option: row.option,
  };
};

/**
 * A stat set `buildQuery` can write: ordinary stats of 0..8 ids (several make a `count` group), inverted rolls,
 * open ends, option values, property rows, some hidden or disabled, some identity (`implicit.`, `fractured.`).
 */
export const arbStatSet = (
  size: { readonly minLength?: number; readonly maxLength?: number } = {},
): fc.Arbitrary<StatFilter[]> =>
  fc
    .array(arbRow(), { minLength: size.minLength ?? 0, maxLength: size.maxLength ?? 8 })
    .map((rows) => rows.map((row, i) => statOf(row, i)));

const arbRefusal = (): fc.Arbitrary<Refused> =>
  fc.record({
    kind: fc.constant('refused'),
    reason: fc.constant('budget'),
    retryAfterMs: fc.constantFrom(1000, 30_000, 120_000, 120_001),
    detail: fc.constant('scripted refusal'),
  });

const arbAsk = () =>
  fc.record({
    amount: fc.integer({ min: 1, max: 1000 }),
    currency: fc.constantFrom('chaos', 'divine', 'exalted'),
    indexed: fc.constantFrom('2026-10-27T12:00:00Z', '2026-10-01T12:00:00Z'),
  });

/** A script of 1..12 search answers, totals 0..10000 with bank refusals inserted, over 0..20 listings. */
export const arbMarket = (): fc.Arbitrary<Market> =>
  fc.record({
    script: fc.array(
      fc.oneof(
        { arbitrary: fc.integer({ min: 0, max: 10_000 }), weight: 5 },
        { arbitrary: arbRefusal(), weight: 1 },
      ),
      { minLength: 1, maxLength: 12 },
    ),
    listings: fc
      .array(arbAsk(), { maxLength: 20 })
      .map((asks) => asks.map((ask, i) => listingOf({ ...ask, id: `l${String(i)}` }))),
  });
