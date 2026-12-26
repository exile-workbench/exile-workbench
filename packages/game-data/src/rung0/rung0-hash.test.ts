// @layer unit. S6 R20, AC18: rung0Hash is X37's sha256 over the canonical JSON, blind to key order, not to stat order or trade options.
import { createHash } from 'node:crypto';
import { CurrencyIdSchema, LeagueIdSchema, ListingIdSchema } from '@exile-workbench/contracts';
import type { PricingInput } from '@exile-workbench/pricing';
import { describe, expect, it } from 'vitest';
import { rung0Hash } from './rung0-hash.ts';

type Stat = PricingInput['stats'][number];

const stat = (id: string): Stat => ({
  tradeIds: [`explicit.${id}`],
  text: `text ${id}`,
  statRef: `ref ${id}`,
  tag: 'explicit',
  roll: { min: 10, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [1],
  hidden: false,
  disabled: false,
});

/** The same text built into an input: a fresh object graph on every call. */
const inputOf = (stats: readonly Stat[], trade?: PricingInput['trade']): PricingInput => ({
  game: 'poe2',
  league: LeagueIdSchema.parse('Standard'),
  mode: 'ladder',
  fallbackWithoutStats: false,
  item: {
    rarity: 'Rare',
    category: 'Ring',
    itemClass: null,
    name: null,
    baseType: 'Topaz Ring',
    stackSize: null,
  },
  filters: {
    searchExact: {
      name: null,
      nameTrade: null,
      baseType: 'Topaz Ring',
      baseTypeTrade: 'Topaz Ring',
      category: null,
      disabled: false,
    },
    searchRelaxed: null,
    rarity: 'nonunique',
    itemLevel: { value: 82, max: null, disabled: true },
    quality: null,
    augmentSockets: null,
    mapTier: null,
    unidentified: { value: false, disabled: false },
    corrupted: { value: false, exact: false },
    mirrored: null,
    fractured: null,
  },
  trade: trade ?? { collapse: 'app', currency: null, listed: null },
  stats,
  excludeListingIds: [],
  exchange: null,
});

/** The same stat with its keys and its roll's keys in reverse order. */
const reversedKeys = (s: Stat): Stat => ({
  disabled: s.disabled,
  hidden: s.hidden,
  sourceTiers: s.sourceTiers,
  option: s.option,
  roll:
    s.roll === null
      ? null
      : {
          goodness: s.roll.goodness,
          tradeInvert: s.roll.tradeInvert,
          dp: s.roll.dp,
          max: s.roll.max,
          min: s.roll.min,
        },
  tag: s.tag,
  statRef: s.statRef,
  text: s.text,
  tradeIds: s.tradeIds,
});

describe('rung0Hash', () => {
  it('the same text built twice and with reordered object keys hash equal, two swapped stats differ, and a changed price.trade.collapse differs', () => {
    const stats = [stat('a'), stat('b'), stat('c')];
    const once = rung0Hash(inputOf(stats));

    expect(rung0Hash(inputOf([stat('a'), stat('b'), stat('c')]))).toBe(once);
    expect(rung0Hash(inputOf(stats.map(reversedKeys)))).toBe(once);
    expect(rung0Hash(inputOf([stat('b'), stat('a'), stat('c')]))).not.toBe(once);
    expect(rung0Hash(inputOf(stats, { collapse: 'api', currency: null, listed: null }))).not.toBe(
      once,
    );
  });

  it('is the lower-case hex sha256 of the sorted-key JSON of v, league, mode, filters, stats, trade and exchange', () => {
    const input = inputOf([]);
    const json =
      `{"exchange":null,"filters":${sortedFilters},"league":"Standard","mode":"ladder",` +
      `"stats":[],"trade":{"collapse":"app","currency":null,"listed":null},"v":1}`;
    expect(rung0Hash(input)).toBe(createHash('sha256').update(json, 'utf8').digest('hex'));
    expect(
      rung0Hash({
        ...input,
        excludeListingIds: [ListingIdSchema.parse('x')],
        fallbackWithoutStats: true,
      }),
    ).toBe(rung0Hash(input));
  });

  // Review W3: computed with origin/main b4953868's rung0-hash.ts over this very input; a partial's `ignored`
  // member must leave every full item's hash, and so every stored cache row's key, as it was.
  it("a full item's hash equals the one main computed, and the same item with ignored lines hashes apart", () => {
    const input = inputOf([stat('a'), stat('b')]);

    expect(rung0Hash(input)).toBe(
      'f02d23d8a06c10b443016f3f9ef7898c61892aefc572cafac56b5c7a36c9917b',
    );
    expect(rung0Hash(input, [])).toBe(rung0Hash(input));
    expect(rung0Hash(input, ['line not searched'])).not.toBe(rung0Hash(input));
  });

  it('an exchange input hashes with stats empty and its exchange record', () => {
    const exchange = {
      refName: 'Orb of Alchemy',
      tradeTag: CurrencyIdSchema.parse('alch'),
      stackSize: 3,
    };
    const input: PricingInput = { ...inputOf([]), mode: 'exchange', exchange };
    expect(rung0Hash({ ...input, stats: [stat('a')] })).toBe(rung0Hash(input));
    expect(rung0Hash({ ...input, exchange: { ...exchange, stackSize: 4 } })).not.toBe(
      rung0Hash(input),
    );
  });
});

const sortedFilters =
  '{"augmentSockets":null,"corrupted":{"exact":false,"value":false},"fractured":null,' +
  '"itemLevel":{"disabled":true,"max":null,"value":82},"mapTier":null,"mirrored":null,"quality":null,' +
  '"rarity":"nonunique","searchExact":{"baseType":"Topaz Ring","baseTypeTrade":"Topaz Ring",' +
  '"category":null,"disabled":false,"name":null,"nameTrade":null},"searchRelaxed":null,' +
  '"unidentified":{"disabled":false,"value":false}}';
