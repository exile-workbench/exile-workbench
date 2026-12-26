// @layer unit. S4 Task 8 (R4, R5, R6 / AC5, AC6): the whole search body and its canonical text.
import { LeagueIdSchema, type Trade2SearchBody } from '@exile-workbench/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { loadD35 } from '../testing/old-pricer/d35.ts';
import type { PricingInput, StatFilter } from '../types.ts';
import { buildQuery } from './build-query.ts';

const SEED = 8_282_026;

const ring = (stats: readonly StatFilter[]): PricingInput => ({
  game: 'poe2',
  league: LeagueIdSchema.parse('Standard'),
  mode: 'ladder',
  fallbackWithoutStats: false,
  item: {
    rarity: 'Rare',
    category: 'Ring',
    itemClass: 'Rings',
    name: null,
    baseType: 'Ruby Ring',
    stackSize: null,
  },
  filters: {
    searchExact: {
      name: null,
      nameTrade: null,
      baseType: null,
      baseTypeTrade: null,
      category: 'Ring',
      disabled: false,
    },
    searchRelaxed: null,
    rarity: 'nonunique',
    itemLevel: null,
    quality: null,
    augmentSockets: null,
    mapTier: null,
    unidentified: { value: false, disabled: false },
    corrupted: { value: false, exact: false },
    mirrored: null,
    fractured: null,
  },
  trade: { collapse: 'api', currency: null, listed: null },
  stats,
  excludeListingIds: [],
  exchange: null,
});

type StatSpec = {
  readonly tradeIds: readonly string[];
  readonly min: number | null;
  readonly max: number | null;
  readonly tradeInvert: boolean;
  readonly option: number | null;
  readonly hidden: boolean;
  readonly disabled: boolean;
};

const statOf = (spec: StatSpec): StatFilter => ({
  tradeIds: spec.tradeIds,
  text: 'a stat',
  statRef: 'a stat',
  tag: 'explicit',
  roll: {
    min: spec.min,
    max: spec.max,
    dp: false,
    tradeInvert: spec.tradeInvert,
    goodness: null,
  },
  option: spec.option,
  sourceTiers: [],
  hidden: spec.hidden,
  disabled: spec.disabled,
});

const PROPERTY_IDS = ['item.armour', 'item.evasion_rating', 'item.spirit', 'item.crit'] as const;

// Stat i's ordinary ids are unique to it (`explicit.stat_<i>_<j>`), so a hidden stat's ids appear nowhere.
const arbSpecs = (): fc.Arbitrary<StatSpec[]> =>
  fc
    .array(
      fc.record({
        idCount: fc.integer({ min: 0, max: 8 }),
        property: fc.option(fc.constantFrom(...PROPERTY_IDS), { nil: null }),
        min: fc.option(fc.integer({ min: -50, max: 200 }), { nil: null }),
        max: fc.option(fc.integer({ min: -50, max: 200 }), { nil: null }),
        tradeInvert: fc.boolean(),
        option: fc.option(fc.integer({ min: 1, max: 4 }), { nil: null }),
        hidden: fc.boolean(),
        disabled: fc.boolean(),
      }),
      { maxLength: 6 },
    )
    .map((rows) =>
      rows.map(({ idCount, property, ...rest }, i) => ({
        ...rest,
        tradeIds:
          property === null
            ? Array.from({ length: idCount }, (_, j) => `explicit.stat_${String(i)}_${String(j)}`)
            : [property],
      })),
    );

const bodyOf = (input: PricingInput): { body: Trade2SearchBody; text: string } => {
  const result = buildQuery(input, input.stats);
  if (!result.ok) {
    throw new Error(result.error.error);
  }
  return result.value;
};

// `getMinMax`: an inverted roll swaps and negates its ends, an open end is left out; min written first.
const expectedValue = (spec: StatSpec): Record<string, number> => {
  const sign = spec.tradeInvert ? -1 : 1;
  const [low, high] = spec.tradeInvert ? [spec.max, spec.min] : [spec.min, spec.max];
  return {
    ...(low === null ? {} : { min: low * sign }),
    ...(high === null ? {} : { max: high * sign }),
  };
};

const R4_QUERY_ORDER = ['status', 'stats', 'filters', 'name', 'type'] as const;
// The ring writes no rune sockets or tier, so a property row's groups come after the misc flags.
const R4_GROUP_ORDER = [
  'trade_filters',
  'type_filters',
  'misc_filters',
  'equipment_filters',
] as const;

const inOrder = (keys: readonly string[], order: readonly string[]): boolean =>
  keys.every((key) => order.includes(key)) &&
  keys.join(',') === order.filter((key) => keys.includes(key)).join(',');

type Entry = { readonly id: string; readonly value: unknown };

const isEntry = (x: unknown): x is Entry =>
  typeof x === 'object' && x !== null && 'id' in x && typeof x.id === 'string' && 'value' in x;

const entriesOf = (body: Trade2SearchBody): Entry[] =>
  (body.query.stats ?? []).flatMap((group) => {
    const filters = group['filters'];
    return Array.isArray(filters) ? filters.filter((x) => isEntry(x)) : [];
  });

describe('buildQuery properties', () => {
  it("any active stat set carries status securable and sort price asc, hides hidden and disabled stats, swaps and negates an inverted roll and keeps R4's key order", () => {
    fc.assert(
      fc.property(
        arbSpecs(),
        fc.option(fc.constantFrom('Ruby Ring', 'Gold Ring')),
        (specs, base) => {
          const input = ring(specs.map((spec) => statOf(spec)));
          const searchExact = { ...input.filters.searchExact, name: base, baseType: base };
          const { body, text } = bodyOf({ ...input, filters: { ...input.filters, searchExact } });
          expect(body.query.name).toBe(base ?? undefined);
          expect(text).toBe(JSON.stringify(body));
          expect(body.query.status.option).toBe('securable');
          expect(body.sort.price).toBe('asc');
          expect(Object.keys(body)).toEqual(['query', 'sort']);
          expect(inOrder(Object.keys(body.query), R4_QUERY_ORDER)).toBe(true);
          expect(inOrder(Object.keys(body.query.filters ?? {}), R4_GROUP_ORDER)).toBe(true);
          const entries = entriesOf(body);
          const sent = (spec: StatSpec): boolean => !spec.hidden && !spec.disabled;
          for (const spec of specs) {
            const [first] = spec.tradeIds;
            if (first === undefined || first.startsWith('item.')) {
              continue;
            }
            const prefix = `${first.slice(0, -2)}_`;
            const mine = entries.filter((entry) => entry.id.startsWith(prefix));
            if (!sent(spec)) {
              expect(mine).toEqual([]);
              continue;
            }
            expect(mine).toHaveLength(spec.tradeIds.length);
            const suffix = spec.option === null ? '' : `|${String(spec.option)}`;
            for (const [j, entry] of mine.entries()) {
              expect(entry.id).toBe(`${spec.tradeIds[j] ?? ''}${suffix}`);
              expect(JSON.stringify(entry.value)).toBe(JSON.stringify(expectedValue(spec)));
            }
          }
          const equipment = JSON.stringify(body.query.filters?.['equipment_filters'] ?? {});
          const anyPropertySent = specs.some(
            (spec) => sent(spec) && (spec.tradeIds[0] ?? '').startsWith('item.'),
          );
          expect(equipment !== '{}').toBe(anyPropertySent);
        },
      ),
      { seed: SEED, numRuns: 300 },
    );
  });

  it('refuses an unknown category and an unported item row as not-ported', () => {
    const relic = ring([]);
    const badCategory = buildQuery(
      {
        ...relic,
        filters: {
          ...relic.filters,
          searchExact: { ...relic.filters.searchExact, category: 'Relic' },
        },
      },
      [],
    );
    expect(badCategory).toEqual({
      ok: false,
      error: { kind: 'not-ported', error: 'Invalid category: Relic' },
    });
    const gemLevel = statOf({
      tradeIds: ['item.gem_level'],
      min: 20,
      max: null,
      tradeInvert: false,
      option: null,
      hidden: false,
      disabled: false,
    });
    expect(buildQuery(ring([gemLevel]), [gemLevel])).toEqual({
      ok: false,
      error: { kind: 'not-ported', error: 'createTradeRequest: item.gem_level is not ported' },
    });
  });
});

// d35/r0-true.json: rung 0 of a PoE2 ring, 5 `and` stats and one 2-id count stat at 128.
const R0_TRUE_STATS = [
  [['implicit.stat_2901986750'], 7],
  [['explicit.stat_4080418644'], 10],
  [['explicit.stat_789117908'], 8],
  [['explicit.stat_1263695895'], 5],
  [['explicit.stat_4220027924'], 13],
  [['explicit.stat_2144192055', 'explicit.stat_53045048'], 128],
] as const;

// The fixture's request with `identified` moved before `corrupted`, where the old builder writes it.
const R0_TRUE_TEXT =
  '{"query":{"status":{"option":"securable"},"stats":[{"type":"and","filters":[' +
  '{"id":"implicit.stat_2901986750","value":{"min":7},"disabled":false},' +
  '{"id":"explicit.stat_4080418644","value":{"min":10},"disabled":false},' +
  '{"id":"explicit.stat_789117908","value":{"min":8},"disabled":false},' +
  '{"id":"explicit.stat_1263695895","value":{"min":5},"disabled":false},' +
  '{"id":"explicit.stat_4220027924","value":{"min":13},"disabled":false}]},' +
  '{"type":"count","value":{"min":1},"disabled":false,"filters":[' +
  '{"id":"explicit.stat_2144192055","value":{"min":128},"disabled":false},' +
  '{"id":"explicit.stat_53045048","value":{"min":128},"disabled":false}]}],' +
  '"filters":{"trade_filters":{"filters":{"collapse":{"option":"true"}}},' +
  '"type_filters":{"filters":{"category":{"option":"accessory.ring"},"rarity":{"option":"nonunique"}}},' +
  '"misc_filters":{"filters":{"identified":{"option":"true"},"corrupted":{"option":"false"},' +
  '"mirrored":{"option":"false"},"sanctified":{"option":"false"}}}}},"sort":{"price":"asc"}}';

describe('buildQuery fixture', () => {
  it('the PoE2 ring of d35 r0-true.json builds a body equal to its request as a JSON value with identified written before corrupted', () => {
    const stats = R0_TRUE_STATS.map(([tradeIds, min]) =>
      statOf({
        tradeIds,
        min,
        max: null,
        tradeInvert: false,
        option: null,
        hidden: false,
        disabled: false,
      }),
    );
    const { body, text } = bodyOf(ring(stats));
    expect(body).toEqual(loadD35().r0True.request);
    expect(text).toBe(R0_TRUE_TEXT);
  });
});
