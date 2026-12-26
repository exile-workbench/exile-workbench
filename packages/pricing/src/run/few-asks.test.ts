// @layer unit. S4 R50, AC71: over whole runs, the answer of a check with too few similar items holds what their sellers
// ask, cheapest first, each in its own currency, and nothing the check left out; no other answer holds it.
import { toPriceAnswer, type PriceRun, type Trade2Listing } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { asksOf, siteMarket } from '../testing/site-market.ts';
import { ME, priced, runOf } from '../testing/sweep-run.ts';
import { showPrice } from './show-price.ts';

const runOver = async (listings: readonly Trade2Listing[]): Promise<PriceRun> =>
  runOf(await priced(siteMarket(() => listings)));

const answerOf = (run: PriceRun) =>
  toPriceAnswer(run, { cached: false, ageMinutes: 0, shown: showPrice(run, 'exalted') });

const chaos = (id: string, amount: number) => asksOf(id, 1, { amount, currency: 'chaos' });

/** A listing whose seller set no price. */
const unpriced = (id: string): Trade2Listing[] =>
  chaos(id, 1).map((ask) => ({ ...ask, listing: {} }));

describe('the asks of too few similar items', () => {
  it("the answer names the kept asks, cheapest first in their own currencies, and none of the user's own, an odd price, one with no rate and one with no price", async () => {
    const run = await runOver([
      ...asksOf('own', 1, { amount: 1, currency: 'chaos', account: ME }),
      ...asksOf('mirror', 1, { amount: 1, currency: 'mirror' }),
      ...unpriced('none'),
      ...chaos('odd', 1000),
      ...chaos('c', 8),
      ...chaos('a', 7),
      ...chaos('b', 7),
      ...asksOf('e', 1, { amount: 22, currency: 'exalted' }),
    ]);
    const answer = answerOf(run);

    expect(run).toMatchObject({ status: 'insufficient_data', comparables: 4, droppedMine: 1 });
    expect(run.outliers.map(({ amount }) => amount)).toEqual([1000]);
    expect(answer.fewAsks).toEqual([
      { amount: 22, currency: 'exalted' },
      { amount: 7, currency: 'chaos' },
      { amount: 7, currency: 'chaos' },
      { amount: 8, currency: 'chaos' },
    ]);
    expect([answer.price, answer.shown.price, answer.shown.info]).toEqual([null, null, null]);
  });

  it.each([
    { listed: 0, status: 'no-market', named: undefined },
    { listed: 1, status: 'insufficient_data', named: undefined },
    { listed: 2, status: 'insufficient_data', named: 2 },
    { listed: 4, status: 'insufficient_data', named: 4 },
    { listed: 5, status: 'ok', named: undefined },
  ])('$listed listed: $status, asks named: $named', async ({ listed, status, named }) => {
    const answer = answerOf(await runOver(asksOf('c', listed, { amount: 2, currency: 'chaos' })));

    expect([answer.status, answer.fewAsks?.length]).toEqual([status, named]);
  });
});
