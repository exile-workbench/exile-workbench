// @layer unit. The currency sweep. The trade site orders currencies by its own ratio, so a cheaper
// listing can lie past the page; the run asks for the suspicious currencies' own cheapest listings before it prices.
import { CurrencyIdSchema, type Trade2Listing } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { poe2Policy } from '../policy/poe2.ts';
import { hiddenAsksWarning } from '../run/warnings.ts';
import { inputOf, ratesOf, searchOf } from '../testing/market.ts';
import { asksOf, currencyAsked, siteMarket } from '../testing/site-market.ts';
import {
  amulets,
  askedOf,
  EXALTED,
  ME,
  NOW_MS,
  priced,
  RATES,
  runOf,
  statOf,
  type Ran,
} from '../testing/sweep-run.ts';
import type { Answer, CallError, Command, StatFilter } from '../types.ts';
import { sweepCurrencies } from './currency-sweep.ts';
import { newRunState } from './state.ts';

/** `market`, its n-th sweep search answered with `error`. */
const failingSweep = (
  market: (command: Command) => Answer,
  error: (n: number) => CallError | null,
): ((command: Command) => Answer) => {
  const sweeps = { n: 0 };
  return (command) => {
    if (command.kind === 'search' && currencyAsked(command.body) !== null) {
      sweeps.n += 1;
      const failed = error(sweeps.n);
      if (failed !== null) {
        return { ok: false, error: failed };
      }
    }
    return market(command);
  };
};

const tradeError = (status: number): CallError => ({
  kind: 'trade-error',
  status,
  code: null,
  message: 'no',
  class: status === 429 ? 'rate-limited' : 'query',
});
const bankRefusal = (retryAfterMs: number): CallError => ({
  kind: 'refused',
  reason: 'budget',
  retryAfterMs,
  detail: 'x',
});

describe('currency sweep', () => {
  it('a page of chaos asks over a market with hidden 1 exalted asks has its band from 1 exalted, its tape and spend holding the sweep and its identity the original search (the amulet case)', async () => {
    const out = await priced(siteMarket(amulets));
    const run = runOf(out);
    expect(run.band?.low).toBeCloseTo(EXALTED, 10);
    // Two asks of 1 alchemy lie under the band: the second is the price.
    expect(run.price?.amount).toBe(0.02);
    expect(askedOf(out.commands)).toEqual([null, 'exalted']);
    expect(run.steps.map((step) => [step.kind, step.total, step.currency ?? null])).toEqual([
      ['rung0', 124, null],
      ['currency-sweep', 40, 'exalted'],
    ]);
    expect(run.spend).toEqual({ searches: 2, fetches: 2 });
    const [first] = out.commands;
    expect(run.queryBody).toBe(first?.kind === 'search' ? first.text : null);
    expect([run.totalMatching, run.queryId, run.rung]).toEqual([124, 'q1', 1]);
    expect([...run.listings, ...run.outliers]).toHaveLength(20);
    expect(run.warnings.filter((line) => line.includes('hidden'))).toEqual([]);
  });

  it('S12b R18: a run that has sent the searches it may send asks for no currency and its page warns of the one left unchecked', async () => {
    const out = await priced(siteMarket(amulets), { maxSearches: 1 });
    expect(askedOf(out.commands)).toEqual([null]);
    expect(runOf(out).warnings.filter((line) => line.includes('hidden'))).toHaveLength(1);
  });

  it('exalted asks of 6 and more put before a 1 chaos ask price at the chaos one (the reverse order)', async () => {
    const out = await priced(
      siteMarket(() => [
        ...asksOf('e', 60, { amount: 6, currency: 'exalted' }),
        ...asksOf('f', 40, { amount: 30, currency: 'exalted' }),
        ...asksOf('c', 30, { amount: 1, currency: 'chaos' }),
      ]),
    );
    expect(runOf(out).price?.amount).toBe(1);
    expect(askedOf(out.commands)).toEqual([null, 'chaos']);
  });

  it('a page with every match, a page nothing can undercut and a body that names its currency send no sweep', async () => {
    const whole = await priced(
      siteMarket(() => [
        ...asksOf('c', 12, { amount: 5, currency: 'chaos' }),
        ...asksOf('e', 8, { amount: 30, currency: 'exalted' }),
      ]),
    );
    expect(askedOf(whole.commands)).toEqual([null]);
    const lowest = await priced(
      siteMarket(() => [
        ...asksOf('e', 60, { amount: 1, currency: 'exalted' }),
        ...asksOf('c', 60, { amount: 1, currency: 'chaos' }),
      ]),
    );
    expect(askedOf(lowest.commands)).toEqual([null]);
    const input = inputOf([statOf(1)]);
    const named = await priced(siteMarket(amulets), {
      input: { ...input, trade: { ...input.trade, currency: CurrencyIdSchema.parse('chaos') } },
    });
    expect(askedOf(named.commands)).toEqual(['chaos']);
  });

  it('a currency with no rate, or a rate of 0, is never asked for, and one with a rate is', () => {
    const input = inputOf([statOf(1)]);
    const listings = asksOf('c', 20, { amount: 50, currency: 'chaos' });
    const firstOf = (rates: Readonly<Record<string, number>>) =>
      sweepCurrencies(
        newRunState(input, { tierTable: null }),
        {
          request: searchOf(input, input.stats),
          total: 120,
          asked: 20,
          listings,
          size: 20,
          mods: 1,
        },
        {
          nowMs: NOW_MS,
          rates: ratesOf(rates),
          ownAccounts: [],
          currencies: poe2Policy.sweepCurrencies,
        },
      ).next();
    expect(firstOf({ divine: 60, exalted: 1 })).toMatchObject({ done: false });
    expect(firstOf({ divine: 60 })).toEqual({ done: true, value: listings });
    expect(firstOf({ divine: 60, exalted: 0 })).toEqual({ done: true, value: listings });
  });

  it('a sweep that finds no listing leaves the page and its price, with no fetch and no warning', async () => {
    const out = await priced(
      siteMarket(() => [
        ...asksOf('c', 60, { amount: 5, currency: 'chaos' }),
        ...asksOf('d', 10, { amount: 1, currency: 'divine' }),
      ]),
    );
    const run = runOf(out);
    expect(run.price?.amount).toBe(5);
    expect(askedOf(out.commands)).toEqual([null, 'exalted']);
    expect(run.spend).toEqual({ searches: 2, fetches: 1 });
    expect(run.warnings.filter((line) => line.includes('hidden'))).toEqual([]);
  });

  it('a listing on both pages counts once and an own listing on the swept page is left out', async () => {
    const out = await priced(
      siteMarket(() => [
        ...asksOf('seen', 2, { amount: 2, currency: 'exalted' }),
        ...asksOf('c', 60, { amount: 5, currency: 'chaos' }),
        ...asksOf('mine', 3, { amount: 2, currency: 'exalted', account: ME }),
        ...asksOf('e', 6, { amount: 3, currency: 'exalted' }),
      ]),
    );
    const run = runOf(out);
    const ids = [...run.listings, ...run.outliers].map((listing) => listing.id);
    expect(askedOf(out.commands)).toEqual([null, 'exalted']);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => id.startsWith('seen'))).toHaveLength(2);
    expect(ids.filter((id) => id.startsWith('mine'))).toHaveLength(0);
    expect([run.droppedMine, ids.length]).toEqual([3, 20]);
  });

  it('at most 2 sweeps are sent, the cheapest possible currency first, and a third suspicious currency is a warning', async () => {
    const out = await priced(
      siteMarket(() => asksOf('m', 60, { amount: 1, currency: 'mirror' })),
      { rates: { ...RATES, divine: 8, mirror: 12 } },
    );
    expect(askedOf(out.commands)).toEqual([null, 'exalted', 'chaos']);
    expect(runOf(out).warnings).toContain(hiddenAsksWarning(['divine']));
    expect(out.calls.at(-1)).toEqual({ searchN: 3, budget: 7 });
  });

  it('a run that spent its whole search budget still sweeps its final page', async () => {
    const stats = Array.from({ length: 8 }, (_, n) => statOf(n));
    const rungs = { n: 0 };
    const market = siteMarket((body) => {
      rungs.n += currencyAsked(body) === null ? 1 : 0;
      return rungs.n < 5 ? [] : amulets();
    });
    const out = await priced(market, { input: inputOf(stats) });
    expect(runOf(out).band?.low).toBeCloseTo(EXALTED, 10);
    expect(askedOf(out.commands)).toEqual([null, null, null, null, null, 'exalted']);
    expect(out.calls.at(-1)).toEqual({ searchN: 6, budget: 6 });
  });

  it('a page only an order error over 50 times could hide a cheaper ask behind sends no sweep: dear divine asks, and bait among dear chaos asks', async () => {
    const divine = await priced(
      siteMarket(() =>
        Array.from({ length: 60 }, (_, at) =>
          asksOf(`d${String(at)}x`, 1, { amount: 5 + at, currency: 'divine' }),
        ).flat(),
      ),
    );
    expect(askedOf(divine.commands)).toEqual([null]);
    const bait = await priced(
      siteMarket(() => [
        ...asksOf('c', 60, { amount: 50, currency: 'chaos' }),
        ...asksOf('b', 5, { amount: 1, currency: 'exalted' }),
      ]),
    );
    expect(askedOf(bait.commands)).toEqual([null]);
    expect(runOf(bait).price?.amount).toBe(50);
  });

  it('a floor subset priced high by the site order loses to the honest one once it is swept, as the price and as the floor', async () => {
    const implicitOf = (n: number): StatFilter => ({
      ...statOf(n),
      tradeIds: [`implicit.stat_${String(n)}`],
      tag: 'implicit',
    });
    const floorRun = async (strict: readonly Trade2Listing[]): Promise<Ran> =>
      priced(
        siteMarket((body) => {
          const text = JSON.stringify(body);
          const gone = [1, 2, 3].find((n) => !text.includes(`stat_${String(n)}"`));
          if (gone === undefined) {
            return strict;
          }
          return gone === 1
            ? [
                ...asksOf('a', 30, { amount: 2, currency: 'chaos' }),
                ...asksOf('h', 30, { amount: 1, currency: 'exalted' }),
              ]
            : asksOf(`g${String(gone)}x`, 12, { amount: 1, currency: 'chaos' });
        }),
        { input: inputOf([1, 2, 3].map(implicitOf)) },
      );
    const out = await floorRun([]);
    const run = runOf(out);
    expect([run.price?.amount, run.droppedMods]).toEqual([1, ['stat 2']]);
    expect(askedOf(out.commands).filter((currency) => currency !== null)).toEqual(['exalted']);
    expect(run.steps.filter((step) => step.verdict === 'floor')).toHaveLength(1);
    const anchor = asksOf('mine', 2, { amount: 9, currency: 'chaos', account: ME });
    const { floor } = runOf(await floorRun(anchor));
    expect([floor?.low, floor?.droppedIdentity]).toEqual([1, ['stat 2']]);
    expect(floor?.subsets?.map((subset) => subset.low)).toEqual([EXALTED, 1, 1]);
  });

  it('a swept page reaches onPage merged, never as the sweep page alone', async () => {
    // The hidden exalted asks are dearer than the page: alone they would show 100 exalted (27 chaos).
    const out = await priced(
      siteMarket(() => [
        ...asksOf('c', 60, { amount: 5, currency: 'chaos' }),
        ...asksOf('e', 60, { amount: 100, currency: 'exalted' }),
      ]),
    );
    expect(runOf(out).price?.amount).toBe(5);
    expect(out.pages).toHaveLength(2);
    expect(out.pages[1]).toEqual(out.pages[0]);
  });
});

describe('a failed sweep', () => {
  it.each([
    ['a trade error', tradeError(400), { searches: 2, fetches: 1 }],
    ['a bank refusal too long to wait', bankRefusal(3_600_000), { searches: 1, fetches: 1 }],
  ])("%s leaves the page's band as it was and adds one warning", async (_name, error, spend) => {
    const run = runOf(await priced(failingSweep(siteMarket(amulets), () => error)));
    expect(run.band?.low).toBeCloseTo(0.86, 10);
    expect(run.warnings.filter((line) => line.includes('hidden'))).toEqual([
      hiddenAsksWarning(['exalted']),
    ]);
    expect(run.spend).toEqual(spend);
    expect(run.steps.at(-1)).toMatchObject({ kind: 'currency-sweep', verdict: 'failed' });
  });

  it('a bank refusal the run can wait out is waited once and the sweep is sent again', async () => {
    const out = await priced(
      failingSweep(siteMarket(amulets), (n) => (n === 1 ? bankRefusal(30_000) : null)),
    );
    expect(runOf(out).band?.low).toBeCloseTo(EXALTED, 10);
    expect(runOf(out).spend).toEqual({ searches: 2, fetches: 2 });
  });

  it('a 429 on a sweep ends the run rate-limited and a stop during it ends the run stopping', async () => {
    const limited = await priced(failingSweep(siteMarket(amulets), () => tradeError(429)));
    expect(limited.ran).toMatchObject({
      ok: false,
      error: { kind: 'rate-limited', spend: { searches: 2, fetches: 1 } },
    });
    const controller = new AbortController();
    const stopped = await priced(
      failingSweep(siteMarket(amulets), () => {
        controller.abort();
        return {
          kind: 'transport',
          cause: 'aborted',
          status: null,
          detail: 'x',
          retryAfterMs: null,
        };
      }),
      { signal: controller.signal },
    );
    expect(stopped.ran).toMatchObject({ ok: false, error: { kind: 'stopping' } });
  });
});
