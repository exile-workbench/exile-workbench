// @layer unit. S4 Task 18 (R35, AC38): the shown block in the page's unit and rounding.
import {
  ChaosSchema,
  CurrencyIdSchema,
  parsePriceAnswer,
  type PriceAnswer,
  type Shown,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { summarise } from '../band/summarise.ts';
import { listingOf, ratesOf } from '../testing/market.ts';
import { loadPagePrice } from '../testing/old-pricer/page-price.ts';
import { clipboardOf, showPrice, type ShowPriceRun } from './show-price.ts';

const LADDER_CASES = [
  'ringExalted',
  'ringHeldRates',
  'ringChaos',
  'ringDivine',
  'ringTenthChaos',
  'ringSubStepChaos',
  'staleBand',
  'thinAnchor',
  'noMarket',
] as const;

const page = loadPagePrice();

const caseOf = (
  name: string,
): { readonly unit: 'exalted' | 'chaos'; readonly answer: PriceAnswer } => {
  const found = page.cases[name];
  if (found === undefined) {
    throw new Error(`no case ${name}`);
  }
  const parsed = parsePriceAnswer(found.response);
  const { unit } = found.request;
  if (!parsed.ok || (unit !== 'exalted' && unit !== 'chaos')) {
    throw new Error(`case ${name} is not a priced answer with a unit`);
  }
  return { unit, answer: parsed.value };
};

// thinAnchor's market script, in exalted: `market.anchor` [40, 44], and the page's default relaxed searches
// (`market.relaxed` absent): twenty asks of 8 to 12.
const THIN_ANCHOR_ASKS = [44, 40] as const;
const DEFAULT_RELAXED = Array.from({ length: 20 }, (_, n) => 8 + (n % 5));

/** D-173: thinAnchor's run holds the relaxed page's band (summarise over the script) and the anchor asks. */
const thinInfoOf = (answer: PriceAnswer, reason: string): ShowPriceRun['info'] => {
  const { exalted } = answer.rates;
  if (exalted === undefined) {
    throw new Error('a PoE2 answer holds an exalted rate');
  }
  const rates = ratesOf({ exalted, divine: answer.rates.divine });
  const ctx = { nowMs: 0, rates, ownAccounts: [] };
  const relaxed = summarise(
    DEFAULT_RELAXED.map((amount, n) =>
      listingOf({ id: `c${String(n)}`, amount, currency: 'exalted', account: 'Seller#1' }),
    ),
    ctx,
  ).band;
  if (relaxed === null) {
    throw new Error('the relaxed script prices no band');
  }
  const asks = THIN_ANCHOR_ASKS.toSorted((a, b) => a - b).map((amount) => ({
    chaos: ChaosSchema.parse(amount * exalted),
    amount,
    currency: CurrencyIdSchema.parse('exalted'),
  }));
  return {
    low: ChaosSchema.parse(relaxed.low),
    high: ChaosSchema.parse(relaxed.high),
    reason,
    asks,
  };
};

// The wire answer drops the run's `info` (chaos). staleBand prices the same ring market as ringExalted, only
// listed 10 days ago, so its information band is ringExalted's band in chaos with the reason the run carries.
const infoOf = (name: string, answer: PriceAnswer): ShowPriceRun['info'] => {
  const reason = answer.shown.info?.reason;
  const ring = caseOf('ringExalted').answer.band;
  if (reason === undefined || ring === null) {
    return null;
  }
  return name === 'thinAnchor' ? thinInfoOf(answer, reason) : { ...ring, reason };
};

// S21 R6: the members the market strip reads, at 0 so the recorded cases carry no `market`.
const NO_MARKET = {
  marketAsks: null,
  comparables: 0,
  outliersRemoved: 0,
  droppedMine: 0,
} as const;

// S21 R6: the recorded page predates `alt` and `market`; S21's own test pins them (show-price-alt.test.ts).
const S21_MEMBERS: readonly string[] = ['alt', 'market'] as const;
const s1Shown = (shown: Shown): Readonly<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(shown).filter(([key]) => !S21_MEMBERS.includes(key)));

const runOf = (answer: PriceAnswer, name = ''): ShowPriceRun => ({
  price: answer.price,
  band: answer.band,
  info: infoOf(name, answer),
  rates: answer.rates,
  ...NO_MARKET,
  ...(answer.stack === undefined ? {} : { stack: answer.stack }),
});

describe('showPrice', () => {
  it("the 9 ladder cases of page-price-item-poe2.json (ringExalted, ringHeldRates, ringChaos, ringDivine, ringTenthChaos, ringSubStepChaos, staleBand, thinAnchor, noMarket) answer each case's shown block", () => {
    for (const name of LADDER_CASES) {
      const { unit, answer } = caseOf(name);
      expect(s1Shown(showPrice(runOf(answer, name), unit)), name).toEqual(answer.shown);
    }
  });

  it('thinAnchor (D-173) shows its 2 identical asks 40 and 44 exalted and the similar items 8.8 to 10, never a range from the asks', () => {
    const { answer } = caseOf('thinAnchor');
    expect(answer.shown.info).toStrictEqual({
      low: 8.8,
      high: 10,
      unit: 'exalted',
      reason: 'too few identical asks: 2 stranger asks match every mod',
      asks: [40, 44],
    });
    expect(answer.warnings.join(' ')).not.toContain('is information');
  });

  it('identical asks pick the unit by the cheapest and round like the price, the similar band rounds in that unit, cheapest first', () => {
    const rates = { divine: ChaosSchema.parse(100), exalted: ChaosSchema.parse(1) };
    const askOf = (chaos: number) => ({
      chaos: ChaosSchema.parse(chaos),
      amount: chaos,
      currency: CurrencyIdSchema.parse('chaos'),
    });
    const thin = (asks: readonly number[], low: number, high: number): ShowPriceRun => ({
      price: null,
      band: null,
      info: {
        low: ChaosSchema.parse(low),
        high: ChaosSchema.parse(high),
        reason: 'r',
        asks: asks.map(askOf),
      },
      rates,
      ...NO_MARKET,
    });
    // One ask of 493 chaos at 100 per divine: the asks read in divine, one decimal; the similar band 3..4 chaos
    // picks its own unit by its low (R35), never 0.1 - 0.1 divine.
    expect(showPrice(thin([493], 3, 4), 'exalted')).toStrictEqual({
      unit: 'divine',
      price: null,
      band: null,
      info: { low: 3, high: 4, unit: 'exalted', reason: 'r', asks: [4.9] },
    });
    // Asked in chaos, a similar band under one chaos reads in exalted like a headline would.
    const sub = showPrice(
      { ...thin([493], 0.25, 0.5), rates: { ...rates, exalted: ChaosSchema.parse(0.01) } },
      'chaos',
    );
    expect([sub.unit, sub.info?.unit, sub.info?.low, sub.info?.high]).toStrictEqual([
      'divine',
      'exalted',
      25,
      50,
    ]);
    // Two asks under a divine stay in the asked unit: one decimal under 10, an integer from 10.
    expect(showPrice(thin([9.95, 10.5], 2.25, 40.4), 'exalted').info).toStrictEqual({
      low: 2.3,
      high: 40,
      unit: 'exalted',
      reason: 'r',
      asks: [10, 11],
    });
    // The cheapest ask, not the similar band's low, decides the asks' unit; the band keeps its own.
    const split = showPrice(thin([120], 150, 190), 'exalted');
    expect([split.unit, split.info?.unit, split.info?.low]).toStrictEqual([
      'divine',
      'divine',
      1.5,
    ]);
  });

  it('an info with no identical asks carries no unit of its own (staleBand)', () => {
    const rates = { divine: ChaosSchema.parse(100), exalted: ChaosSchema.parse(1) };
    const stale = showPrice(
      {
        price: null,
        band: null,
        info: { low: ChaosSchema.parse(3), high: ChaosSchema.parse(4), reason: 'r' },
        rates,
        ...NO_MARKET,
      },
      'exalted',
    );
    expect(stale.info).toStrictEqual({ low: 3, high: 4, reason: 'r' });
  });

  it('a stack total is converted and rounded like the price (currencyStack)', () => {
    const { unit, answer } = caseOf('currencyStack');
    expect(s1Shown(showPrice(runOf(answer), unit))).toEqual(answer.shown);
  });

  it('the clipboard value is "<price> <unit>", none when price is null', () => {
    expect(clipboardOf(showPrice(runOf(caseOf('ringDivine').answer), 'exalted'))).toBe(
      '1.1 divine',
    );
    expect(clipboardOf(showPrice(runOf(caseOf('ringExalted').answer), 'exalted'))).toBe(
      '40 exalted',
    );
    expect(clipboardOf(showPrice(runOf(caseOf('noMarket').answer), 'exalted'))).toBeNull();
  });

  it('rounds half away from zero and keeps a positive amount at one step at least', () => {
    const rates = { divine: ChaosSchema.parse(1000), exalted: ChaosSchema.parse(1) };
    const at = (chaos: number): number | null =>
      showPrice(
        {
          price: { amount: ChaosSchema.parse(chaos), currency: 'chaos' },
          band: null,
          info: null,
          rates,
          ...NO_MARKET,
        },
        'exalted',
      ).price;
    expect(String(at(0.25))).toBe('0.3');
    expect(at(9.95)).toBe(10);
    expect(at(10.5)).toBe(11);
    expect(String(at(0.04))).toBe('0.1');
    expect(at(0)).toBe(0);
  });
});
