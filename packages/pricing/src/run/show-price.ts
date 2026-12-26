// S4 R35: the run's chaos numbers in the unit the page shows, converted by the run's own rates
// (`src/Store/ShownPrice.cs:36-39, 44-114`). S23 R21: PoE1 shows divine from the divine rate up, else chaos, never
// exalted (`old: Poe1LadderPolicy.cs:9` "chaos with the divine rate beside it").
import type {
  Game,
  PriceRun,
  Shown,
  ShownAlt,
  ShownMarket,
  ShownUnit,
} from '@exile-workbench/contracts';
import { isUnderStep, MINIMUM_STEP, shownAmount } from '@exile-workbench/contracts/shown-amount';
import { EXALTED_BELOW_CHAOS } from '../constants.ts';
import { policyOf } from '../policy/index.ts';

/** The members of a run showPrice reads: any PriceRun fits. */
export type ShowPriceRun = Pick<
  PriceRun,
  | 'price'
  | 'band'
  | 'info'
  | 'rates'
  | 'stack'
  | 'marketAsks'
  | 'comparables'
  | 'outliersRemoved'
  | 'droppedMine'
>;

/** The unit a request asks: PoE2's `exalted` or `chaos`, PoE1's `chaos` or `divine` (S25 R10). */
type UnitAsked = 'exalted' | 'chaos' | 'divine';

/** The run's game and the unit it falls back to below the divine rate. */
type UnitRule = { readonly game: Game; readonly unitAsked: UnitAsked };

/**
 * Below the divine rate: a game whose policy unit is chaos (PoE1) always chaos, else the asked unit (a PoE2 `divine`
 * ask reads as exalted). S23 R17: the policy's `unitCurrency`, never a branch on the game.
 */
const lowUnitOf = ({ game, unitAsked }: UnitRule): 'exalted' | 'chaos' => {
  if (policyOf(game).unitCurrency === 'chaos') {
    return 'chaos';
  }
  return unitAsked === 'divine' ? 'exalted' : unitAsked;
};

/** R35's unit rule over one headline in chaos: the band's high end never decides. */
const unitOf = (headline: number | null, run: ShowPriceRun, rule: UnitRule): ShownUnit => {
  const low = lowUnitOf(rule);
  if (headline === null) {
    return rule.game === 'poe1' ? rule.unitAsked : low;
  }
  if (headline >= run.rates.divine) {
    return 'divine';
  }
  return rule.game === 'poe2' && low === 'chaos' && headline > 0 && headline < EXALTED_BELOW_CHAOS
    ? 'exalted'
    : low;
};

/** Chaos per one `unit`. */
const rateOf = (unit: ShownUnit, run: ShowPriceRun): number => {
  const rate = { divine: run.rates.divine, exalted: run.rates.exalted, chaos: 1 }[unit];
  if (rate === undefined) {
    // R21: PoE1, the one game whose run may lack the rate, never shows exalted.
    throw new Error('showPrice: the exalted unit needs an exalted rate');
  }
  return rate;
};

/** A chaos amount in `unit`, rounded as shown. */
const inUnitOf =
  (unit: ShownUnit, run: ShowPriceRun) =>
  (chaos: number): number =>
    shownAmount(unit, chaos / rateOf(unit, run));

/**
 * S21 R6: the chaos headline in the other unit, divine unless the headline is divine, then the asked unit; null below
 * the smallest step shown (Q8): rounded up to it, 1 chaos read as 0.1 divine.
 */
const altOf = (
  headline: number,
  shown: ShownUnit,
  ctx: { readonly run: ShowPriceRun; readonly rule: UnitRule },
): ShownAlt | null => {
  const unit = shown === 'divine' ? lowUnitOf(ctx.rule) : 'divine';
  return headline / rateOf(unit, ctx.run) < MINIMUM_STEP
    ? null
    : { amount: inUnitOf(unit, ctx.run)(headline), unit };
};

/** S21 R6: the market strip, present exactly when the run kept comparables; tau* in the shown unit. */
const marketOf = (run: ShowPriceRun, inUnit: (chaos: number) => number): ShownMarket | null =>
  run.comparables > 0
    ? {
        asks: run.marketAsks === null ? null : inUnit(run.marketAsks),
        comparables: run.comparables,
        outliers: run.outliersRemoved,
        own: run.droppedMine,
      }
    : null;

/** The `shown` block S1's `toPriceAnswer` copies onto the wire answer. */
export const showPrice = (run: ShowPriceRun, unitAsked: UnitAsked, game: Game = 'poe2'): Shown => {
  const rule = { game, unitAsked };
  // On a thin anchor (D-173) the cheapest identical ask stands for the headline, and the similar items' band
  // picks its own unit by its low: R31 puts it at or under half the cheapest ask.
  const asks = run.info?.asks;
  const headline = run.price?.amount ?? asks?.[0]?.chaos ?? run.info?.low ?? null;
  const unit = unitOf(headline, run, rule);
  const inUnit = inUnitOf(unit, run);
  const { price, band, info, stack } = run;
  const similarUnit = info === null || asks === undefined ? null : unitOf(info.low, run, rule);
  const inInfoUnit = similarUnit === null ? inUnit : inUnitOf(similarUnit, run);
  const alt = price === null ? null : altOf(price.amount, unit, { run, rule });
  const market = marketOf(run, inUnit);
  return {
    unit,
    price: price === null ? null : inUnit(price.amount),
    ...(price !== null && isUnderStep(price.amount / rateOf(unit, run))
      ? { priceUnder: true }
      : {}),
    band: band === null ? null : { low: inUnit(band.low), high: inUnit(band.high) },
    info:
      info === null
        ? null
        : {
            low: inInfoUnit(info.low),
            high: inInfoUnit(info.high),
            ...(similarUnit === null ? {} : { unit: similarUnit }),
            reason: info.reason,
            ...(asks === undefined ? {} : { asks: asks.map((ask) => inUnit(ask.chaos)) }),
          },
    ...(stack === undefined ? {} : { stack: { size: stack.size, total: inUnit(stack.total) } }),
    ...(alt === null ? {} : { alt }),
    ...(market === null ? {} : { market }),
  };
};

/** S6 R49, R50: a PoE2 unique's poe.ninja price as shown: in divines from the smallest step up, in exalted below it. */
export const showUniquePrice = (price: {
  readonly divines: number;
  readonly exalted: number;
}): ShownAlt => {
  const unit = price.divines >= MINIMUM_STEP ? 'divine' : 'exalted';
  return { amount: shownAmount(unit, unit === 'divine' ? price.divines : price.exalted), unit };
};

/** The clipboard value `<price> <unit>`, none when the run shows no price (S6 copies it). */
export const clipboardOf = (shown: Shown): string | null =>
  shown.price === null ? null : `${String(shown.price)} ${shown.unit}`;
