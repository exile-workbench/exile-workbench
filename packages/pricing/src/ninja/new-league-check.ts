// checkNewLeagueRate (S37 R11, 10.12.2026): while the core guard has fewer than 3 earlier passes of a league, a pass's
// exalted per divine is checked against the rates fallback's exalted per divine of the same league (its digest or
// exchange read, which `fallbackRatesOf` already serves per league): more than 2x off either way refuses the pass, no
// usable independent rate stores it unconfirmed.
import { CurrencyIdSchema, type NinjaPriceTable } from '@exile-workbench/contracts';
import type { FallbackRates } from '../rates-fallback/fallback.ts';
import { MIN_POINTS, pointsOf } from './core-guard.ts';
import { isPositive, passesText } from './rebase.ts';

/** More than this ratio between the two rates, either way, is a disagreement. */
const FACTOR = 2;

export type NewLeagueCheck =
  /** 3 or more earlier passes: the core guard (S17 R11) owns the pass, this check does not run. */
  | { readonly kind: 'settled' }
  | { readonly kind: 'agrees' }
  /** No usable independent rate: stored, the table marked so a run warns. */
  | { readonly kind: 'unconfirmed'; readonly earlierPasses: number }
  | { readonly kind: 'refused'; readonly why: string };

/** The fallback's exalted per divine (its divine rate over its exalted rate, both in chaos), or null when none. */
export const independentRateOf = (rates: FallbackRates): number | null => {
  if (!rates.ok) {
    return null;
  }
  const divine = rates.table.rateOf(CurrencyIdSchema.parse('divine')) ?? undefined;
  const exalted = rates.table.rateOf(CurrencyIdSchema.parse('exalted')) ?? undefined;
  return isPositive(divine) && isPositive(exalted) ? divine / exalted : null;
};

/** `independent` is read only when the check runs (fewer than 3 earlier passes). */
export const checkNewLeagueRate = (input: {
  readonly league: string;
  readonly exaltedPerDivine: number;
  /** The 6 newest earlier rows' tables, newest first, as the core guard reads them. */
  readonly history: readonly (NinjaPriceTable | null)[];
  readonly independent: () => number | null;
}): NewLeagueCheck => {
  const earlierPasses = pointsOf(input.history, 'exalted').length;
  if (earlierPasses >= MIN_POINTS) {
    return { kind: 'settled' };
  }
  const other = input.independent() ?? undefined;
  const ninja = input.exaltedPerDivine;
  if (!isPositive(other) || !isPositive(ninja)) {
    return { kind: 'unconfirmed', earlierPasses };
  }
  if (Math.max(ninja / other, other / ninja) <= FACTOR) {
    return { kind: 'agrees' };
  }
  return {
    kind: 'refused',
    why: `poe.ninja's ${String(ninja)} exalted per divine for ${input.league} is more than 2x off the independent ${String(other)} (GGG's digest or the trade exchange), with ${passesText(earlierPasses)}`,
  };
};
