// @layer unit. S4 R48 (AC58, AC61, AC63) on the exact path: a page of 10, and two pages of which the second answers.
import { describe, expect, it } from 'vitest';
import { inputOf } from '../testing/market.ts';
import { asksOf, siteMarket } from '../testing/site-market.ts';
import { amulets, askedOf, EXALTED, ME, priced, runOf, statOf } from '../testing/sweep-run.ts';
import type { PricingInput } from '../types.ts';

describe('the exact path', () => {
  const exactOf = (fallback: { readonly on: boolean }): PricingInput => ({
    ...inputOf([statOf(1)]),
    mode: 'exact',
    fallbackWithoutStats: fallback.on,
  });

  it('a page of 10 sweeps with a page of 10', async () => {
    // The four orb asks would be a third of so small a page: this market holds the main currencies only.
    const market = siteMarket(() => amulets().slice(4));
    const out = await priced(market, { input: exactOf({ on: false }) });
    const run = runOf(out);
    expect(run.price?.amount).toBeCloseTo(EXALTED, 10);
    expect([...run.listings, ...run.outliers]).toHaveLength(10);
    expect(out.commands.map((c) => (c.kind === 'fetch' ? c.ids.length : null))).toEqual([
      null,
      10,
      null,
      10,
    ]);
  });

  it('own asks the sweep finds never push strangers off the page', async () => {
    const market = siteMarket(() => [
      ...asksOf('c', 60, { amount: 1, currency: 'chaos' }),
      ...asksOf('mine', 6, { amount: 1, currency: 'exalted', account: ME }),
    ]);
    const run = runOf(await priced(market, { input: exactOf({ on: false }) }));
    expect(run.price?.amount).toBe(1);
    expect([run.droppedMine, run.listings.length]).toEqual([6, 10]);
  });

  it('the exact row of a swept page reaches onStep with its verdict', async () => {
    const market = siteMarket(() => amulets().slice(4));
    const out = await priced(market, { input: exactOf({ on: false }) });
    expect(out.rows.map((row) => [row.kind, row.verdict])).toEqual([
      ['exact', 'priced'],
      ['currency-sweep', null],
    ]);
  });

  it('a first page with two suspicious currencies keeps one sweep for the page that answers', async () => {
    // Nothing on the first page prices and no exalted ask is listed, so chaos stays suspicious after the first sweep.
    const strict = [
      ...asksOf('own', 8, { amount: 20, currency: 'regal', account: ME }),
      ...asksOf('s', 2, { amount: 20, currency: 'regal' }),
      ...asksOf('h', 2, { amount: 30, currency: 'regal' }),
    ];
    const tier = [
      ...asksOf('t', 60, { amount: 4, currency: 'chaos' }),
      ...asksOf('u', 40, { amount: 1, currency: 'exalted' }),
    ];
    const market = siteMarket((body) => (JSON.stringify(body).includes('stat_1"') ? strict : tier));
    const out = await priced(market, { input: exactOf({ on: true }) });
    expect(askedOf(out.commands)).toEqual([null, 'exalted', null, 'exalted']);
  });

  it('a currency left unchecked on the first page is no warning on a price the second page answers whole', async () => {
    const market = siteMarket((body) =>
      JSON.stringify(body).includes('stat_1"')
        ? asksOf('own', 30, { amount: 5, currency: 'chaos', account: ME })
        : asksOf('t', 9, { amount: 5, currency: 'chaos' }),
    );
    const run = runOf(await priced(market, { input: exactOf({ on: true }) }));
    expect([run.price?.amount, run.totalMatching]).toEqual([5, 9]);
    expect(run.warnings.filter((line) => line.includes('hidden'))).toEqual([]);
  });

  it('the anchor page and the relaxed page of a waystone are both swept, so the 2x anchor rule compares like with like', async () => {
    // The strict search holds 2 stranger asks of 4 chaos on its page and 2 of 1 exalted past it. Unswept, that 4 chaos
    // anchor would stand over 2x the swept tier's 1 exalted and withhold the price.
    const strict = [
      ...asksOf('own', 8, { amount: 4, currency: 'chaos', account: ME }),
      ...asksOf('s', 2, { amount: 4, currency: 'chaos' }),
      ...asksOf('h', 2, { amount: 1, currency: 'exalted' }),
    ];
    const tier = [
      ...asksOf('t', 60, { amount: 4, currency: 'chaos' }),
      ...asksOf('u', 40, { amount: 1, currency: 'exalted' }),
    ];
    const market = siteMarket((body) => (JSON.stringify(body).includes('stat_1"') ? strict : tier));
    const out = await priced(market, { input: exactOf({ on: true }) });
    const run = runOf(out);
    expect(askedOf(out.commands)).toEqual([null, 'exalted', null, 'exalted']);
    expect(run.strictAnchor?.asks[0]).toBeCloseTo(EXALTED, 10);
    expect(run.strictAnchor?.applied).toBe(false);
    expect(run.price?.amount).toBeCloseTo(EXALTED, 10);
  });
});
