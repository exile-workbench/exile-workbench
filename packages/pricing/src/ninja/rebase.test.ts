// @layer unit. S37 AC14 (R11): a poe.ninja table quoted in exalted is read in divines at its own pass's exalted per
// divine (the Currency's divine row); a divine-quoted table is untouched; a pass with no such rate re-bases nothing.
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  NinjaExchangeOverviewSchema,
  NinjaPriceTableSchema,
  NinjaStashOverviewSchema,
  parseJson,
  type NinjaExchangeOverview,
  type NinjaPriceTable,
  type NinjaStashOverview,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { derivePriceTable } from './derive.ts';
import { ee2Blob } from './ee2-blob.ts';
import { spliceNinjaPass } from './payload.ts';
import { priceExchange } from './price-exchange.ts';
import { buildNinjaView } from './view.ts';
import { exaltedPerDivineOf, exchangeInDivines, rebasedWarning, stashInDivines } from './rebase.ts';

const FIXTURES = 'packages/pricing/src/ninja/fixtures/';
const EXALTED_FILE = 'poe2-exchange-currency-exalted.json';
const DIVINE_FILE = 'poe2-exchange-currency.json';

// The hand-written fixture's own numbers: its divine row and its chaos rate (chaos per exalted).
const EXALTED_PER_DIVINE = 400;
const CHAOS_PER_EXALTED = 0.025;
// The recorded divine-quoted fixture's exalted per divine.
const RECORDED_EXALTED_PER_DIVINE = 761.1;

const exchangeOf = (text: string): NinjaExchangeOverview => {
  const parsed = parseJson(text, NinjaExchangeOverviewSchema, 'NinjaExchangeOverview');
  if (!parsed.ok) {
    throw new Error('the fixture does not parse');
  }
  return parsed.value;
};

const stashOf = (text: string): NinjaStashOverview => {
  const parsed = parseJson(text, NinjaStashOverviewSchema, 'NinjaStashOverview');
  if (!parsed.ok) {
    throw new Error('the fixture does not parse');
  }
  return parsed.value;
};

const exaltedCurrency = (): NinjaExchangeOverview =>
  exchangeOf(readFixture(`${FIXTURES}${EXALTED_FILE}`));
const divineCurrency = (): NinjaExchangeOverview =>
  exchangeOf(readFixture(`${FIXTURES}${DIVINE_FILE}`));

/** A two-line overview of another type quoted in exalted: 80 and 1200 exalted. */
const exaltedBreach = (): NinjaExchangeOverview => ({
  core: { primary: 'exalted', secondary: 'chaos', rates: { divine: 0.0025, chaos: 0.025 } },
  lines: [
    { id: 'splinter', primaryValue: 80, volumePrimaryValue: 400 },
    { id: 'stone', primaryValue: 1200, volumePrimaryValue: 1000 },
  ],
  items: [
    { id: 'splinter', name: 'Breach Splinter' },
    { id: 'stone', name: 'Breachstone' },
  ],
});

/** One unique flask quoted in exalted: 20 exalted, 40 listings. */
const exaltedFlask = (): NinjaStashOverview => ({
  core: { primary: 'exalted', rates: { divine: 0.0025, chaos: 0.025 } },
  lines: [{ name: 'Some Flask', primaryValue: 20, listingCount: 40 }],
});

type Bodies = Parameters<typeof derivePriceTable>[0]['bodies'];

const derive = (bodies: Bodies): NinjaPriceTable =>
  NinjaPriceTableSchema.parse(
    derivePriceTable({
      bodies,
      currencySha256: 'e'.repeat(64),
      tradeTagToRefName: new Map(),
      history: [],
    }),
  );

describe('exalted re-base', () => {
  it('the exalted-quoted Currency derives every number in divines at its own divine row (400 exalted per divine)', () => {
    const table = derive([{ type: 'Currency', overview: exaltedCurrency() }]);
    // Hand-computed from the fixture: chaos per divine = chaos per exalted x exalted per divine.
    const divineChaos = CHAOS_PER_EXALTED * EXALTED_PER_DIVINE;
    expect(table.exaltedPerDivine).toBe(EXALTED_PER_DIVINE);
    expect(table.divineChaos).toBe(divineChaos);
    expect(table.exaltedChaos).toBe(divineChaos / EXALTED_PER_DIVINE);
    expect(table.byTradeId).toEqual({
      chaos: 1,
      divine: divineChaos,
      exalted: divineChaos / EXALTED_PER_DIVINE,
    });
    expect(table.lines).toEqual({
      'Divine Orb': { type: 'Currency', divines: 1, chaos: divineChaos, thin: false },
      'Exalted Orb': {
        type: 'Currency',
        divines: 1 / EXALTED_PER_DIVINE,
        chaos: (1 / EXALTED_PER_DIVINE) * divineChaos,
        thin: false,
      },
      'Chaos Orb': {
        type: 'Currency',
        divines: 40 / EXALTED_PER_DIVINE,
        chaos: (40 / EXALTED_PER_DIVINE) * divineChaos,
        thin: false,
      },
      // 2 exalted traded at 3 exalted of volume: not thin, in either unit.
      'Orb of Alchemy': {
        type: 'Currency',
        divines: 2 / EXALTED_PER_DIVINE,
        chaos: (2 / EXALTED_PER_DIVINE) * divineChaos,
        thin: false,
      },
      // 6 exalted traded at 5 exalted of volume: thin, the volume re-based with the price.
      "Yugul's Orb of Sacrifice": {
        type: 'Currency',
        divines: 6 / EXALTED_PER_DIVINE,
        chaos: (6 / EXALTED_PER_DIVINE) * divineChaos,
        thin: true,
      },
    });
  });

  it('another exchange type and a unique type quoted in exalted take the pass Currency rate, in both units of Currency', () => {
    const withExalted = derive([
      { type: 'Currency', overview: exaltedCurrency() },
      { type: 'Breach', overview: exaltedBreach() },
      { type: 'UniqueFlasks', overview: exaltedFlask() },
    ]);
    const divineChaos = CHAOS_PER_EXALTED * EXALTED_PER_DIVINE;
    expect(withExalted.lines['Breachstone']).toEqual({
      type: 'Breach',
      divines: 1200 / EXALTED_PER_DIVINE,
      chaos: (1200 / EXALTED_PER_DIVINE) * divineChaos,
      thin: true,
    });
    expect(withExalted.lines['Breach Splinter']?.divines).toBe(80 / EXALTED_PER_DIVINE);
    expect(withExalted.uniques['Some Flask']).toEqual([
      {
        type: 'UniqueFlasks',
        variant: null,
        divines: 20 / EXALTED_PER_DIVINE,
        chaos: (20 / EXALTED_PER_DIVINE) * divineChaos,
        listingCount: 40,
        thin: false,
      },
    ]);

    // The pass's Currency quoted in divines: its own rates.exalted (761.1) re-bases the exalted Breach.
    const withDivine = derive([
      { type: 'Currency', overview: divineCurrency() },
      { type: 'Breach', overview: exaltedBreach() },
    ]);
    expect(withDivine.lines['Breachstone']?.divines).toBe(1200 / RECORDED_EXALTED_PER_DIVINE);
    expect(withDivine.lines['Breachstone']?.chaos).toBe(
      (1200 / RECORDED_EXALTED_PER_DIVINE) * withDivine.divineChaos,
    );
  });

  it('a divine-quoted table is untouched: the same overview object back, and the recorded pass derives as before', () => {
    const recorded = divineCurrency();
    expect(exchangeInDivines(recorded, RECORDED_EXALTED_PER_DIVINE)).toBe(recorded);
    const flasks = stashOf(readFixture(`${FIXTURES}poe2-stash-unique-flasks.json`));
    expect(stashInDivines(flasks, RECORDED_EXALTED_PER_DIVINE)).toBe(flasks);
    const table = derive([{ type: 'Currency', overview: recorded }]);
    expect(table.divineChaos).toBe(10.67);
    expect(table.exaltedPerDivine).toBe(RECORDED_EXALTED_PER_DIVINE);
    expect(table.lines['Orb of Alchemy']?.divines).toBe(0.005168);
  });

  it('the rate is refused when the divine row is missing, 0, negative or not finite, and for a unit other than divine or exalted', () => {
    const withDivineRow = (primaryValue: number | null): NinjaExchangeOverview => {
      const body = exaltedCurrency();
      return {
        ...body,
        lines: body.lines.flatMap((line) => {
          if (line.id !== 'divine') {
            return [line];
          }
          return primaryValue === null ? [] : [{ ...line, primaryValue }];
        }),
      };
    };
    expect(exaltedPerDivineOf(exaltedCurrency())).toBe(EXALTED_PER_DIVINE);
    for (const refused of [null, 0, -400, Number.POSITIVE_INFINITY, Number.NaN]) {
      expect(exaltedPerDivineOf(withDivineRow(refused))).toBeNull();
    }
    const chaosQuoted = divineCurrency();
    expect(
      exaltedPerDivineOf({ ...chaosQuoted, core: { ...chaosQuoted.core, primary: 'chaos' } }),
    ).toBeNull();
    // A pass whose Currency has no rate is a caller's bug (checkAnswer never joins it): derive refuses, never guesses.
    expect(() => derive([{ type: 'Currency', overview: withDivineRow(0) }])).toThrow(
      /chaos and exalted rates > 0/,
    );
  });

  it('the table names what was re-based and at which rate; a divine-quoted pass carries no such mark', () => {
    const rebased = derive([
      { type: 'Currency', overview: exaltedCurrency() },
      { type: 'Breach', overview: exaltedBreach() },
      { type: 'UniqueFlasks', overview: exaltedFlask() },
    ]);
    expect(rebased.rebased).toEqual({
      exaltedPerDivine: EXALTED_PER_DIVINE,
      types: ['Currency', 'Breach', 'UniqueFlasks'],
    });
    expect(rebasedWarning(rebased)).toEqual([
      'poe.ninja gave Currency, Breach, UniqueFlasks prices in exalted: converted to divine at 400 exalted per divine of the same update',
    ]);
    const onlyBreach = derive([
      { type: 'Currency', overview: divineCurrency() },
      { type: 'Breach', overview: exaltedBreach() },
    ]);
    expect(onlyBreach.rebased).toEqual({
      exaltedPerDivine: RECORDED_EXALTED_PER_DIVINE,
      types: ['Breach'],
    });
    // No price converts at a Breach price: a run off this table carries no line about it.
    expect(rebasedWarning(onlyBreach)).toEqual([]);
    const plain = derive([{ type: 'Currency', overview: divineCurrency() }]);
    expect(plain.rebased).toBeUndefined();
    expect(rebasedWarning(plain)).toEqual([]);
    // The stored mark is strict: a rate > 0 and at least one type.
    for (const bad of [
      { exaltedPerDivine: 0, types: ['Currency'] },
      { exaltedPerDivine: 400, types: [] },
      { exaltedPerDivine: 400, types: ['Currency'], extra: 1 },
    ]) {
      expect(NinjaPriceTableSchema.safeParse({ ...plain, rebased: bad }).success).toBe(false);
    }
  });

  it("an exchange price off a re-based table is in divines; the re-base line is the market's (runRatesOf), never repeated on the part", () => {
    const table = derive([
      { type: 'Currency', overview: exaltedCurrency() },
      { type: 'Breach', overview: exaltedBreach() },
    ]);
    const view = buildNinjaView({
      league: LeagueIdSchema.parse('Dawn of the Hunt'),
      newestRow: { id: 7, firstDownloadMs: 1000, table },
      heldCurrency: null,
      enabled: true,
      storeReason: null,
      fill: { state: 'idle', waitMs: null },
      wallMs: 2000,
    });
    const priced = priceExchange({ refName: 'Breachstone', tradeTag: null, stackSize: null }, view);
    expect(priced.ok ? priced.value.divine : null).toBe(1200 / EXALTED_PER_DIVINE);
    expect(priced.ok ? priced.value.warnings : null).toEqual([
      `price from poe.ninja's currency exchange, no trade search: Breachstone at ${String(1200 / EXALTED_PER_DIVINE)} divine`,
      'rarely traded: poe.ninja saw less than one traded at this price, so it may not sell there',
    ]);
  });

  it("EE2's blob of an exalted-quoted pass writes divines: the core rates per divine and every line re-based", () => {
    const texts = [
      { type: 'Currency', body: readFixture(`${FIXTURES}${EXALTED_FILE}`) },
      { type: 'Breach', body: JSON.stringify(exaltedBreach()) },
    ] as const;
    const table = derive([
      { type: 'Currency', overview: exaltedCurrency() },
      { type: 'Breach', overview: exaltedBreach() },
    ]);
    const payload = spliceNinjaPass({
      league: LeagueIdSchema.parse('Dawn of the Hunt'),
      firstDownloadMs: 1,
      overviews: texts,
      missing: [],
    });
    const blob = ee2Blob({ payload, table });
    expect(blob.ok).toBe(true);
    const parsed = parseJson(
      blob.ok ? blob.value : '',
      z.object({
        core: z.object({ rates: z.record(z.string(), z.number()), primary: z.string() }),
        overviews: z.array(
          z.object({
            type: z.string(),
            lines: z.array(z.looseObject({ name: z.string(), primaryValue: z.number() })),
          }),
        ),
      }),
      'blob',
    );
    if (!parsed.ok) {
      throw new Error('the blob does not parse');
    }
    expect(parsed.value.core).toEqual({
      rates: { chaos: CHAOS_PER_EXALTED * EXALTED_PER_DIVINE, exalted: EXALTED_PER_DIVINE },
      primary: 'divine',
    });
    const priceOf = (name: string): number | undefined =>
      parsed.value.overviews.flatMap((o) => o.lines).find((l) => l.name === name)?.primaryValue;
    expect(priceOf('Divine Orb')).toBe(1);
    expect(priceOf('Orb of Alchemy')).toBe(2 / EXALTED_PER_DIVINE);
    expect(priceOf('Breachstone')).toBe(1200 / EXALTED_PER_DIVINE);
  });
});
