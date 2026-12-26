// S19 D18 (14.12.2026): the wait of a listing only a poe.ninja pass can price while that pass is under way or gave up a
// type: MAX_PASS_MISSES, passGapOf.
import type { LeagueId } from '@exile-workbench/contracts';
import type { Rung0Outcome } from '@exile-workbench/game-data';
import type { Peers } from '../../define-module.ts';

/**
 * The deferrals (1 h, then 2 h) such a listing gets: two newer passes. A type all three lack is taken as one poe.ninja has
 * no overview of, and the listing is answered as one with no line.
 */
export const MAX_PASS_MISSES = 2;

/** Why the pass cannot answer for an item it alone would price, null when it does or the item has a tag of its own. */
export const passGapOf = (
  ninja: Pick<NonNullable<Peers['ninja']>, 'view' | 'priceExchange'> | undefined,
  league: LeagueId,
  built: Rung0Outcome,
): string | null => {
  const record = built.kind === 'input' ? built.input.exchange : null;
  if (record === null || record.tradeTag !== null || ninja === undefined) {
    return null;
  }
  const priced = ninja.priceExchange(record, ninja.view(league));
  return priced.ok ? null : priced.error.text;
};
