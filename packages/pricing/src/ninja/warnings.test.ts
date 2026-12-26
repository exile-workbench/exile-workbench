// @layer unit. S8 Task 9 (R25, R26, AC31): the warnings of a priced exchange line, in their fixed order. S17 R13, AC14: the core-rate line.
import { readFixture } from '@exile-workbench/config/testing';
import {
  NinjaExchangeOverviewSchema,
  parseJson,
  type NinjaExchangeOverview,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { derivePriceTable } from './derive.ts';
import { EXCHANGE_WARNING_ORDER, exchangeWarnings } from './warnings.ts';

const EXCHANGE =
  "price from poe.ninja's currency exchange, no trade search: Essence of Command at 3 divine";
const THIN =
  'rarely traded: poe.ninja saw less than one traded at this price, so it may not sell there';
const SPIKE =
  "sudden price jump: poe.ninja's price is 10.333333333333334 times its highest in the last 6 updates, so that highest is used";
const STACK = 'the price is for one; this stack holds 2';

describe('warnings', () => {
  it('a spiked, thin line in a stack of 2 orders exchange line, thin line, spike guard line, stack line', () => {
    expect(EXCHANGE_WARNING_ORDER).toEqual(['exchange', 'thin', 'spike', 'core', 'stack']);
    expect(
      exchangeWarnings({
        refName: 'Essence of Command',
        divine: 3,
        thin: true,
        spike: { raw: 31, dearest: 3 },
        stackSize: 2,
      }),
    ).toEqual([EXCHANGE, THIN, SPIKE, STACK]);
  });

  it('a plain line carries the exchange line alone, and a stack of 1, 0, -2, NaN, Infinity or null carries no stack line', () => {
    for (const stackSize of [1, 0, -2, Number.NaN, Number.POSITIVE_INFINITY, null]) {
      expect(
        exchangeWarnings({ refName: 'Essence of Command', divine: 3, thin: false, stackSize }),
      ).toEqual([EXCHANGE]);
    }
  });
});

const CURRENCY = 'packages/pricing/src/ninja/fixtures/poe2-exchange-currency.json';

/** The Currency fixture with its chaos rate replaced. */
const currencyAt = (chaos: number): NinjaExchangeOverview => {
  const parsed = parseJson(readFixture(CURRENCY), NinjaExchangeOverviewSchema, 'Currency');
  if (!parsed.ok) {
    throw new Error('the Currency fixture does not parse');
  }
  const body = parsed.value;
  return { ...body, core: { ...body.core, rates: { ...body.core?.rates, chaos } } };
};

const tableAt = (chaos: number, history: Parameters<typeof derivePriceTable>[0]['history']) =>
  derivePriceTable({
    bodies: [{ type: 'Currency', overview: currencyAt(chaos) }],
    currencySha256: 'e'.repeat(64),
    tradeTagToRefName: new Map(),
    history,
  });

describe('exchange warnings', () => {
  it('a thin spike-guarded stack of 2 from a table with core chaos raw 107 bound 10.67 warns the exchange line, thin, spike, core-rate guard at 10.028116213683225x its dearest, then the stack line', () => {
    const history = [10.6, 10.5, 10.67].map((chaos) => tableAt(chaos, []));
    const table = tableAt(107, history);
    expect(table.core).toEqual({ chaos: { raw: 107, bound: 10.67 } });

    expect(
      exchangeWarnings({
        refName: 'Essence of Command',
        divine: 3,
        thin: true,
        spike: { raw: 31, dearest: 3 },
        ...(table.core === undefined ? {} : { core: table.core }),
        stackSize: 2,
      }),
    ).toEqual([
      EXCHANGE,
      THIN,
      SPIKE,
      "sudden rate jump: poe.ninja's chaos per divine is 10.028116213683225 times its highest in the last 6 updates, so that highest is used",
      STACK,
    ]);
    expect(
      exchangeWarnings({
        refName: 'Essence of Command',
        divine: 3,
        thin: false,
        core: { chaos: { raw: 1.04, bound: 10.5 }, exalted: { raw: 7700, bound: 770 } },
        stackSize: null,
      }),
    ).toEqual([
      EXCHANGE,
      `sudden rate jump: poe.ninja's chaos per divine is ${String(1.04 / 10.5)} times its lowest in the last 6 updates, so that lowest is used`,
      "sudden rate jump: poe.ninja's exalted per divine is 10 times its highest in the last 6 updates, so that highest is used",
    ]);
  });
});
