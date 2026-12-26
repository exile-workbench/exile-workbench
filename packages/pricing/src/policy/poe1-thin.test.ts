// @layer unit. S23 AC18 (R23, D-173): a PoE1 run's applied anchor over 2 stranger asks withholds the price; the identical
// asks stand beside the similar-items band in shown.info, in its own unit, and no range is built from them.
import {
  ChaosSchema,
  LeagueIdSchema,
  QueryIdSchema,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { summarise } from '../band/summarise.ts';
import { showPrice } from '../run/show-price.ts';
import { inputOf, listingOf, ratesOf, searchOf } from '../testing/market.ts';
import type { PricingInput, StatFilter } from '../types.ts';
import { modVectorOf, type HeldRung } from '../walk/anchor-take.ts';
import { finish } from '../walk/finish.ts';
import { newRunState, type RunState } from '../walk/state.ts';

const statOf = (tradeId: string, min: number): StatFilter => ({
  tradeIds: [tradeId],
  text: `text of ${tradeId}`,
  statRef: '+#% to Fire Resistance',
  tag: 'explicit',
  roll: { min, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [null],
  hidden: false,
  disabled: false,
});

const FIRE = statOf('explicit.stat_fire', 30);
const COLD = statOf('explicit.stat_cold', 20);
const INPUT: PricingInput = {
  ...inputOf([FIRE, COLD]),
  game: 'poe1',
  league: LeagueIdSchema.parse('Mercenaries'),
} as const;
const NOW_MS = 1_798_761_600_000;
const INDEXED = '2027-01-01T00:00:00Z';
const CTX = { nowMs: NOW_MS, rates: ratesOf({ divine: 200 }), ownAccounts: ['Me#1'] } as const;
const ANCHOR_ID = QueryIdSchema.parse('qa');

const ask = (id: string, chaos: number): Trade2Listing =>
  listingOf({ id, amount: chaos, currency: 'chaos', indexed: INDEXED, account: 'Seller#1' });

/** Ten stranger asks of 10..19 chaos: the similar items' market. */
const FINAL_PAGE = Array.from({ length: 10 }, (_, n) => ask(`f${String(n)}`, 10 + n));
const RELAXED = summarise(FINAL_PAGE, CTX).band ?? { low: Number.NaN, high: Number.NaN };

const finalRung = (): HeldRung => ({
  after: 'relaxation',
  request: searchOf(INPUT, [FIRE]),
  queryId: QueryIdSchema.parse('qf'),
  ids: FINAL_PAGE.map((listing) => listing.id),
  total: 40,
  stepIndex: 2,
});

/** The anchor frozen on rung 0 over both stats with two stranger asks; the walk then dropped COLD. */
const anchoredState = (): RunState => {
  const state = newRunState(INPUT, { tierTable: null });
  const rung0 = searchOf(INPUT, [FIRE, COLD]);
  state.anchor = {
    text: rung0.text,
    body: rung0.body,
    queryId: ANCHOR_ID,
    modVector: modVectorOf([FIRE, COLD]),
    droppedCount: 0,
    loweredMins: false,
    total: 2,
    rung: 0,
    failed: false,
  };
  state.pages.set(ANCHOR_ID, [ask('a0', 120), ask('a1', 100)]);
  state.active = [FIRE];
  state.droppedMods.push(COLD.text);
  return state;
};

describe('PoE1 thin anchor', () => {
  it('an applied anchor over 2 stranger asks answers insufficient_data with the identical asks and the similar-items band in shown.info in its own unit and no range from the asks', () => {
    const state = anchoredState();
    expect(state.policy.game).toBe('poe1');
    const done = finish({ kind: 'priced', rung: finalRung(), page: FINAL_PAGE }, state, CTX);
    expect([done.status, done.price, done.band]).toEqual(['insufficient_data', null, null]);
    const shown = showPrice(
      {
        price: null,
        band: null,
        info: done.info,
        rates: { divine: ChaosSchema.parse(200), exalted: ChaosSchema.parse(1) },
        marketAsks: null,
        comparables: 0,
        outliersRemoved: 0,
        droppedMine: 0,
      },
      'chaos',
      'poe1',
    );
    expect([shown.price, shown.band]).toEqual([null, null]);
    expect(shown.info).toMatchObject({ unit: 'chaos', asks: [100, 120] });
    expect([shown.info?.low, shown.info?.high]).toEqual([
      Math.round(RELAXED.low),
      Math.round(RELAXED.high),
    ]);
  });
});
