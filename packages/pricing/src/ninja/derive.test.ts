// @layer unit. The price table derived once from a pass's overviews.
// The unique lines, the core-rate guard applied, v1 history read.
import { readFixture } from '@exile-workbench/config/testing';
import {
  CurrencyIdSchema,
  NinjaExchangeOverviewSchema,
  NinjaPriceTableSchema,
  parseJson,
  NinjaStashOverviewSchema,
  type NinjaExchangeOverview,
  type NinjaPriceTable,
  type NinjaStashOverview,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { derivePriceTable } from './derive.ts';

const FIXTURES = 'packages/pricing/src/ninja/fixtures/';
// sha256 of the Currency fixture's bytes (PROVENANCE.md).
const CURRENCY_SHA256 = 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1';
const UNCUT_7 = 'Uncut Skill Gem (Level 7)';
const OMEN = 'Omen of Light';
// Compared with === (toBe).
const DIVINE_CHAOS = 10.67;
const EXALTED_PER_DIVINE = 761.1;
const EXALTED_CHAOS = 0.014019182761792143;
const ALCH_CHAOS = 0.05514256;
const YUGUL_CHAOS = 0.1486331;

const overviewOf = (file: string): NinjaExchangeOverview => {
  const parsed = parseJson(
    readFixture(`${FIXTURES}${file}`),
    NinjaExchangeOverviewSchema,
    'NinjaExchangeOverview',
  );
  if (!parsed.ok) {
    throw new Error(`${file} does not parse`);
  }
  return parsed.value;
};

const currency = (): NinjaExchangeOverview => overviewOf('poe2-exchange-currency.json');

// In this operation order: a line's chaos = divines * divineChaos.
const chaosOf = (divines: number, divineChaos: number): number => divines * divineChaos;

const oneLine = (name: string, divines: number): NinjaExchangeOverview => ({
  core: { primary: 'divine', secondary: 'chaos' },
  lines: [{ id: 'the-line', primaryValue: divines, volumePrimaryValue: 100 }],
  items: [{ id: 'the-line', name }],
});

const derive = (
  bodies: Parameters<typeof derivePriceTable>[0]['bodies'],
  options: {
    readonly map?: readonly (readonly [string, string])[];
    readonly history?: readonly (NinjaPriceTable | null)[];
  } = {},
): NinjaPriceTable =>
  NinjaPriceTableSchema.parse(
    derivePriceTable({
      bodies,
      currencySha256: CURRENCY_SHA256,
      tradeTagToRefName: new Map(
        (options.map ?? []).map(([id, name]) => [CurrencyIdSchema.parse(id), name]),
      ),
      history: options.history ?? [],
    }),
  );

const ALCH_AND_YUGUL = [
  ['alch', 'Orb of Alchemy'],
  ['yuguls-orb-of-sacrifice', "Yugul's Orb of Sacrifice"],
] as const;

describe('derive', () => {
  it('the Currency fixture with the map {alch, yuguls-orb-of-sacrifice} gives divineChaos 10.67, exaltedPerDivine 761.1, exaltedChaos, byTradeId.alch and yuguls compared with ===', () => {
    const table = derive([{ type: 'Currency', overview: currency() }], { map: ALCH_AND_YUGUL });
    expect(table.divineChaos).toBe(DIVINE_CHAOS);
    expect(table.exaltedPerDivine).toBe(EXALTED_PER_DIVINE);
    expect(table.exaltedChaos).toBe(EXALTED_CHAOS);
    const rates = new Map(Object.entries(table.byTradeId));
    expect(rates.get('alch')).toBe(ALCH_CHAOS);
    expect(rates.get('yuguls-orb-of-sacrifice')).toBe(YUGUL_CHAOS);
    expect(rates.get('chaos')).toBe(1);
    expect(rates.get('divine')).toBe(DIVINE_CHAOS);
    expect(rates.get('exalted')).toBe(EXALTED_CHAOS);
    expect(Object.keys(table.byTradeId)).toEqual([
      'alch',
      'chaos',
      'divine',
      'exalted',
      'yuguls-orb-of-sacrifice',
    ]);
    expect(table.currencySha256).toBe(CURRENCY_SHA256);
    expect(table.readTypes).toEqual(['Currency']);
    // Every Currency line is a line by name, the core ids never thin.
    expect(new Set(Object.keys(table.lines))).toEqual(
      new Set([
        'Chaos Orb',
        'Divine Orb',
        'Exalted Orb',
        'Orb of Alchemy',
        "Yugul's Orb of Sacrifice",
      ]),
    );
    expect(table.lines['Divine Orb']).toEqual({
      type: 'Currency',
      divines: 1,
      chaos: DIVINE_CHAOS,
      thin: false,
    });
  });

  it('a mapped id naming no Currency line, or a core id, adds no rate of its own; an empty map holds the three core ids', () => {
    const table = derive([{ type: 'Currency', overview: currency() }], {
      map: [
        ['chaos', 'Divine Orb'],
        ['no-such', 'No Such Orb'],
      ],
    });
    expect(table.byTradeId).toEqual({ chaos: 1, divine: DIVINE_CHAOS, exalted: EXALTED_CHAOS });
    const bare = derive([{ type: 'Currency', overview: currency() }]);
    expect(Object.keys(bare.byTradeId)).toEqual(['chaos', 'divine', 'exalted']);
  });

  it('a guarded Currency line prices its trade id at the dearest', () => {
    const history = Array.from({ length: 3 }, () =>
      derive([{ type: 'Currency', overview: currency() }]),
    ).map((t) => ({
      ...t,
      lines: {
        ...t.lines,
        'Orb of Alchemy': {
          type: 'Currency' as const,
          divines: 0.0001,
          chaos: chaosOf(0.0001, DIVINE_CHAOS),
          thin: true,
        },
      },
    }));
    const table = derive([{ type: 'Currency', overview: currency() }], {
      map: ALCH_AND_YUGUL,
      history,
    });
    expect(table.lines['Orb of Alchemy']?.spike).toEqual({ raw: 0.005168, dearest: 0.0001 });
    expect(new Map(Object.entries(table.byTradeId)).get('alch')).toBe(
      chaosOf(0.0001, DIVINE_CHAOS),
    );
  });

  it('the uncut gem line Uncut Skill Gem (Level 7) is 1 divine, 10.67 chaos, not thin, and the earlier type wins a name in two overviews', () => {
    const uncut = overviewOf('poe2-exchange-uncut-gems.json');
    const table = derive([
      { type: 'Currency', overview: currency() },
      { type: 'UncutGems', overview: uncut },
    ]);
    expect(table.lines[UNCUT_7]).toEqual({
      type: 'UncutGems',
      divines: 1,
      chaos: DIVINE_CHAOS,
      thin: false,
    });
    expect(table.lines[UNCUT_7]?.chaos).toBe(DIVINE_CHAOS);

    // Handed over in reverse: table order still puts UncutGems before LineageSupportGems.
    const twice = derive([
      { type: 'LineageSupportGems', overview: oneLine(UNCUT_7, 5) },
      { type: 'UncutGems', overview: uncut },
      { type: 'Currency', overview: currency() },
    ]);
    expect(twice.lines[UNCUT_7]?.type).toBe('UncutGems');
    expect(twice.lines[UNCUT_7]?.divines).toBe(1);
    expect(twice.readTypes).toEqual(['Currency', 'UncutGems', 'LineageSupportGems']);
  });

  it('a line with no finite price > 0 or no item is left out, an empty overview is read, and a pass with no Currency rates throws', () => {
    const unpriced: NinjaExchangeOverview = {
      core: { primary: 'divine' },
      lines: [
        { id: 'a' },
        { id: 'b', primaryValue: 0 },
        { id: 'c', primaryValue: Number.NaN },
        { id: 'orphan', primaryValue: 2, volumePrimaryValue: 9 },
      ],
      items: [
        { id: 'a', name: 'A' },
        { id: 'b', name: 'B' },
        { id: 'c', name: 'C' },
      ],
    };
    const table = derive([
      { type: 'Currency', overview: currency() },
      { type: 'Runes', overview: unpriced },
      { type: 'Breach', overview: { lines: [] } },
    ]);
    expect(Object.values(table.lines).filter((l) => l.type === 'Runes')).toEqual([]);
    expect(table.readTypes).toEqual(['Currency', 'Runes', 'Breach']);
    expect(() =>
      derivePriceTable({
        bodies: [{ type: 'Runes', overview: unpriced }],
        currencySha256: CURRENCY_SHA256,
        tradeTagToRefName: new Map(),
        history: [],
      }),
    ).toThrow(/no Currency overview/);
  });

  it('3 passes at 3 divines then 4 at 31 store 3 with spike once, then 31 with no spike', () => {
    const stored: NinjaPriceTable[] = [];
    for (const divines of [3, 3, 3, 31, 31, 31, 31]) {
      const table = derive(
        [
          { type: 'Currency', overview: currency() },
          { type: 'Ritual', overview: oneLine(OMEN, divines) },
        ],
        { history: stored.toReversed().slice(0, 6) },
      );
      stored.push(table);
    }
    const omens = stored.map((t) => t.lines[OMEN]);
    expect(omens.slice(0, 3).map((l) => l?.divines)).toEqual([3, 3, 3]);
    expect(omens[3]).toEqual({
      type: 'Ritual',
      divines: 3,
      chaos: chaosOf(3, DIVINE_CHAOS),
      thin: false,
      spike: { raw: 31, dearest: 3 },
    });
    for (const later of omens.slice(4)) {
      expect(later).toEqual({
        type: 'Ritual',
        divines: 31,
        chaos: chaosOf(31, DIVINE_CHAOS),
        thin: false,
      });
    }
  });
});

const stashOf = (file: string): NinjaStashOverview => {
  const parsed = parseJson(
    readFixture(`${FIXTURES}${file}`),
    NinjaStashOverviewSchema,
    'NinjaStashOverview',
  );
  if (!parsed.ok) {
    throw new Error(`${file} does not parse`);
  }
  return parsed.value;
};

const FLASKS = 'poe2-stash-unique-flasks.json';
const OLROTH = "Olroth's Resolve";

/** The Currency fixture with its chaos rate replaced. */
const currencyAt = (chaos: number): NinjaExchangeOverview => {
  const body = currency();
  return { ...body, core: { ...body.core, rates: { ...body.core?.rates, chaos } } };
};

const oneUnique = (name: string, line: Readonly<Record<string, unknown>>): NinjaStashOverview => ({
  core: { primary: 'divine' },
  lines: [{ name, ...line }],
});

describe('derivePriceTable', () => {
  it("Currency at 10.67 with poe2-stash-unique-flasks.json gives uniques Olroth's Resolve 5 divines 53.35 chaos listingCount 472 not thin and Opportunity not thin, with no unique in lines or byTradeId", () => {
    const alone = derive([{ type: 'Currency', overview: currency() }]);
    const table = derive([
      { type: 'Currency', overview: currency() },
      { type: 'UniqueFlasks', overview: stashOf(FLASKS) },
    ]);
    expect(table.uniques[OLROTH]).toEqual([
      {
        type: 'UniqueFlasks',
        variant: null,
        divines: 5,
        chaos: 53.35,
        listingCount: 472,
        thin: false,
        corrupted: false,
      },
    ]);
    expect(table.uniques['Opportunity']?.[0]?.thin).toBe(false);
    expect(Object.keys(table.uniques)).toEqual([OLROTH, 'Opportunity']);
    expect(Object.keys(table.lines)).toEqual(Object.keys(alone.lines));
    expect(table.byTradeId).toEqual(alone.byTradeId);
    expect(table.readTypes).toEqual(['Currency', 'UniqueFlasks']);
    expect(table.v).toBe(2);
    expect(table.core).toBeUndefined();
  });

  it('a weapons line without baseType or at primaryValue 0 is left out and a non-integer listingCount is kept as null', () => {
    const weapons: NinjaStashOverview = {
      core: { primary: 'divine' },
      lines: [
        { name: 'No Base', primaryValue: 2, listingCount: 50 },
        { name: 'Zero', baseType: 'Crude Bow', primaryValue: 0, listingCount: 50 },
        { name: 'Half', baseType: 'Crude Bow', primaryValue: 2, listingCount: 4.5 },
        { baseType: 'Crude Bow', primaryValue: 2 },
      ],
    };
    const table = derive([
      { type: 'Currency', overview: currency() },
      { type: 'UniqueWeapons', overview: weapons },
    ]);
    expect(table.uniques).toEqual({
      Half: [
        {
          type: 'UniqueWeapons',
          variant: 'Crude Bow',
          divines: 2,
          chaos: 2 * DIVINE_CHAOS,
          listingCount: null,
          thin: false,
        },
      ],
    });
  });

  it("a unique line keeps poe.ninja's word on whether it prices corrupted copies, and says nothing where that is missing", () => {
    const line = { baseType: 'Sapphire', primaryValue: 437 };
    const table = derive([
      { type: 'Currency', overview: currency() },
      {
        type: 'UniqueJewels',
        overview: {
          core: { primary: 'divine' },
          lines: [
            { ...line, name: 'Voices', corrupted: true },
            { ...line, name: 'Heroic Tragedy', corrupted: false },
            { ...line, name: 'Unsaid' },
          ],
        },
      },
    ]);
    expect(
      ['Voices', 'Heroic Tragedy', 'Unsaid'].map((name) => table.uniques[name]?.[0]?.corrupted),
    ).toEqual([true, false, undefined]);
  });

  it('a unique line at 31 divines over three rows at 3 is stored at 31 with no spike', () => {
    const stored: NinjaPriceTable[] = [];
    for (const divines of [3, 3, 3, 31]) {
      stored.push(
        derive(
          [
            { type: 'Currency', overview: currency() },
            {
              type: 'UniqueWeapons',
              overview: oneUnique('Spike Bow', { baseType: 'Crude Bow', primaryValue: divines }),
            },
          ],
          { history: stored.toReversed() },
        ),
      );
    }
    expect(stored.at(-1)?.uniques['Spike Bow']).toEqual([
      {
        type: 'UniqueWeapons',
        variant: 'Crude Bow',
        divines: 31,
        chaos: 31 * DIVINE_CHAOS,
        listingCount: null,
        thin: false,
      },
    ]);
  });

  it('a chaos rate guarded at 10.67 prices exaltedChaos, byTradeId.divine, every line and unique line off 10.67, and the next pass at raw 107 is stored as downloaded', () => {
    const history = [10.67, 10.5, 10.6].map((chaos) =>
      derive([{ type: 'Currency', overview: currencyAt(chaos) }]),
    );
    const bodies = (chaos: number): Parameters<typeof derive>[0] => [
      { type: 'Currency', overview: currencyAt(chaos) },
      { type: 'UniqueFlasks', overview: stashOf(FLASKS) },
    ];
    const guarded = derive(bodies(107), { history: history.toReversed() });
    expect(guarded.core).toEqual({ chaos: { raw: 107, bound: 10.67 } });
    expect(guarded.divineChaos).toBe(10.67);
    expect(guarded.exaltedPerDivine).toBe(EXALTED_PER_DIVINE);
    expect(guarded.exaltedChaos).toBe(EXALTED_CHAOS);
    expect(new Map(Object.entries(guarded.byTradeId)).get('divine')).toBe(10.67);
    for (const line of Object.values(guarded.lines)) {
      expect(line.chaos).toBe(chaosOf(line.divines, 10.67));
    }
    expect(guarded.uniques[OLROTH]?.[0]?.chaos).toBe(53.35);

    const next = derive(bodies(107), { history: [guarded, ...history.toReversed()] });
    expect(next.divineChaos).toBe(107);
    expect(next.core).toBeUndefined();
    expect(next.uniques[OLROTH]?.[0]?.chaos).toBe(5 * 107);
  });

  it('v1 history tables are points for the spike guard and the core guard', () => {
    const v1 = (chaos: number): unknown => {
      const t = derive([
        { type: 'Currency', overview: currencyAt(chaos) },
        { type: 'Ritual', overview: oneLine(OMEN, 3) },
      ]);
      return {
        v: 1,
        divineChaos: t.divineChaos,
        exaltedPerDivine: t.exaltedPerDivine,
        exaltedChaos: t.exaltedChaos,
        byTradeId: t.byTradeId,
        lines: t.lines,
        readTypes: t.readTypes,
        currencySha256: t.currencySha256,
      };
    };
    const history = [10.67, 10.5, 10.6].map((chaos) => NinjaPriceTableSchema.parse(v1(chaos)));
    expect(history.map((t) => t.v)).toEqual([2, 2, 2]);
    const table = derive(
      [
        { type: 'Currency', overview: currencyAt(107) },
        { type: 'Ritual', overview: oneLine(OMEN, 31) },
      ],
      { history },
    );
    expect(table.core).toEqual({ chaos: { raw: 107, bound: 10.67 } });
    expect(table.lines[OMEN]?.spike).toEqual({ raw: 31, dearest: 3 });
  });
});
